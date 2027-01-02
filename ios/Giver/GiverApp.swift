import SwiftUI
import PhotosUI
import UIKit
import ImageIO
import AVKit
import UniformTypeIdentifiers
import CoreTransferable

@main struct GiverApp: App {
    @UIApplicationDelegateAdaptor(GiverPushDelegate.self) private var pushDelegate
    var body: some Scene {
        WindowGroup { GiverRoot().tint(GiverColors.accent) }
    }
}

@MainActor final class AppModel: ObservableObject {
    let api: GiverAPI
    init() {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview") {
            let config = URLSessionConfiguration.ephemeral
            config.protocolClasses = [GiverPreviewProtocol.self]
            api = GiverAPI(base: URL(string: "https://giver-preview.invalid")!, configuration: config)
            return
        }
        #endif
        api = GiverAPI()
    }
    @Published var member: Member? {
        didSet {
            if oldValue?.id != member?.id || oldValue?.agePolicy?.access != member?.agePolicy?.access {
                deletedPostIDs = []
                blockedProfileIDs = []; blockedProfileHandles = []
                muteRevision = 0
                youtubeEmbedsAvailable = false
                activeYouTubeCard = nil
                activeSocialVideoCard = nil
                activeAppleMusicCard = nil
                socialVideoConsent = member.flatMap { current in
                    current.agePolicy?.restricted == true ? nil : UserDefaults.standard.object(forKey: "giver-external-video-v1:" + current.id) as? Bool
                } ?? false
                tikTokVideoConsent = member.flatMap { current in
                    current.agePolicy?.restricted == true ? nil : UserDefaults.standard.object(forKey: "giver-tiktok-video-v1:" + current.id) as? Bool
                } ?? false
                #if DEBUG
                if ProcessInfo.processInfo.arguments.contains("--giver-preview") &&
                   ProcessInfo.processInfo.arguments.contains("--giver-preview-meta-consent") && member != nil {
                    socialVideoConsent = true; tikTokVideoConsent = false
                }
                #endif
                youtubeAutoplayConsent = member.flatMap { current in
                    current.agePolicy?.restricted == true ? nil : UserDefaults.standard.object(forKey: "giver-youtube-autoplay-" + current.id) as? Bool
                } ?? false
            }
            if let current = member, current.agePolicy?.restricted == true {
                NativePushCoordinator.shared.beginSignOut(current.id)
            }
            if member == nil { ageEligibilityUnavailable = false }
        }
    }
    @Published private(set) var deletedPostIDs: Set<String> = []
    @Published private(set) var muteRevision = 0
    @Published private(set) var blockedProfileIDs: Set<String> = []
    @Published private(set) var blockedProfileHandles: Set<String> = []
    @Published private(set) var youtubeEmbedsAvailable = false
    @Published var activeYouTubeCard: UUID?
    @Published private(set) var youtubeAutoplayConsent = false
    @Published var activeSocialVideoCard: UUID?
    @Published var activeAppleMusicCard: UUID?
    @Published private(set) var socialVideoConsent = false
    @Published private(set) var tikTokVideoConsent = false

    func setTikTokVideoConsent(_ enabled: Bool) {
        guard let id = member?.id, member?.agePolicy?.restricted != true else { return }
        tikTokVideoConsent = enabled
        UserDefaults.standard.set(enabled, forKey: "giver-tiktok-video-v1:" + id)
        if !enabled { activeSocialVideoCard = nil }
    }

    func setSocialVideoConsent(_ enabled: Bool) {
        guard let id = member?.id, member?.agePolicy?.restricted != true else { return }
        socialVideoConsent = enabled
        UserDefaults.standard.set(enabled, forKey: "giver-external-video-v1:" + id)
        if !enabled { activeSocialVideoCard = nil }
    }

    func setYouTubeAutoplayConsent(_ enabled: Bool) {
        guard let id = member?.id, member?.agePolicy?.restricted != true else { return }
        if enabled && !youtubeEmbedsAvailable { return }
        youtubeAutoplayConsent = enabled
        UserDefaults.standard.set(enabled, forKey: "giver-youtube-autoplay-" + id)
        if !enabled { activeYouTubeCard = nil }
    }

    func refreshYouTubeSupport() async {
        guard let id = member?.id, member?.agePolicy?.restricted != true else { youtubeEmbedsAvailable = false; activeYouTubeCard = nil; return }
        do {
            let enabled = try await api.youtubeEmbedsEnabled()
            guard !Task.isCancelled, member?.id == id else { return }
            youtubeEmbedsAvailable = enabled
            if !enabled { activeYouTubeCard = nil }
        } catch {
            guard !Task.isCancelled, member?.id == id else { return }
            youtubeEmbedsAvailable = false
            activeYouTubeCard = nil
        }
    }

    func deleteOwnPost(_ post: Post) async throws {
        guard let viewerID = member?.id, viewerID == post.author.id, post.removed != true else {
            throw APIError(status: 403, message: "Only the author can delete this post.")
        }
        try await api.deleteOwnPost(post.id)
        guard member?.id == viewerID else { return }
        deletedPostIDs.insert(post.id)
    }
    func setMuted(_ target: Member, muted: Bool) async throws {
        guard let viewerID = member?.id, target.id != viewerID else {
            throw APIError(status: 400, message: "Choose another member.")
        }
        _ = try await api.setMute(target.handle, muted: muted)
        guard member?.id == viewerID else { return }
        muteRevision += 1
    }
    func mutedKeywordsChanged(viewerID: String) { if member?.id == viewerID { muteRevision += 1 } }
    func blockVisibleProfile(_ target: Member) async throws {
        guard let viewerID = member?.id, target.id != viewerID, member?.agePolicy?.restricted != true else {
            throw APIError(status:400,message:"Choose another member.")
        }
        try await api.blockVisibleProfile(viewerID,target:target)
        guard member?.id == viewerID else { return }
        blockedProfileIDs.insert(target.id); blockedProfileHandles.insert(target.handle)
        muteRevision += 1
    }
    @Published var starting = true
    @Published var ageRefreshing = false
    @Published var ageEligibilityUnavailable = false
    @Published var notice: String?
    @Published var welcomeNewMember = false

    func restore() async {
        defer { starting = false }
        do { member = try await api.viewer() }
        catch { present(error) }
    }

    private var checkingAge = false
    func refreshAgeEligibility(blocking: Bool = true) async {
        guard let current = member, !checkingAge else { return }
        checkingAge = true
        if blocking { ageRefreshing = true }
        defer { checkingAge = false; ageRefreshing = false }
        do {
            let fresh = try await api.viewer()
            guard member?.id == current.id else { return }
            member = fresh; ageEligibilityUnavailable = false
        } catch {
            guard member?.id == current.id, !Task.isCancelled else { return }
            // A gated restriction may have changed on another device; do not
            // keep displaying a cached ordinary feed while eligibility is unknown.
            ageEligibilityUnavailable = true
            present(error)
        }
    }
    func present(_ error: Error) {
        if Task.isCancelled || (error as? URLError)?.code == .cancelled { return }
        if (error as? APIError)?.status == 401, member != nil {
            member = nil
            notice = "Your session expired. Please sign in again."
        } else {
            notice = error.localizedDescription
        }
    }
}

struct GiverRoot: View {
    @StateObject private var model = AppModel()
    @Environment(\.scenePhase) private var ageScenePhase
    // A local onboarding flag, not a per-member or tracking identifier.
    @AppStorage("giver-native-welcome-v1") private var welcomed = false
    @State private var discovery: WelcomeDiscoveryChoice = .anywhere
    @State private var previewDismissed = false
    private var shouldWelcome: Bool {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview") {
            return ProcessInfo.processInfo.arguments.contains("--giver-preview-welcome") && !previewDismissed
        }
        #endif
        return !welcomed || model.welcomeNewMember
    }
    var body: some View {
        Group {
            if model.starting || model.ageRefreshing {
                ProgressView("Connecting to Giv’er…")
            } else if model.ageEligibilityUnavailable, model.member != nil {
                VStack(spacing: 14) {
                    Text("Could not confirm account eligibility.").font(.headline)
                    Button("Retry") { Task { await model.refreshAgeEligibility() } }
                }.padding()
            } else if let member = model.member {
                if let age = member.agePolicy, age.restricted {
                    NavigationStack { GiverAgeScreen(model: model, member: member, policy: age) }
                } else if shouldWelcome {
                    WelcomeScreen { choice in
                        discovery = choice
                        welcomed = true
                        model.welcomeNewMember = false
                        previewDismissed = true
                    }
                } else {
                    #if DEBUG
                    if ProcessInfo.processInfo.arguments.contains("--giver-preview-crew") {
                        NavigationStack { FollowListScreen(model: model, owner: member, direction: .following) }
                    } else if ProcessInfo.processInfo.arguments.contains("--giver-preview-profile") {
                        NavigationStack { ProfileScreen(model: model, member: member) }
                    } else {
                        GiverHome(model: model, member: member, startingDiscovery: discovery).id(member.id)
                    }
                    #else
                    GiverHome(model: model, member: member, startingDiscovery: discovery).id(member.id)
                    #endif
                }
            } else {
                SignInScreen(model: model)
            }
        }
        .task { await model.restore() }
        .task(id: "\(model.member?.id ?? ""):\(model.member?.agePolicy?.access.rawValue ?? "")") { await model.refreshYouTubeSupport() }
        .task(id: "\(model.member?.id ?? ""):\(ageScenePhase == .active)") {
            guard model.member != nil, ageScenePhase == .active else { return }
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(30)) } catch { return }
                guard !Task.isCancelled else { return }
                await model.refreshAgeEligibility(blocking: false)
            }
        }
        .onChange(of: ageScenePhase) { _, value in
            guard value == .active, !model.starting, model.member != nil else { return }
            Task { await model.refreshAgeEligibility() }
        }
        .onChange(of: model.member?.id) { _, accountID in
            if accountID == nil { discovery = .anywhere; model.welcomeNewMember = false }
        }
        .alert("Giv’er", isPresented: Binding(
            get: { model.notice != nil },
            set: { if !$0 { model.notice = nil } }
        )) { Button("OK") { model.notice = nil } } message: { Text(model.notice ?? "") }
    }
}

// A single native field keeps Password AutoFill, first responder and typed value
// intact when the user deliberately reveals or masks the sign-in password.
private struct SignInPasswordField: UIViewRepresentable {
    @Environment(\.isEnabled) private var isEnabled
    @Binding var text: String
    var visible: Bool
    final class Coordinator: NSObject {
        var binding: Binding<String>
        init(_ binding: Binding<String>) { self.binding = binding }
        @objc func changed(_ field: UITextField) { binding.wrappedValue = field.text ?? "" }
    }
    func makeCoordinator() -> Coordinator { Coordinator($text) }
    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.placeholder = "Password"
        field.accessibilityLabel = "Password"
        field.accessibilityIdentifier = "sign-in-password"
        field.textContentType = .password
        field.isSecureTextEntry = true
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.spellCheckingType = .no
        field.clearsOnBeginEditing = false
        field.font = .preferredFont(forTextStyle: .body)
        field.adjustsFontForContentSizeCategory = true
        field.textColor = .label
        field.setContentHuggingPriority(.defaultLow, for: .horizontal)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        return field
    }
    func updateUIView(_ field: UITextField, context: Context) {
        context.coordinator.binding = $text
        field.isEnabled = isEnabled
        let secure = !visible
        if field.isSecureTextEntry != secure {
            let begin = field.selectedTextRange.map { field.offset(from: field.beginningOfDocument, to: $0.start) }
            let end = field.selectedTextRange.map { field.offset(from: field.beginningOfDocument, to: $0.end) }
            let value = field.text ?? text
            field.isSecureTextEntry = secure
            // Reset native glyph state: UIKit can otherwise clear text on the
            // first keystroke following an isSecureTextEntry transition.
            field.text = nil
            field.text = value
            if let begin, let end,
               let start = field.position(from: field.beginningOfDocument, offset: begin),
               let finish = field.position(from: field.beginningOfDocument, offset: end) {
                field.selectedTextRange = field.textRange(from: start, to: finish)
            }
        } else if field.text != text {
            field.text = text
        }
    }
}

struct SignInScreen: View {
    @ObservedObject var model: AppModel
    @State private var login = ""
    @State private var password = ""
    @State private var waiting = false
    @State private var showRecovery = false
    @State private var showFeedback = false
    @State private var passwordVisible = false
    @Environment(\.scenePhase) private var signInScenePhase

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Image("GiverMark").resizable().scaledToFit().frame(width: 58, height: 58)
                    Text("A quieter town square").font(.system(.title2, design: .serif).bold())
                    Text("Sign in or join the Giv’er community.").foregroundStyle(.secondary)
                }
                Section("Sign in") {
                    TextField("Email or @username", text: $login)
                        .textContentType(.username)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Text("Your username works with or without @.").font(.caption).foregroundStyle(.secondary)
                    HStack(spacing: 8) {
                        SignInPasswordField(text: $password, visible: passwordVisible)
                            .frame(minHeight: 44)
                        Button {
                            passwordVisible.toggle()
                        } label: {
                            Image(systemName: passwordVisible ? "eye.slash" : "eye")
                                .font(.system(size: 21))
                                .frame(width: 48, height: 48)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel(passwordVisible ? "Hide password" : "Show password")
                        .accessibilityIdentifier("sign-in-password-eye")
                    }
                    Button(waiting ? "Signing in…" : "Sign in") {
                        passwordVisible = false
                        let enteredLogin = login, enteredPassword = password
                        waiting = true
                        Task {
                            defer { waiting = false }
                            do {
                                let member = try await model.api.signIn(login: enteredLogin, password: enteredPassword)
                                password = ""
                                model.member = member
                            } catch { model.present(error) }
                        }
                    }.disabled(waiting || login.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || password.isEmpty)
                    Button("Forgot password?") { showRecovery = true }
                }.disabled(waiting)
                Section("New to Giv’er?") {
                    NavigationLink("Create an account") { SignUpScreen(model: model) }
                }.disabled(waiting)
                if model.youtubeEmbedsAvailable {
                if #available(iOS 18.0, *) {
                    Section("YouTube video playback") {
                        if model.youtubeAutoplayConsent {
                            Button("Turn off automatic YouTube playback") { model.setYouTubeAutoplayConsent(false) }
                        } else {
                            Text("To play eligible videos automatically and silently, confirm once on a YouTube video in Home.")
                                .font(.caption).foregroundStyle(GiverColors.muted)
                        }
                        Text("Autoplay sends playback activity, app identity and IP address to YouTube. Sound starts muted. Turning it off restores tap-to-load.")
                            .font(.caption).foregroundStyle(GiverColors.muted)
                        Link("Google privacy policy", destination: URL(string: "https://policies.google.com/privacy")!)
                    }
                }
            }
            Section("Privacy & community") {
                    Link("Privacy & Safety Charter", destination: URL(string: "https://joingiver.ca/charter")!)
                    Link("Contact Giv’er support", destination: URL(string: "mailto:wreil76@gmail.com")!)
                    Button("Send feedback or report an app bug") { showFeedback = true }
                }
            }.navigationTitle("Giv’er")
                .onDisappear { passwordVisible = false }
                .onChange(of: signInScenePhase) { _, phase in if phase != .active { passwordVisible = false } }
                .navigationDestination(isPresented: $showRecovery) { EmailRecoveryScreen(model: model) }
                .navigationDestination(isPresented: $showFeedback) { FeedbackScreen() }
                .task {
                    #if DEBUG
                    if ProcessInfo.processInfo.arguments.contains("--giver-preview-recovery") { showRecovery = true }
                    if ProcessInfo.processInfo.arguments.contains("--giver-preview-feedback") { showFeedback = true }
                    #endif
                }
        }.preferredColorScheme(.dark)
    }
}

struct SignUpScreen: View {
    @ObservedObject var model: AppModel
    @State private var handle = ""
    @State private var displayName = ""
    @State private var email = ""
    @State private var password = ""
    @State private var eligibility = ""
    @State private var agePolicyEnabled: Bool?
    @State private var agePolicyError = false
    @State private var confirmed = false
    @State private var waiting = false
    @State private var result: SignupResult?
    @State private var savedCodes = false
    @State private var errorText: String?

    var body: some View {
        Form {
            if let result {
                Section("Save your recovery codes") {
                    Text("Your account was created. Keep these one-time codes somewhere safe. They let you reset your password even if you lose access to your email inbox. Do not share them.")
                    ForEach(result.recoveryCodes.indices, id: \.self) { index in
                        Text(result.recoveryCodes[index]).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                    }
                    Toggle("I have saved my recovery codes", isOn: $savedCodes)
                    Button("Continue to Giv’er") {
                        model.welcomeNewMember = true
                        model.member = result.user
                        self.result = nil
                    }.disabled(!savedCodes)
                }
            } else {
                Section("Age eligibility") {
                    if agePolicyEnabled == nil {
                        if agePolicyError { Button("Retry eligibility check") { Task { await checkAgePolicy() } } }
                        else { ProgressView("Checking account eligibility…") }
                    } else if agePolicyEnabled == true {
                        Picker("Age eligibility", selection: $eligibility) {
                            Text("Choose an option").tag("")
                            Text("I am 18 or older").tag("adult")
                            Text("I am under 18").tag("ineligible")
                        }.onChange(of: eligibility) { _, value in
                            if value == "ineligible" { handle = ""; displayName = ""; email = ""; password = ""; confirmed = false }
                        }
                        Text("Giv’er is for adults only. We keep only your declaration status and time.").font(.caption).foregroundStyle(.secondary)
                        if eligibility == "ineligible" { Text("You cannot create an account at this time.") }
                    } else { Text("Account creation available.").font(.caption).foregroundStyle(.secondary) }
                }.disabled(waiting)
                if agePolicyEnabled == false || eligibility == "adult" {
                Section("Join Giv’er") {
                    TextField("Handle", text: $handle)
                        .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                    Text("3–20 letters, numbers, dots or underscores").font(.caption).foregroundStyle(.secondary)
                    TextField("Display name", text: $displayName).textContentType(.nickname)
                    TextField("Email", text: $email)
                        .textContentType(.emailAddress).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Password", text: $password).textContentType(.newPassword)
                    Text("At least 10 characters, with a letter and a number.").font(.caption).foregroundStyle(.secondary)
                }.disabled(waiting)
                }
                Section("Community rules") {
                    Link("Read our Privacy & Safety Charter", destination: URL(string: "https://joingiver.ca/charter")!)
                    Toggle("I agree to the Charter and will not post private information, harassment, threats or other abusive content.", isOn: $confirmed)
                }.disabled(waiting)
                Section {
                    Button(waiting ? "Creating account…" : "Create account") {
                        waiting = true; errorText = nil
                        Task {
                            defer { waiting = false }
                            do {
                                result = try await model.api.signUp(handle: handle, displayName: displayName, email: email, password: password, eligibility: agePolicyEnabled == true ? eligibility : nil)
                                password = ""
                                eligibility = ""
                            } catch { errorText = error.localizedDescription }
                        }
                    }.disabled(waiting || agePolicyEnabled == nil || (agePolicyEnabled == true && eligibility != "adult") || !confirmed || handle.isEmpty || displayName.isEmpty || email.isEmpty || password.count < 10)
                    if let errorText { Text(errorText).foregroundStyle(.red) }
                }
            }
        }
        .navigationTitle(result == nil ? "Create account" : "Recovery codes")
        .navigationBarBackButtonHidden(waiting || result != nil)
        .task { await checkAgePolicy() }
    }
    private func checkAgePolicy() async {
        agePolicyError = false
        do { agePolicyEnabled = try await model.api.agePolicyAvailable() }
        catch { agePolicyEnabled = nil; agePolicyError = true }
    }
}

struct ResetPasswordScreen: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var model: AppModel
    @State private var login = ""
    @State private var recoveryCode = ""
    @State private var password = ""
    @State private var waiting = false
    @State private var errorText: String?
    @State private var success: String?
    var body: some View {
        Form {
            if let success {
                Section {
                    Text(success)
                    Button("Back to sign in") { dismiss() }
                }
            } else {
                Section("Recover your account") {
                    Text("Enter your email or username (with or without @) and one unused recovery code.")
                    TextField("Email or @username", text: $login)
                        .textContentType(.username).textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Recovery code", text: $recoveryCode).textContentType(.oneTimeCode)
                    SecureField("New password", text: $password).textContentType(.newPassword)
                    Text("At least 10 characters, with a letter and a number.").font(.caption).foregroundStyle(.secondary)
                    Button(waiting ? "Resetting…" : "Reset password") {
                        waiting = true; errorText = nil
                        Task {
                            defer { waiting = false }
                            do {
                                success = try await model.api.resetPassword(login: login, recoveryCode: recoveryCode, password: password)
                                password = ""; recoveryCode = ""
                            } catch { errorText = error.localizedDescription }
                        }
                    }.disabled(waiting || login.isEmpty || recoveryCode.isEmpty || password.count < 10)
                    if let errorText { Text(errorText).foregroundStyle(.red) }
                }.disabled(waiting)
            }
        }.navigationTitle("Reset password").navigationBarBackButtonHidden(waiting)
    }
}

struct GiverColors {
    static func color(_ dark: UInt32, _ light: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((hex >> 16) & 255) / 255,
                           green: CGFloat((hex >> 8) & 255) / 255,
                           blue: CGFloat(hex & 255) / 255, alpha: 1)
        })
    }
    static let bg = color(0x101318, 0xf4f1ec)
    static let panel = color(0x171c24, 0xfffdf9)
    static let soft = color(0x1e2530, 0xebe6de)
    static let line = color(0x2c3544, 0xd7d0c6)
    static let ink = color(0xe7ebf1, 0x1c2128)
    static let muted = color(0x9aa6b6, 0x5d6774)
    static let accent = color(0xc4454f, 0xa3323c)
    static let warning = color(0xd7b36a, 0x8a6230)
}
struct GiverPill: View {
    let title: String
    let selected: Bool
    var body: some View {
        Text(title).font(.subheadline.weight(.medium)).lineLimit(1)
            .padding(.horizontal, 12).frame(minHeight: 44)
            .foregroundStyle(selected ? Color.white : GiverColors.ink)
            .background(selected ? GiverColors.accent : Color.clear, in: Capsule())
            .overlay(Capsule().stroke(selected ? GiverColors.accent : GiverColors.line, lineWidth: 1))
    }
}
enum MainArea: String, CaseIterable, Identifiable {
    case home = "Home", search = "Search", messages = "Messages", alerts = "Alerts",
         trending = "Trending", saved = "Saved", safety = "Safety", privacy = "Privacy", modTools = "Mod tools", admin = "Admin"
    var id: String { rawValue }

}
struct GiverHome: View {
    @ObservedObject var model: AppModel
    let member: Member
    @AppStorage("giver-native-light") private var light = false
    @Environment(\.scenePhase) private var phase
    @State private var section: MainArea = {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-search") { return .search }
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-alerts") { return .alerts }
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-messages") { return .messages }
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-muted-keywords") { return .safety }
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-admin") || ProcessInfo.processInfo.arguments.contains("--giver-preview-privacy") { return .privacy }
        #endif
        return .home
    }()
    @State private var alerts = 0
    @State private var messages = 0
    @State private var badgeGeneration = UUID()
    @State private var profile = false
    @State private var signingOut = false
    @ObservedObject private var push = NativePushCoordinator.shared
    @State private var selectedFeed: FeedTab
    @State private var selectedCanadaOnly: Bool
    @State private var selectedLocation = ""
    @State private var homeDraft = ComposeDraft()

    init(model: AppModel, member: Member, startingDiscovery: WelcomeDiscoveryChoice = .anywhere) {
        self.model = model
        self.member = member
        _selectedFeed = State(initialValue: startingDiscovery.feedTab)
        _selectedCanadaOnly = State(initialValue: startingDiscovery.canadaOnly)
    }

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Group {
            // The idiom is constant for the process. Preserve the original
            // iPhone hierarchy and measurement; only native iPad windows adapt.
            if UIDevice.current.userInterfaceIdiom == .pad { tabletHome }
            else { phoneHome }
        }
        .background(GiverColors.bg)
        .preferredColorScheme(light ? .light : .dark)
        .sheet(isPresented: $profile) {
            NavigationStack { ProfileScreen(model: model, member: member).toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Done") { profile = false } }
            } }
        }
        .task(id: phase) {
            guard phase == .active else { return }
            await push.refresh(api: model.api, memberId: member.id)
        }
        .onChange(of: push.destination, initial: true) { _, destination in
            guard let destination else { return }
            push.destination = nil
            if destination == "dm" { section = .messages }
            else if destination == "reply" || destination == "radar" { section = .alerts }
            else if destination == "follower" { profile = true }
        }
        .onDisappear { push.detach(member.id) }
        .task(id: phase) {
            guard phase == .active else { return }
            // Give the visible screen's initial request the head start.
            do { try await Task.sleep(for: .seconds(1)) } catch { return }
            while !Task.isCancelled {
                await refreshBadges()
                do { try await Task.sleep(for: .seconds(15)) } catch { return }
            }
        }
    }
    private var phoneHome: some View {
        VStack(spacing: 0) {
            accountHeader
            Divider().overlay(GiverColors.line)
            NavigationStack {
                Group {
                    switch section {
                    case .home: FeedScreen(model: model, member: member, tab: $selectedFeed, canadaOnly: $selectedCanadaOnly, location: $selectedLocation, homeDraft: homeDraft, autoplayAllowed: !profile)
                    case .search: SearchScreen(model: model, member: member)
                    case .messages: MessagesScreen(model: model, didRead: { Task { await refreshBadges() } })
                    case .alerts: AlertsScreen(model: model, member: member, didRead: { Task { await refreshBadges() } })
                    case .trending: TrendingNewsScreen(model: model, member: member)
                    case .saved: SavedScreen(model: model, member: member)
                    case .safety: SafetyScreen(model: model)
                    case .privacy:
                        #if DEBUG
                        if ProcessInfo.processInfo.arguments.contains("--giver-preview-admin") && member.isAdmin == true {
                            AdminScreen(model: model)
                        } else {
                            AccountScreen(model: model, member: member)
                        }
                        #else
                        AccountScreen(model: model, member: member)
                        #endif
                    case .modTools: ModerationScreen(model: model)
                    case .admin:
                        if member.isAdmin == true && model.member?.isAdmin == true { AdminScreen(model: model) }
                        else { AccountScreen(model: model, member: member) }
                    }
                }.background(GiverColors.bg)
            }.id(section)
            Divider().overlay(GiverColors.line)
            compactNavigation
        }
    }

    private var tabletHome: some View {
        GeometryReader { viewport in
            let layout = GiverTabletLayout(isPad: true, width: viewport.size.width,
                                           accessibilityText: dynamicTypeSize.isAccessibilitySize)
            HStack(spacing: 0) {
                if layout.usesSidebar {
                    tabletSidebar.frame(width: layout.sidebarWidth)
                    Divider().overlay(GiverColors.line)
                }
                // Keep this NavigationStack in the same structural position while the
                // window resizes or rotates. Only deliberate section changes reset it.
                VStack(spacing: 0) {
                    accountHeader
                    Divider().overlay(GiverColors.line)
                    NavigationStack {
                        Group {
                            switch section {
                            case .home: FeedScreen(model: model, member: member, tab: $selectedFeed, canadaOnly: $selectedCanadaOnly, location: $selectedLocation, homeDraft: homeDraft, autoplayAllowed: !profile)
                            case .search: SearchScreen(model: model, member: member)
                            case .messages: MessagesScreen(model: model, didRead: { Task { await refreshBadges() } })
                            case .alerts: AlertsScreen(model: model, member: member, didRead: { Task { await refreshBadges() } })
                            case .trending: TrendingNewsScreen(model: model, member: member)
                            case .saved: SavedScreen(model: model, member: member)
                            case .safety: SafetyScreen(model: model)
                            case .privacy:
                                #if DEBUG
                                if ProcessInfo.processInfo.arguments.contains("--giver-preview-admin") && member.isAdmin == true {
                                    AdminScreen(model: model)
                                } else {
                                    AccountScreen(model: model, member: member)
                                }
                                #else
                                AccountScreen(model: model, member: member)
                                #endif
                            case .modTools: ModerationScreen(model: model)
                            case .admin:
                                if member.isAdmin == true && model.member?.isAdmin == true { AdminScreen(model: model) }
                                else { AccountScreen(model: model, member: member) }
                            }
                        }.background(GiverColors.bg)
                    }.id(section)
                        .frame(maxWidth: layout.readingWidth)
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                    if !layout.usesSidebar {
                        Divider().overlay(GiverColors.line)
                        compactNavigation
                    }
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var primaryAreas: [MainArea] { [.home, .search, .messages, .trending, .saved] }

    private func signOut() {
        guard !signingOut else { return }
        signingOut = true
        Task {
            defer { signingOut = false }
            do { NativePushCoordinator.shared.beginSignOut(member.id); try await model.api.signOut(); model.member = nil }
            catch { model.present(error) }
        }
    }
    private func badge(_ count: Int) -> some View {
        Text(count > 99 ? "99+" : String(count)).font(.caption2.bold())
            .padding(4).foregroundStyle(.white)
            .background(GiverColors.accent, in: Capsule())
            .accessibilityHidden(true)
    }
    private var accountHeader: some View {
        HStack(spacing: 8) {
            Button { section = .home } label: {
                HStack(spacing: 7) {
                    Image("GiverMark").resizable().scaledToFit().frame(width: 32, height: 32)
                        .accessibilityHidden(true)
                    Text("Giv’er").font(.system(.title2, design: .serif).weight(.semibold))
                        .lineLimit(1).minimumScaleFactor(0.65)
                }.foregroundStyle(GiverColors.ink)
                    .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel("Giv’er Home")
            Spacer(minLength: 0)
            Button { section = .alerts } label: {
                ZStack(alignment: .topTrailing) {
                    Image(systemName: "bell").font(.title3.weight(.semibold))
                        .frame(width: 44, height: 44)
                    if alerts > 0 { badge(alerts) }
                }
                .foregroundStyle(section == .alerts ? GiverColors.accent : GiverColors.muted)
                .contentShape(Rectangle())
            }.buttonStyle(.plain)
                .accessibilityLabel("Alerts").accessibilityValue(alerts > 0 ? "\(alerts) unread" : "")
                .accessibilityIdentifier("header-alerts")
            Menu {
                Button { profile = true } label: { Label("Profile", systemImage: "person.crop.circle") }
                    .accessibilityIdentifier("account-menu-profile")
                Button { light.toggle() } label: { Label(light ? "Dark" : "Light", systemImage: light ? "moon" : "sun.max") }
                Button { section = .safety } label: { Label("Safety", systemImage: "shield") }
                Button { section = .privacy } label: { Label("Privacy & Security", systemImage: "lock") }
                if member.canModerate { Button { section = .modTools } label: { Label("Mod tools", systemImage: "checkmark.shield") } }
                if member.isAdmin == true {
                    Button { section = .admin } label: { Label("Admin", systemImage: "shield.lefthalf.filled") }
                }
                Button(role: .destructive) { signOut() } label: { Label("Sign out", systemImage: "rectangle.portrait.and.arrow.right") }
                    .disabled(signingOut)
            } label: {
                HStack(spacing: 4) {
                    MemberAvatar(api: model.api, name: member.displayName, path: member.avatarUrl, color: member.avatarColor, size: 32)
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold))
                }.foregroundStyle(GiverColors.muted)
                    .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
            }.buttonStyle(.plain)
                .accessibilityLabel("Account menu")
                .accessibilityIdentifier("account-menu")
                .accessibilityHint("Opens profile, theme, safety, privacy and sign out")
        }.padding(.horizontal, 12).padding(.vertical, 4)
            .background(GiverColors.panel)
    }
    private var compactNavigation: some View {
        ScrollView(.horizontal, showsIndicators: dynamicTypeSize.isAccessibilitySize) {
            if dynamicTypeSize.isAccessibilitySize {
                primaryTabs
            } else {
                primaryTabs.containerRelativeFrame(.horizontal)
            }
        }.background(GiverColors.panel)
            .accessibilityIdentifier("giver-phone-bottom-chrome")
    }
    private var primaryTabs: some View {
        HStack(spacing: 0) {
            ForEach(primaryAreas) { item in
                let unread = item == .messages ? messages : 0
                Button { section = item } label: {
                    VStack(spacing: 3) {
                        ZStack(alignment: .topTrailing) {
                            Image(systemName: tabletIcon(item)).font(.system(size: 20, weight: .semibold))
                                .frame(width: 30, height: 24).accessibilityHidden(true)
                            if unread > 0 { badge(unread).offset(x: 8, y: -4) }
                        }
                        Text(item.rawValue).font(.caption2.weight(.semibold))
                            .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                    }.foregroundStyle(section == item ? GiverColors.accent : GiverColors.muted)
                        .padding(.horizontal, 4).frame(minWidth: 44, maxWidth: .infinity, minHeight: 48)
                        .background(section == item ? GiverColors.soft : Color.clear)
                        .contentShape(Rectangle())
                }.buttonStyle(.plain)
                    .accessibilityLabel(Text(item.rawValue))
                    .accessibilityValue(Text(unread > 0 ? "\(unread) unread" : ""))
                    .accessibilityAddTraits(section == item ? .isSelected : [])
                    .accessibilityIdentifier("primary-tab-" + item.rawValue.lowercased())
            }
        }
    }

    private var tabletSidebar: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 8) {
                    Image("GiverMark").resizable().scaledToFit().frame(width: 36, height: 36)
                        .accessibilityHidden(true)
                    Text("Giv’er").font(.system(.title2, design: .serif).weight(.semibold))
                        .accessibilityIdentifier("tablet-navigation-heading")
                }
                .padding(.bottom, 18)
                ForEach(MainArea.allCases.filter { ($0 != .modTools || member.canModerate) && ($0 != .admin || member.isAdmin == true) }) { item in
                    let n = item == .alerts ? alerts : (item == .messages ? messages : 0)
                    Button { section = item } label: {
                        HStack(spacing: 10) {
                            Image(systemName: tabletIcon(item))
                                .font(.body.weight(.semibold))
                                .frame(minWidth: 22).accessibilityHidden(true)
                            Text(item.rawValue).font(.body.weight(section == item ? .semibold : .regular))
                            Spacer(minLength: 4)
                            if n > 0 {
                                Text(n > 99 ? "99+" : String(n)).font(.caption2.bold())
                                    .padding(5).foregroundStyle(.white)
                                    .background(GiverColors.accent, in: Capsule())
                            }
                        }
                        .foregroundStyle(section == item ? GiverColors.accent : GiverColors.ink)
                        .padding(.horizontal, 12).padding(.vertical, 8)
                        .frame(minHeight: 48)
                        .background(section == item ? GiverColors.soft : Color.clear,
                                    in: RoundedRectangle(cornerRadius: 12))
                        .contentShape(Rectangle())
                    }.buttonStyle(.plain)
                        .accessibilityLabel(Text(item.rawValue))
                        .accessibilityValue(Text(n > 0 ? "\(n) unread" : ""))
                        .accessibilityAddTraits(section == item ? .isSelected : [])
                }
            }
            .padding(16)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(GiverColors.panel)
    }
    private func tabletIcon(_ item: MainArea) -> String {
        switch item {
        case .home: return "house"
        case .search: return "magnifyingglass"
        case .messages: return "envelope"
        case .alerts: return "bell"
        case .trending: return "chart.line.uptrend.xyaxis"
        case .saved: return "bookmark"
        case .safety: return "shield"
        case .privacy: return "lock"
        case .modTools: return "checkmark.shield"
        case .admin: return "shield.lefthalf.filled"
        }
    }

    private func refreshBadges() async {
        let generation = UUID()
        badgeGeneration = generation
        let account = member.id
        async let nextAlerts = try? model.api.alertCount()
        async let nextMessages = try? model.api.dmCount()
        let (alertValue, messageValue) = await (nextAlerts, nextMessages)
        guard !Task.isCancelled, badgeGeneration == generation, model.member?.id == account else { return }
        if let alertValue { alerts = alertValue }
        if let messageValue { messages = messageValue }
    }
}

// Decode off the UI thread, sizing the image to its rendered purpose.
private func downsampleImage(_ data: Data, maxPixels: Int) async -> UIImage? {
    let image = await Task.detached(priority: .utility) { () -> CGImage? in
        guard let source = CGImageSourceCreateWithData(data as CFData, [
            kCGImageSourceShouldCache: false
        ] as CFDictionary) else { return nil }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: maxPixels,
            kCGImageSourceShouldCacheImmediately: true,
        ]
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
    }.value
    guard !Task.isCancelled, let image else { return nil }
    return UIImage(cgImage: image)
}

// The server is the sole authority. Missing or false never gets a badge.
struct FounderBadge: View {
    let earned: Bool?
    var body: some View {
        if earned == true {
            Text("1st 100")
                .font(.caption2.weight(.semibold))
                .foregroundStyle(Color(red: 0.25, green: 0.13, blue: 0.02))
                .padding(.horizontal, 5).padding(.vertical, 3)
                .background(Color(red: 1.0, green: 0.81, blue: 0.44), in: Capsule())
                .fixedSize(horizontal: true, vertical: false)
                .accessibilityLabel("1st 100 founding member")
        }
    }
}

struct MemberAvatar: View {
    let api: GiverAPI
    let name: String
    let path: String?
    let color: String?
    let size: CGFloat
    var enlargeProfile: String? = nil
    @State private var enlarged = false
    @Environment(\.displayScale) private var displayScale
    @State private var photo: UIImage?
    private var background: Color {
        guard let color, let code = UInt32(color.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) else { return GiverColors.soft }
        return Color(red: Double((code >> 16) & 255) / 255, green: Double((code >> 8) & 255) / 255, blue: Double(code & 255) / 255)
    }
    private var thumbnail: some View {
        ZStack {
            Circle().fill(background)
            if let photo { Image(uiImage: photo).resizable().scaledToFill() }
            else { Text(String(name.prefix(1)).uppercased()).font(.headline).foregroundStyle(.white) }
        }.frame(width: size, height: size).clipShape(Circle())
    }
    var body: some View {
        Group {
            if let enlargeProfile, let path, photo != nil {
                Button { enlarged = true } label: { thumbnail }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Enlarge \(name) profile picture")
                    .fullScreenCover(isPresented: $enlarged) {
                        ProfilePhotoViewer(api: api, name: name, handle: enlargeProfile, path: path,
                                           close: { enlarged = false })
                    }
            } else {
                thumbnail.accessibilityHidden(true)
            }
        }
        .task(id: path) {
            photo = nil
            guard let path, let data = try? await api.imageData(path: path), !Task.isCancelled,
                  let decoded = await downsampleImage(data, maxPixels: max(1, Int(size * displayScale))),
                  !Task.isCancelled else { return }
            photo = decoded
        }
    }
}

struct FullScreenPhoto: View {
    let photo: UIImage?
    let label: String
    var failed = false
    let close: () -> Void
    var body: some View {
        ZStack(alignment: .topTrailing) {
            Color.black.ignoresSafeArea()
            if let photo {
                Image(uiImage: photo).resizable().scaledToFit()
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityLabel(label)
            } else if failed {
                Text("This photo couldn’t be loaded.").foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ProgressView("Loading photo…").tint(.white).foregroundStyle(.white)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            Button(action: close) {
                Image(systemName: "xmark.circle.fill").font(.largeTitle).foregroundStyle(.white)
                    .frame(width: 44, height: 44).padding()
            }.accessibilityLabel("Close photo")
        }
        .accessibilityAction(.escape) { close() }
    }
}

struct ProfilePhotoViewer: View {
    let api: GiverAPI
    let name, handle, path: String
    let close: () -> Void
    @State private var photo: UIImage?
    @State private var failed = false
    var body: some View {
        FullScreenPhoto(photo: photo, label: "\(name) profile picture", failed: failed, close: close)
            .task {
                do {
                    let bytes = try await api.profilePhotoData(handle: handle, expectedPath: path)
                    guard !Task.isCancelled, let decoded = await downsampleImage(bytes, maxPixels: 1024),
                          !Task.isCancelled else { if !Task.isCancelled { failed = true }; return }
                    photo = decoded
                } catch { if !Task.isCancelled { failed = true } }
            }
    }
}
struct PhotoAttachment: View {
    let api: GiverAPI
    let id: String
    var reportID: String? = nil
    var galleryLabel: String? = nil
    var galleryButtonID: String? = nil
    var onEnlarge: (() -> Void)? = nil
    @State private var photo: UIImage?
    @State private var failed = false
    @State private var enlarged = false
    var body: some View {
        Group {
            if let photo {
                Button { if let onEnlarge { onEnlarge() } else { enlarged = true } } label: {
                    Image(uiImage: photo).resizable().scaledToFit().frame(maxHeight: 350)
                        .frame(maxWidth: .infinity).background(GiverColors.soft)
                        .overlay(alignment: .bottomTrailing) {
                            Image(systemName: "arrow.up.left.and.arrow.down.right").padding(8)
                                .background(.black.opacity(0.7), in: RoundedRectangle(cornerRadius: 8))
                                .foregroundStyle(.white).padding(6)
                        }
                }.buttonStyle(.plain).accessibilityLabel(galleryLabel ?? "Enlarge posted photo")
                .accessibilityIdentifier(galleryButtonID ?? "posted-photo-enlarge")
                .fullScreenCover(isPresented: $enlarged) {
                    FullScreenPhoto(photo: photo, label: "Post photo", close: { enlarged = false })
                }
            } else if failed { Label("Photo unavailable", systemImage: "photo").font(.caption).foregroundStyle(GiverColors.muted) }
            else { ProgressView().frame(maxWidth: .infinity, minHeight: 90) }
        }.clipShape(RoundedRectangle(cornerRadius: 14))
        .task(id: id) {
            photo = nil; failed = false
            guard UUID(uuidString: id) != nil,
                  let data = try? await api.imageData(path: "/api/media/" + id + (reportID.map { "?report=" + $0 } ?? "")), !Task.isCancelled,
                  let decoded = await downsampleImage(data, maxPixels: 2400),
                  !Task.isCancelled else { if !Task.isCancelled { failed = true }; return }
            photo = decoded
        }
    }
}
private struct GalleryOpenRequest: Identifiable {
    let id = UUID()
    let selection: PhotoGallerySelection
    let viewerID: String
}
struct PhotoGallery: View {
    @ObservedObject var model: AppModel
    let ids: [String]
    let sourcePostID: String
    @Environment(\.scenePhase) private var phase
    @State private var open: GalleryOpenRequest?
    private var available: Bool {
        model.member != nil && model.member?.agePolicy?.restricted != true &&
        !model.deletedPostIDs.contains(sourcePostID) && PhotoGallerySelection(ids:ids,index:0) != nil
    }
    var body: some View {
        if available {
            // At most four reviewed thumbnails in this visible post. A small
            // non-lazy grid keeps both rows and their hit targets stable while
            // image data arrives. Reserve the same bounded cell height for
            // loading, loaded and unavailable thumbnails: no feed jump.
            Grid(horizontalSpacing:4,verticalSpacing:4) {
                ForEach(0..<((ids.count + 1) / 2),id:\.self) { row in
                    GridRow {
                        ForEach(0..<2,id:\.self) { column in
                            let index = row * 2 + column
                            if ids.indices.contains(index) {
                                PhotoAttachment(api:model.api,id:ids[index],
                                                galleryLabel:"Open photo \(index + 1) of \(ids.count)",
                                                galleryButtonID:"gallery-thumbnail-\(index + 1)",
                                                onEnlarge:{ openAt(index) })
                                    .frame(maxWidth:.infinity)
                                    .frame(height:180)
                            } else {
                                Color.clear.frame(maxWidth:.infinity).frame(height:180)
                                    .accessibilityHidden(true)
                            }
                        }
                    }
                }
            }.frame(maxWidth:.infinity)
            .fullScreenCover(item:$open) { request in
                FullScreenGallery(model:model,selection:request.selection,viewerID:request.viewerID,
                                  sourcePostID:sourcePostID,close:{open = nil})
            }
            .onChange(of:ids) { _,_ in open = nil }
            .onChange(of:model.member?.id) { _,_ in open = nil }
            .onChange(of:model.member?.agePolicy?.access) { _,_ in open = nil }
            .onChange(of:phase) { _,value in if value != .active { open = nil } }
        } else {
            Label("Photos unavailable",systemImage:"photo").foregroundStyle(GiverColors.muted).font(.caption)
        }
    }
    private func openAt(_ index: Int) {
        guard available, phase == .active, let viewerID = model.member?.id,
              let selection = PhotoGallerySelection(ids:ids,index:index) else { return }
        open = GalleryOpenRequest(selection:selection,viewerID:viewerID)
    }
}

/// Only the selected expanded photo is fetched. Existing image endpoint
/// rechecks membership, visibility and review permission; no disk cache or
/// adjacent prefetch. Closing leaves the underlying feed hierarchy intact.
private struct FullScreenGallery: View {
    @ObservedObject var model: AppModel
    @State private var selection: PhotoGallerySelection
    let viewerID, sourcePostID: String
    let close: () -> Void
    @Environment(\.scenePhase) private var phase
    @State private var photo: UIImage?
    @State private var failed = false
    @State private var loadID = UUID()
    init(model:AppModel,selection:PhotoGallerySelection,viewerID:String,sourcePostID:String,close:@escaping()->Void) {
        self.model=model; _selection=State(initialValue:selection); self.viewerID=viewerID
        self.sourcePostID=sourcePostID; self.close=close
    }
    private var eligible: Bool {
        model.member?.id == viewerID && model.member?.agePolicy?.restricted != true &&
        !model.deletedPostIDs.contains(sourcePostID) && phase == .active
    }
    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
            VStack(spacing:10) {
                HStack {
                    Text("Photo \(selection.index + 1) of \(selection.ids.count)")
                        .font(.headline).foregroundStyle(.white)
                        .accessibilityIdentifier("gallery-page-count")
                    Spacer()
                    Button(action:close) {
                        Image(systemName:"xmark.circle.fill").font(.title)
                            .frame(width:44,height:44)
                    }.foregroundStyle(.white).accessibilityLabel("Close photo gallery")
                        .accessibilityIdentifier("gallery-close")
                }.padding(.horizontal,12)
                ZStack {
                    if let photo {
                        Image(uiImage:photo).resizable().scaledToFit()
                            .accessibilityLabel("Posted photo \(selection.index + 1)")
                    } else if failed {
                        Text("This photo couldn’t be loaded.").foregroundStyle(.white)
                    } else {
                        ProgressView("Loading photo…").tint(.white).foregroundStyle(.white)
                    }
                }.frame(maxWidth:.infinity,maxHeight:.infinity)
                    .contentShape(Rectangle())
                    .accessibilityIdentifier("gallery-image-area")
                    .gesture(DragGesture(minimumDistance:22).onEnded { drag in
                        let horizontal = drag.translation.width, vertical = drag.translation.height
                        guard abs(horizontal) >= 45, abs(horizontal) > abs(vertical) * 1.2 else { return }
                        move(horizontal < 0 ? 1 : -1)
                    })
                    .accessibilityAdjustableAction { direction in
                        switch direction { case .increment:move(1); case .decrement:move(-1); @unknown default:break }
                    }
                HStack {
                    Button { move(-1) } label: {
                        Label("Previous",systemImage:"chevron.left").frame(minWidth:88,minHeight:44)
                    }.disabled(!selection.canGoPrevious)
                        .accessibilityIdentifier("gallery-previous")
                    Spacer()
                    Button { move(1) } label: {
                        Label("Next",systemImage:"chevron.right").frame(minWidth:88,minHeight:44)
                    }.disabled(!selection.canGoNext)
                        .accessibilityIdentifier("gallery-next")
                }.foregroundStyle(.white).padding(.horizontal,12)
            }.padding(.vertical,8)
        }.accessibilityAction(.escape) { close() }
            .task(id:selection.currentID) { await loadSelected() }
            .onChange(of:eligible) { _,value in if !value { photo=nil; close() } }
            .onDisappear { photo=nil; loadID=UUID() }
    }
    private func move(_ direction:Int) {
        guard eligible else { return }
        if selection.move(by:direction) {
            loadID=UUID(); photo=nil; failed=false
        }
    }
    private func loadSelected() async {
        let id=selection.currentID, request=UUID()
        loadID=request; photo=nil; failed=false
        guard eligible else { return }
        do {
            let data=try await model.api.imageData(path:"/api/media/" + id)
            guard !Task.isCancelled,eligible,loadID == request,selection.currentID == id else { return }
            let decoded=await downsampleImage(data,maxPixels:2400)
            guard !Task.isCancelled,eligible,loadID == request,selection.currentID == id else { return }
            if let decoded { photo=decoded } else { failed=true }
        } catch {
            if !Task.isCancelled,eligible,loadID == request,selection.currentID == id { failed=true }
        }
    }
}
struct VideoAttachment: View {
    let api: GiverAPI
    let id: String
    var reportID: String? = nil
    @Environment(\.scenePhase) private var phase
    @State private var file: URL?
    @State private var player: AVPlayer?
    @State private var requested = false
    @State private var failed = false
    var body: some View {
        Group {
            if let player {
                VideoPlayer(player: player)
                    .clipShape(RoundedRectangle(cornerRadius: 12))
            } else {
                Button {
                    failed = false; requested = true
                } label: {
                    HStack {
                        Image(systemName: "play.circle.fill").font(.title2)
                        Text(failed ? "Retry video" : requested ? "Loading video…" : "Play video")
                    }.padding(16).frame(maxWidth: .infinity, maxHeight: .infinity).background(GiverColors.soft, in: RoundedRectangle(cornerRadius: 12))
                }.buttonStyle(.plain).disabled(requested)
            }
        }
        // Loading, playback, failure and cleanup use one bounded footprint.
        .frame(height: 240)
        .task(id: requested) {
            guard requested else { return }
            do {
                let data = try await api.videoData(id: id, reportID: reportID)
                guard !Task.isCancelled else { return }
                let path = FileManager.default.temporaryDirectory.appendingPathComponent("giver-video-" + UUID().uuidString + ".mp4")
                try data.write(to: path, options: [.atomic, .completeFileProtection])
                file = path
                let playback = AVPlayer(url: path)
                player = playback; playback.play()
            } catch {
                if !Task.isCancelled { failed = true; requested = false }
            }
        }
        .onChange(of: phase) { _, newPhase in if newPhase != .active { player?.pause() } }
        .onDisappear {
            player?.pause(); player = nil
            if let file { try? FileManager.default.removeItem(at: file) }
            file = nil; requested = false
        }
    }
}

// Never rasterize an original GIF through UIImage. Import an explicitly
// selected GIF as a bounded file, retaining no filename or file URL.
#if DEBUG
// Original synthetic two-frame GIF; never accesses device photos or the network.
enum NativeOriginalGIFFixture {
    static let data = Data(base64Encoded:"R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAALAAAAAABAAEAAAICRAEAIfkEAAoAAAAsAAAAAAEAAQAAAgJMAQA7")!
    static let assetID = "00000000-0000-4000-8000-000000000401"
}
#endif
struct SelectedGIF: Transferable {
    let data: Data
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .gif) { source in
            let handle = try FileHandle(forReadingFrom: source.file)
            defer { try? handle.close() }
            var data = Data()
            while data.count <= NativeComposerGIFDraft.maxBytes {
                let remaining = NativeComposerGIFDraft.maxBytes + 1 - data.count
                guard let part = try handle.read(upToCount: min(64 * 1024, remaining)), !part.isEmpty else { break }
                data.append(part)
            }
            guard NativeComposerGIFDraft.acceptsOriginal(data) else {
                throw APIError(status: 400, message: "Choose an original GIF no larger than 4 MiB.")
            }
            return SelectedGIF(data: data)
        }
    }
}

// Read imported movie data only after checking its file size.
struct SelectedVideo: Transferable {
    let data: Data
    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .movie) { source in
            let size = try source.file.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            guard size > 0, size <= GiverVideoLimits.maxUploadBytes else { throw APIError(status: 413, message: "Videos must be 20 MB or smaller.") }
            return SelectedVideo(data: try Data(contentsOf: source.file))
        }
    }
}
// Viewport-only data for one mounted feed and one return, never persisted.
private struct FeedReturnPosition {
    struct Candidate { let id: String; let offset: CGFloat }
    let scope: String
    let date: Date
    let candidates: [Candidate]
}
private struct FeedRowFrames: PreferenceKey {
    static var defaultValue: [String: CGRect] { [:] }
    static func reduce(value: inout [String: CGRect], nextValue: () -> [String: CGRect]) {
        value.merge(nextValue()) { _, new in new }
    }
}
@MainActor private final class FeedViewport {
    // Plain reference storage: scroll measurement does not invalidate the feed.
    var frames: [String: CGRect] = [:]
    weak var probe: UIView?
    func adjust(by delta: CGFloat) -> Bool {
        guard let probe, probe.window != nil, delta.isFinite else { return false }
        var ancestor = probe.superview
        while let view = ancestor {
            if let scroll = view as? UIScrollView {
                let lower = -scroll.adjustedContentInset.top
                let upper = max(lower, scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom)
                scroll.setContentOffset(CGPoint(x: scroll.contentOffset.x, y: min(upper, max(lower, scroll.contentOffset.y + delta))), animated: false)
                return true
            }
            ancestor = view.superview
        }
        return false
    }
}
private struct FeedViewportProbe: UIViewRepresentable {
    let viewport: FeedViewport
    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        view.accessibilityElementsHidden = true
        viewport.probe = view
        return view
    }
    func updateUIView(_ uiView: UIView, context: Context) { viewport.probe = uiView }
}
private struct HomeFeedTabWidth: ViewModifier {
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    func body(content: Content) -> some View {
        if dynamicTypeSize.isAccessibilitySize { content }
        else { content.containerRelativeFrame(.horizontal) }
    }
}

struct FeedScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @Binding var tab: FeedTab
    @Binding var canadaOnly: Bool
    @Binding var location: String
    let homeDraft: ComposeDraft
    @State private var locationOpen = false
    @State private var locationDraft = ""
    @FocusState private var locationFocused: Bool
    var autoplayAllowed = false
    @State private var posts: [Post] = []
    @State private var loading = true
    @State private var compose = false
    @State private var composerPosition: FeedReturnPosition?
    @State private var generation = 0
    @State private var hiddenAuthors: Set<String> = []
    @State private var seen: [String: Double] = [:]
    private var seenKey: String { "giver-native-seen-" + member.id }

    @State private var feedViewport = FeedViewport()
    @State private var threadID: String?
    @State private var returnPosition: FeedReturnPosition?
    @State private var returnRevision = 0
    private let feedSpace = "giver-home-feed-scroll"
    private var scope: String { member.id + "|" + tab.rawValue + "|" + String(canadaOnly) + "|" + location }
    private var returning: Bool { returnPosition != nil && threadID == nil }
    private var cleanedLocation: String { locationDraft.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var validLocation: Bool {
        cleanedLocation.isEmpty || (cleanedLocation.utf16.count <= 40 &&
            cleanedLocation.range(of: #"^[\p{L}\p{N}][\p{L}\p{N} .,'’-]{0,39}$"#, options: .regularExpression) != nil)
    }
    private func chooseScope(_ canada: Bool) {
        canadaOnly = canada; location = ""; locationDraft = ""; locationFocused = false; locationOpen = false
    }
    private func applyLocation() {
        guard validLocation else { return }
        canadaOnly = false
        location = cleanedLocation == "ALL" ? "" : cleanedLocation
        locationFocused = false; locationOpen = false
    }

    var body: some View {
        GeometryReader { geometry in
        ScrollViewReader { proxy in
        ScrollView {
            LazyVStack(spacing: 0) {
                Color.clear.frame(height: 1).id("giver-home-feed-top").accessibilityHidden(true)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 0) {
                        ForEach(FeedTab.allCases) { item in
                            Button { tab = item } label: {
                                VStack(spacing: 0) {
                                    Text(item.label).font(.subheadline.weight(.semibold))
                                        .foregroundStyle(tab == item ? GiverColors.accent : GiverColors.muted)
                                        .padding(.horizontal, 12).frame(minHeight: 44)
                                    Rectangle().fill(tab == item ? GiverColors.accent : Color.clear)
                                        .frame(height: 2)
                                }.frame(maxWidth: .infinity).contentShape(Rectangle())
                            }.buttonStyle(.plain)
                                .accessibilityIdentifier("feed-tab-" + item.rawValue)
                                .accessibilityAddTraits(tab == item ? .isSelected : [])
                        }
                    }.padding(.horizontal, 8)
                        .modifier(HomeFeedTabWidth())
                }.background(GiverColors.panel)
                Divider().overlay(GiverColors.line)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        Button { chooseScope(false) } label: { GiverPill(title: "Anywhere", selected: !canadaOnly && location.isEmpty) }
                            .accessibilityAddTraits(!canadaOnly && location.isEmpty ? .isSelected : [])
                        Button { chooseScope(true) } label: { GiverPill(title: "🇨🇦 Canada only", selected: canadaOnly) }
                            .accessibilityAddTraits(canadaOnly ? .isSelected : [])
                        NavigationLink { CabinsScreen(model: model, member: member) } label: {
                            GiverPill(title: "🛖 Cabins", selected: false)
                        }
                        NavigationLink { TrendingNewsScreen(model: model, member: member) } label: {
                            GiverPill(title: "Trending News", selected: false)
                        }
                        NavigationLink { SearchScreen(model: model, member: member) } label: {
                            GiverPill(title: "Trending", selected: false)
                        }
                        Button {
                            locationDraft = location; locationOpen.toggle()
                        } label: {
                            GiverPill(title: location.isEmpty ? "Location" : "Location: " + location, selected: !location.isEmpty)
                        }.accessibilityIdentifier("home-location-toggle")
                            .accessibilityValue(location.isEmpty ? "Anywhere" : location)
                            .accessibilityHint("Opens a manual city, region or country filter")
                            .accessibilityAddTraits(!location.isEmpty ? .isSelected : [])
                    }.buttonStyle(.plain).padding(.horizontal, 12).padding(.vertical, 4)
                }.accessibilityIdentifier("home-discovery-filters")
                if locationOpen {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Filter by city, region or country (optional). No GPS used.").font(.caption)
                            .foregroundStyle(GiverColors.muted)
                        TextField("Anywhere", text: $locationDraft)
                            .textFieldStyle(.roundedBorder).frame(minHeight:44)
                            .accessibilityLabel("Location filter")
                            .accessibilityIdentifier("home-location-field")
                            .focused($locationFocused)
                        if !validLocation { Text("Use up to 40 letters, numbers, or ordinary location punctuation.").font(.caption).foregroundStyle(GiverColors.warning) }
                        Button { applyLocation() } label: { GiverPill(title:"Apply location",selected:true) }
                            .buttonStyle(.plain).disabled(!validLocation)
                            .accessibilityIdentifier("home-location-apply")
                    }.padding(.horizontal,12).padding(.vertical,4)
                }
                if canadaOnly { Text("Uses the author’s shared location. No GPS used.").font(.caption).foregroundStyle(GiverColors.muted).padding(.horizontal, 12) }
                if tab == .campfire { Text("Recent posts you haven’t seen here come first.").font(.caption).foregroundStyle(GiverColors.muted).padding(.horizontal, 12) }
                Divider().overlay(GiverColors.line)
                if let warning = member.warningNote { Text("Moderator warning: " + warning).foregroundStyle(GiverColors.warning).padding(16) }
                if loading && posts.isEmpty { ProgressView("Loading feed…").padding(24) }
                if !loading && posts.isEmpty {
                    Text(canadaOnly ? "No Canadian posts here yet. Switch to Anywhere to see more." : (location.isEmpty ? "The feed is quiet." : "No posts from this location yet.")).foregroundStyle(GiverColors.muted).padding(24)
                }
                ForEach(posts.filter { !model.deletedPostIDs.contains($0.id) }) { post in
                    VStack(spacing: 0) {
                        PostTile(model: model, member: member, post: post, autoplayOnHome: autoplayAllowed && !compose && threadID == nil && !returning,
                                 onThreadRequested: { target in openThread(target, from: post.id, height: geometry.size.height) },
                                 didBlock: { author in
                            hiddenAuthors.insert(author.id); posts.removeAll { $0.author.id == author.id }
                        }).id(returnRevision)
                        Divider().overlay(GiverColors.line)
                    }.id(post.id)
                    .background(GeometryReader { row in
                        Color.clear.preference(key: FeedRowFrames.self, value: [post.id: row.frame(in: .named(feedSpace))])
                    })
                    .task(id: tab) {
                        guard tab == .campfire else { return }
                        do { try await Task.sleep(for: .milliseconds(800)) } catch { return }
                        seen[post.id] = Date().timeIntervalSince1970
                        seen = Dictionary(uniqueKeysWithValues: seen.sorted { $0.value > $1.value }.prefix(250).map { ($0.key, $0.value) })
                        UserDefaults.standard.set(seen, forKey: seenKey)
                    }
                }
                Color.clear.frame(height:76).accessibilityHidden(true)
            }.background(FeedViewportProbe(viewport: feedViewport).allowsHitTesting(false))
        }.coordinateSpace(name: feedSpace)
        .onPreferenceChange(FeedRowFrames.self) { feedViewport.frames = $0 }
        .accessibilityIdentifier("giver-home-feed-scroll")
        .opacity(returning ? 0 : 1)
        .allowsHitTesting(!returning)
        .accessibilityHidden(returning)
        .overlay { if returning { ProgressView("Returning to feed…").padding() } }
        .overlay(alignment: .bottomTrailing) {
            if !returning && threadID == nil {
                Button {
                    guard !compose, model.member?.id == member.id else { return }
                    composerPosition = capturePosition(height: geometry.size.height)
                    compose = true
                } label: {
                    Image(systemName:"plus").font(.title2.weight(.semibold))
                        .foregroundStyle(.white).frame(width:52,height:52)
                        .background(GiverColors.accent,in:Circle())
                        .shadow(color:.black.opacity(0.22),radius:4,x:0,y:2)
                        .contentShape(Circle())
                }.buttonStyle(.plain)
                    .accessibilityLabel("New post")
                    .accessibilityHint("Opens the composer without leaving your feed position")
                    .accessibilityIdentifier("open-public-composer")
                    .padding(12)
            }
        }
        .background(GiverColors.bg)
        .toolbar(.hidden, for: .navigationBar)
        .navigationDestination(item: $threadID) { id in
            ThreadScreen(model: model, member: member, id: id)
        }
        .refreshable { _ = await load() }
        .task(id: scope + "|" + (threadID ?? "-")) {
            guard threadID == nil else { return }
            if let position = returnPosition, position.scope == scope {
                await restore(position, proxy: proxy, height: geometry.size.height)
            } else {
                returnPosition = nil
                _ = await load(clear: true)
            }
        }
        .onChange(of: model.deletedPostIDs) { _, ids in
            posts.removeAll { ids.contains($0.id) }
            if returnPosition == nil { Task { await load() } }
        }
        .onChange(of: model.muteRevision) { _, _ in if returnPosition == nil { Task { await load() } } }
        .sheet(isPresented: $compose, onDismiss: { composerPosition = nil }) {
            ComposeScreen(model: model, retainedDraft: homeDraft) {
                // Only a successfully published draft is cleared. Closing
                // without publishing leaves the same account-scoped draft.
                homeDraft.reset()
                if let anchor = composerPosition, anchor.scope == scope {
                    returnPosition = anchor
                    Task { await restore(anchor, proxy: proxy, height: geometry.size.height, resetCards: false) }
                } else { Task { await load() } }
            }
        }
        }
        }
    }
    private func allowedAnchorIDs() -> Set<String> {
        Set(posts.filter { $0.hidden != true && $0.removed != true &&
            !model.deletedPostIDs.contains($0.id) && !model.blockedProfileIDs.contains($0.author.id) }.map(\.id))
    }
    private func capturePosition(preferredRowID: String? = nil, height: CGFloat) -> FeedReturnPosition {
        let allowed = allowedAnchorIDs()
        let visible = feedViewport.frames.filter { id, rect in
            allowed.contains(id) && rect.minY.isFinite && rect.height > 0 && rect.maxY > 0 && rect.minY < height
        }.sorted { lhs, rhs in
            if lhs.key == preferredRowID { return rhs.key != preferredRowID }
            if rhs.key == preferredRowID { return false }
            return lhs.value.minY < rhs.value.minY
        }
        return FeedReturnPosition(scope: scope, date: Date(),
            candidates: visible.prefix(8).map { .init(id: $0.key, offset: $0.value.minY) })
    }
    private func openThread(_ id: String, from rowID: String, height: CGFloat) {
        guard threadID == nil, returnPosition == nil, model.member?.id == member.id, UUID(uuidString: id) != nil else { return }
        returnPosition = capturePosition(preferredRowID: rowID, height: height)
        threadID = id
    }
    private func restore(_ position: FeedReturnPosition, proxy: ScrollViewProxy, height: CGFloat, resetCards: Bool = true) async {
        let expectedScope = scope
        guard position.scope == expectedScope, model.member?.id == member.id else { posts = []; returnPosition = nil; return }
        // Keep the scroll hierarchy mounted, but don't expose old rows on Back.
        // Never reveal stale feed data when fresh authorization/content fails.
        guard await load() else {
            if !Task.isCancelled, expectedScope == scope { posts = []; returnPosition = nil }
            return
        }
        guard !Task.isCancelled, threadID == nil, expectedScope == scope, model.member?.id == member.id else { return }
        if resetCards { returnRevision += 1 } // conversation return only; publishing keeps existing card/player identity
        defer { if !Task.isCancelled, expectedScope == scope, threadID == nil { returnPosition = nil } }
        let age = Date().timeIntervalSince(position.date)
        guard age >= 0, age <= 1800, height.isFinite, height > 0 else {
            proxy.scrollTo("giver-home-feed-top", anchor: .top); return
        }
        let allowed = allowedAnchorIDs()
        guard let anchor = position.candidates.first(where: { allowed.contains($0.id) }) else {
            proxy.scrollTo("giver-home-feed-top", anchor: .top); return
        }
        do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
        guard expectedScope == scope, threadID == nil, model.member?.id == member.id else { return }
        if let frame = feedViewport.frames[anchor.id], abs(frame.minY - anchor.offset) <= 2 { return }
        proxy.scrollTo(anchor.id, anchor: .top)
        for _ in 0..<4 {
            do { try await Task.sleep(for: .milliseconds(90)) } catch { return }
            guard expectedScope == scope, threadID == nil, model.member?.id == member.id else { return }
            guard let frame = feedViewport.frames[anchor.id] else { continue }
            let delta = frame.minY - anchor.offset
            if abs(delta) <= 2 { return }
            if !feedViewport.adjust(by: delta) {
                // Public SwiftUI alignment fallback if the native probe is
                // unavailable. Never retain a global scroll view reference.
                let available = height - frame.height
                if abs(available) > 1 { proxy.scrollTo(anchor.id, anchor: UnitPoint(x: 0.5, y: min(2, max(-2, anchor.offset / available)))) }
                return
            }
        }
    }
    @discardableResult private func load(clear: Bool = false) async -> Bool {
        generation += 1; let request = generation; let selection = tab; let requestedScope = scope
        if clear { posts = [] }
        loading = true; defer { if request == generation { loading = false } }
        do {
            let result = try await model.api.feed(selection, canadaOnly: canadaOnly, location: location)
            guard !Task.isCancelled, request == generation, requestedScope == scope, model.member?.id == member.id else { return false }
            var ids = Set<String>()
            let visible = result.filter { $0.replyToId == nil && !hiddenAuthors.contains($0.author.id) && !model.blockedProfileIDs.contains($0.author.id) && !model.deletedPostIDs.contains($0.id) && ids.insert($0.id).inserted }
            let now = Date().timeIntervalSince1970
            seen = (UserDefaults.standard.dictionary(forKey: seenKey) as? [String: Double] ?? seen).filter { $0.value > now - 604800 && $0.value <= now }
            posts = selection == .campfire ? orderCampfire(visible, seen: Set(seen.keys)) : visible
            return true
        } catch { if request == generation, !Task.isCancelled { model.present(error) }; return false }
    }
}
struct MediaReviewNotice: View {
    let state: MediaReviewState
    let privatePreview: Bool
    var body: some View {
        if let notice = state.notice {
            VStack(alignment: .leading, spacing: 4) {
                Label(notice, systemImage: state == .pending ? "clock" : "lock")
                if privatePreview { Text("Private preview: other members cannot see this attachment.") }
            }.font(.caption).foregroundStyle(GiverColors.muted)
                .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                .background(GiverColors.soft, in: RoundedRectangle(cornerRadius: 8))
                .accessibilityElement(children: .combine)
        }
    }
}


private struct PostEditScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    let original: Post
    let onSaved: (Post) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var expired = false
    @State private var saving = false
    @State private var message = ""
    @State private var confirmPii = false
    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Text("Edit post text").font(.headline)
                TextEditor(text: $text).frame(minHeight: 140)
                    .accessibilityLabel("Edit post text")
                    .disabled(saving || expired)
                    .onChange(of: text) { _, _ in confirmPii = false; message = "" }
                SafeShareConversionPanel(model:model,draft:$text,enabled:!saving && !expired)
                Text("\(text.utf16.count) / \(PostBodyLength.limit) · Attachments stay the same.")
                    .font(.caption).foregroundStyle(.secondary)
                if expired { Text("The five-minute editing window has closed.").font(.caption).foregroundStyle(.secondary) }
                if !message.isEmpty { Text(message).foregroundStyle(.red).font(.caption) }
                Button(confirmPii ? "Confirm and save" : "Save changes") {
                    guard !saving, original.canEdit(viewerID: member.id), model.member?.id == member.id else { expired = true; return }
                    guard !PublicShareProtection.inspect(text).blocked else { message = PublicShareProtection.warning; return }
                    saving = true
                    Task {
                        defer { saving = false }
                        do {
                            let result = try await model.api.editOwnPost(original, body: text, confirmPii: confirmPii)
                            guard model.member?.id == member.id else { return }
                            onSaved(result)
                        } catch {
                            message = error.localizedDescription
                            confirmPii = message.contains("Confirm before publishing")
                            if message.contains("editing window has closed") { expired = true }
                        }
                    }
                }.buttonStyle(.borderedProminent)
                    .disabled(saving || expired || PostBodyLength.problem(text) != nil || PublicShareProtection.inspect(text).blocked)
                Spacer()
            }.padding()
                .navigationTitle("Edit post")
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(saving) }
                }
        }
        .interactiveDismissDisabled(saving)
        .task {
            text = PublicShareProtection.inspect(original.body).text
            guard original.canEdit(viewerID: member.id), let deadline = parsePostDate(original.editUntil) else { expired = true; return }
            do { try await Task.sleep(for: .seconds(max(0,deadline.timeIntervalSinceNow))) }
            catch { return }
            expired = true
        }
    }
}

struct PostTile: View {
    @ObservedObject var model: AppModel
    let member: Member
    let sourcePost: Post
    let autoplayOnHome: Bool
    @State private var post: Post
    var didBlock: (Member) -> Void
    var didReply: () -> Void
    var onThreadRequested: ((String) -> Void)?
    init(model: AppModel, member: Member, post: Post, autoplayOnHome: Bool = false, replyInitiallyOpen:Bool = false,
         onThreadRequested: ((String) -> Void)? = nil,
         didBlock: @escaping (Member) -> Void = { _ in }, didReply: @escaping () -> Void = {}) {
        self.model = model; self.member = member; sourcePost = post
        self.autoplayOnHome = autoplayOnHome
        _post = State(initialValue: post)
        _replying = State(initialValue:replyInitiallyOpen)
        self.didBlock = didBlock; self.didReply = didReply
        self.onThreadRequested = onThreadRequested
    }
    @State private var replying = false
    @State private var replyIncrement = 0
    @State private var replySent = false
    @State private var status: String?
    @State private var busy = false
    @State private var report: ReportTarget?
    @State private var block = false
    @State private var quote = false
    @State private var confirmDelete = false
    @State private var editing = false
    @State private var editWindowOpen = false
    @State private var suggest = false
    @State private var views: Int?
     var body: some View {
        if !model.deletedPostIDs.contains(post.id) && !model.blockedProfileIDs.contains(post.author.id) {
            tile.onChange(of: sourcePost.mediaAccessFingerprint) { _, _ in
                post = sourcePost // discard stale attachment IDs on server policy refresh
            }.onChange(of: sourcePost.reactionSnapshot) { _, _ in
                post = sourcePost // refresh server-confirmed selection and totals without replacing the feed
            }
        }
    }
    private var openOriginalLabel: some View {
        Label("Open original", systemImage: "arrow.up.right")
            .font(.caption.weight(.semibold))
            .foregroundStyle(GiverColors.accent)
            .padding(.vertical, 8)
            .frame(minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
    }
    @State private var linkCopied = false
    #if DEBUG
    @State private var verifiedSyntheticCopy = false
    #endif
    private var shortTimestamp: String {
        guard let date = parsePostDate(post.createdAt) else { return "Open" }
        let age = max(0, -date.timeIntervalSinceNow)
        if age < 60 { return "now" }
        if age < 3600 { return "\(Int(age / 60))m" }
        if age < 86400 { return "\(Int(age / 3600))h" }
        if age < 604800 { return "\(Int(age / 86400))d" }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }
    private var openThreadLabel: some View {
        Text(shortTimestamp).font(.caption).foregroundStyle(GiverColors.muted)
            .frame(minWidth:44,minHeight:44).contentShape(Rectangle())
    }
    private func copyPermalink(_ permalink: String) {
        guard model.member?.id == member.id, !model.deletedPostIDs.contains(post.id),
              !model.blockedProfileIDs.contains(post.author.id), post.canonicalPermalink == permalink else { return }
        copyVisibleText(permalink); linkCopied = true
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-feed-stability") {
            verifiedSyntheticCopy = (UIPasteboard.general.string == permalink)
        }
        #endif
    }
    private var moreActions: some View {
        Menu {
            if post.canSuggestNote == true && post.hidden != true {
                Button("Suggest a Context Note") { suggest = true }
            }
            Button("Quote") { quote = true }.disabled(post.removed == true)
            if let permalink = post.canonicalPermalink, model.member?.id == member.id {
                Button("Copy link") { copyPermalink(permalink) }
                    .accessibilityIdentifier("copy-post-link-" + post.id)
            }
            if post.hidden != true, post.removed != true, !post.body.isEmpty {
                Button("Copy post text") { copyVisibleText(PublicShareProtection.inspect(post.body).text) }
            }
            if member.id != post.author.id {
                Button("Report post") { report = ReportTarget(post: post, profile: false) }
                Button("Report account") { report = ReportTarget(post: post, profile: true) }
                Button("Mute @"+post.author.handle) {
                    guard !busy else { return }; busy = true
                    Task {
                        defer { busy = false }
                        do {
                            try await model.setMuted(post.author, muted: true)
                            model.notice = "Muted @"+post.author.handle+". You can unmute this member from their profile."
                        } catch { model.present(error) }
                    }
                }.disabled(busy)
                Button("Block @"+post.author.handle, role: .destructive) { block = true }.disabled(busy)
            } else if post.removed != true {
                if editWindowOpen && post.canEdit(viewerID: member.id) {
                    Button("Edit post") { editing = true }.disabled(busy)
                }
                Button("Delete post", role: .destructive) { confirmDelete = true }.disabled(busy)
            }
        } label: {
            Image(systemName:linkCopied ? "checkmark" : "ellipsis").font(.body.weight(.semibold))
                .frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .accessibilityIdentifier("post-more-" + post.id)
            .accessibilityLabel(linkCopied ? "Link copied; More post actions" : "More post actions")
            #if DEBUG
            .accessibilityValue(linkCopied && verifiedSyntheticCopy ? "Synthetic clipboard verified" : "")
            #endif
    }
    private var openCardBackground: some View {
        // A background button is behind content, not an overlay or ancestor
        // gesture. Text selection, links, players and every foreground control
        // retain their own hit targets; only unused card space opens the thread.
        Group {
            if let onThreadRequested {
                Button { onThreadRequested(post.id) } label: {
                    Rectangle().fill(GiverColors.panel)
                }
            } else {
                NavigationLink { AnyView(ThreadScreen(model: model, member: member, id: post.id, initialPost: post)) } label: {
                    Rectangle().fill(GiverColors.panel)
                }
            }
        }.buttonStyle(.plain).accessibilityHidden(true)
    }
    private var tile: some View {
        HStack(alignment: .top, spacing: 11) {
            NavigationLink { AnyView(ProfileScreen(model: model, member: post.author)) } label: {
                MemberAvatar(api: model.api, name: post.author.displayName, path: post.author.avatarUrl, color: post.author.avatarColor, size: 42)
                    .frame(minWidth:44,minHeight:44).contentShape(Rectangle())
            }.buttonStyle(.plain)
            VStack(alignment: .leading, spacing: 7) {
                if let by = post.boostedBy { Text("Boosted by @" + by).font(.caption).foregroundStyle(GiverColors.muted) }
                HStack(alignment: .center, spacing: 6) {
                    NavigationLink { AnyView(ProfileScreen(model: model, member: post.author)) } label: {
                        HStack(spacing: 4) {
                            Text(post.author.displayName).font(.subheadline.bold()).foregroundStyle(GiverColors.ink).lineLimit(1)
                            FounderBadge(earned: post.author.founderBadge)
                        }.frame(minHeight:44).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                    Spacer(minLength: 0)
                    Group {
                        if let onThreadRequested {
                            Button { onThreadRequested(post.id) } label: { openThreadLabel }
                        } else {
                            NavigationLink { AnyView(ThreadScreen(model: model, member: member, id: post.id, initialPost: post)) } label: { openThreadLabel }
                        }
                    }.buttonStyle(.plain)
                        .accessibilityIdentifier("open-post-" + post.id)
                        .accessibilityLabel("Open post and conversation")
                        .accessibilityValue(shortTimestamp)
                    if post.removed != true { moreActions }
                }
                HStack(spacing: 6) {
                    Text("@" + post.author.handle + (post.province.map { " · " + $0 } ?? ""))
                        .font(.caption).foregroundStyle(GiverColors.muted)
                    Spacer(minLength: 0)
                    if member.id != post.author.id && post.removed != true && post.hidden != true {
                        let follow = status ?? post.author.followStatus
                        Button {
                            guard follow == nil, !busy else { return }
                            busy = true
                            Task {
                                defer { busy = false }
                                do { status = try await model.api.follow(post.author.handle) }
                                catch { model.present(error) }
                            }
                        } label: {
                            Text(follow == "accepted" ? "Following" : follow == "pending" ? "Requested" : "Follow")
                                .font(.caption2.weight(.semibold)).padding(.horizontal, 7).padding(.vertical, 6)
                                .overlay(Capsule().stroke(GiverColors.line))
                                .frame(minWidth:44,minHeight:44).contentShape(Rectangle())
                        }.buttonStyle(.plain).disabled(busy || follow != nil)
                    }
                }
                if post.editedAt != nil, post.hidden != true, post.removed != true {
                    Text("Edited").font(.caption2).foregroundStyle(GiverColors.muted)
                }
                if let id = post.cabinId, Cabin.validID(id), let name = post.cabinName, post.hidden != true, post.removed != true {
                    NavigationLink { AnyView(CabinScreen(model: model, member: member, id: id)) } label: {
                        Label(name, systemImage: "house").font(.caption.weight(.semibold))
                    }.buttonStyle(.plain).foregroundStyle(GiverColors.accent)
                }
                if post.removed == true { Text("This post was removed.").foregroundStyle(GiverColors.muted) }
                else {
                    let publicBody = PublicShareProtection.inspect(post.body).text
                    if !publicBody.isEmpty { MentionPostText(model: model, value: publicBody).font(.body).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading) }
                    if model.member?.id == member.id, model.member?.agePolicy?.restricted != true,
                       post.canRepairPublicLink(viewerID:member.id), !editing {
                        AuthorShareRepairPanel(model:model,post:post,viewerID:member.id,onRepair:{ post = $0 })
                    }
                    if model.member?.id == member.id, model.member?.agePolicy?.restricted != true,
                       post.hidden != true, (post.piiFlags ?? []).isEmpty, !editing,
                       let video = SocialVideo.first(in: publicBody), !video.short {
                        SocialVideoInlineCard(model: model, video: video,
                            allowAutomatic: !quote && report == nil && !block && !suggest && !replying && !confirmDelete)
                            .id(member.id + ":" + video.url.absoluteString)
                    }
                    if model.youtubeEmbedsAvailable, post.hidden != true, (post.piiFlags ?? []).isEmpty,
                       let video = YouTubeVideo.first(in: publicBody) {
                        YouTubeInlineCard(model: model, video: video, autoplayOnHome: autoplayOnHome && !quote && report == nil && !block && !suggest && !replying && !confirmDelete && !editing).id(video.id)
                    }
                    if post.hidden == true { Text("Hidden by moderation").font(.caption).foregroundStyle(GiverColors.warning) }
                    if !(post.piiFlags ?? []).isEmpty { Text("Personal-info safeguard flagged this post").font(.caption).foregroundStyle(GiverColors.warning) }
                    if post.hidden != true {
                        MediaReviewNotice(state: post.mediaReviewState, privatePreview: post.mediaReviewState.isHeld && post.permittedMediaID(viewerID: member.id) != nil)
                        if let ids = post.permittedPhotoIDs(viewerID:member.id), !ids.isEmpty {
                            if ids.count == 1 { PhotoAttachment(api: model.api, id: ids[0]) }
                            else { PhotoGallery(model:model,ids:ids,sourcePostID:post.id) }
                        } else if post.photoIds?.isEmpty != false, let id = post.permittedMediaID(viewerID: member.id) {
                            if post.mediaKind == "video" { VideoAttachment(api: model.api, id: id).id(member.id + ":" + post.id + ":" + id) }
                            else { PhotoAttachment(api: model.api, id: id) }
                        }
                    }
                    if model.member?.id == member.id, model.member?.agePolicy?.restricted != true,
                       let attachment=post.permittedCommunityAttachment(viewerID:member.id) {
                        NativeCommunityAttachment(api:model.api,attachment:attachment,
                            allowAutomatic:!quote && report == nil && !block && !suggest && !replying && !confirmDelete && !editing)
                            .id(member.id + ":" + attachment.postID + ":" + attachment.asset.id + ":" + attachment.asset.status)
                    }
                    if let giphyId = post.giphyId { NativeGiphyAttachment(api: model.api, id: giphyId) }
                    if let quoted = post.quote {
                        VStack(alignment: .leading, spacing: 5) {
                            if quoted.unavailable == true || model.deletedPostIDs.contains(quoted.id) || model.blockedProfileHandles.contains(quoted.authorHandle) { Text("Quoted post unavailable.").foregroundStyle(GiverColors.muted) }
                            else {
                                HStack(spacing: 4) {
                                    Text(quoted.authorName + " @" + quoted.authorHandle).font(.caption.bold())
                                    FounderBadge(earned: quoted.authorFounderBadge)
                                }
                                if quoted.removed == true { Text("Quoted post removed").font(.subheadline) }
                                else if quoted.hidden == true { Text(PublicShareProtection.inspect(quoted.body).text).font(.subheadline); Text("Hidden by moderation").font(.caption).foregroundStyle(GiverColors.warning) }
                                else {
                                    if post.hidden != true, quoted.originalNavigationID != nil,
                                       let cabin = quoted.cabinId, Cabin.validID(cabin), let name = quoted.cabinName {
                                        NavigationLink { AnyView(CabinScreen(model: model, member: member, id: cabin)) } label: {
                                            Label(name, systemImage: "house").font(.caption.weight(.semibold))
                                        }.buttonStyle(.plain).foregroundStyle(GiverColors.accent)
                                    }
                                    let publicQuote = PublicShareProtection.inspect(quoted.body).text
                                    MentionPostText(model: model, value: publicQuote).font(.subheadline)
                                        .textSelection(.enabled)
                                    if quoted.editedAt != nil { Text("Edited").font(.caption2).foregroundStyle(GiverColors.muted) }
                                    if post.hidden != true, !quoted.body.isEmpty {
                                        CopyVisibleTextButton(value: publicQuote, kind: "original post")
                                    }
                                    if post.hidden != true, quoted.originalNavigationID != nil {
                                        let previewID = quoted.permittedPrivatePreviewID(viewerHandle: member.handle)
                                        MediaReviewNotice(state: quoted.mediaReviewState, privatePreview: previewID != nil)
                                        if let ids = quoted.permittedPhotoIDs(viewerHandle:member.handle), !ids.isEmpty {
                                            if ids.count == 1 { PhotoAttachment(api: model.api, id: ids[0]) }
                                            else { PhotoGallery(model:model,ids:ids,sourcePostID:quoted.id) }
                                        } else if quoted.photoIds?.isEmpty != false, let id = previewID {
                                            if quoted.mediaKind == "video" { VideoAttachment(api: model.api, id: id).id(member.id + ":" + quoted.id + ":" + id) }
                                            else { PhotoAttachment(api: model.api, id: id) }
                                        }
                                    }
                                    if post.hidden == false, post.removed == false,
                                       model.member?.id == member.id, model.member?.agePolicy?.restricted != true,
                                       let attachment=quoted.permittedCommunityAttachment(viewerHandle:member.handle) {
                                        NativeCommunityAttachment(api:model.api,attachment:attachment,
                                            allowAutomatic:!quote && report == nil && !block && !suggest && !replying && !confirmDelete && !editing)
                                            .id(member.id + ":" + attachment.postID + ":" + attachment.asset.id + ":" + attachment.asset.status)
                                    }
                                    if let originalID = post.originalQuoteNavigationID,
                                       !model.deletedPostIDs.contains(originalID) {
                                        Group {
                                            if let onThreadRequested {
                                                Button { onThreadRequested(originalID) } label: { openOriginalLabel }
                                            } else {
                                                NavigationLink { AnyView(ThreadScreen(model: model, member: member, id: originalID)) } label: { openOriginalLabel }
                                            }
                                        }.buttonStyle(.plain)
                                            .accessibilityHint("Opens the original post and conversation")
                                    }
                                    if model.youtubeEmbedsAvailable, post.hidden != true, quoted.hidden == false,
                                       let video = YouTubeVideo.first(in: publicQuote) {
                                        YouTubeInlineCard(model: model, video: video, autoplayOnHome: autoplayOnHome && !quote && report == nil && !block && !suggest && !replying && !confirmDelete && !editing).id(video.id)
                                    }
                                }
                            }
                        }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(GiverColors.line))
                    }
                    if let note = post.contextNote, let body = note.body {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Context note").font(.caption.bold())
                            Text(linkified(PublicShareProtection.inspect(body).text)).font(.subheadline)
                            if let source = note.sourceUrl { Text(linkified(PublicShareProtection.inspect(source).text)).font(.caption) }
                        }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
                            .background(GiverColors.soft, in: RoundedRectangle(cornerRadius: 10))
                    }
                    ViewThatFits(in: .horizontal) {
                        actionRow.fixedSize(horizontal:true,vertical:false)
                        ScrollView(.horizontal, showsIndicators: false) { actionRow.fixedSize(horizontal:true,vertical:false) }
                    }.font(.caption).foregroundStyle(GiverColors.muted)
                    if replying && post.hidden != true && post.removed != true {
                        ComposeScreen(model: model, replyToId: post.id, inlineCancel: { replying = false }) {
                            replying = false; replyIncrement += 1; replySent = true; didReply()
                        }
                    } else if replySent {
                        Label("Reply posted", systemImage: "checkmark.circle").font(.caption).foregroundStyle(GiverColors.accent)
                    }
                    Text("\(max(views ?? 0, post.viewCount ?? 0)) views").font(.caption2).foregroundStyle(GiverColors.muted)
                }
            }.frame(maxWidth: .infinity, alignment: .leading)
        }.padding(.horizontal, 12).padding(.vertical, 8)
        .background {
            if post.removed == true || post.hidden == true || replying || editing {
                GiverColors.panel
            } else {
                openCardBackground
            }
        }
        .task(id: linkCopied) {
            guard linkCopied else { return }
            do { try await Task.sleep(for: .seconds(12)); linkCopied = false } catch {}
        }
        .onChange(of: post.canonicalPermalink) { _, _ in linkCopied = false }
        .sheet(item: $report) { ReportScreen(model: model, target: $0) }
        .sheet(isPresented: $quote) { ComposeScreen(model: model, quoteOfId: post.id) {} }
        .sheet(isPresented: $suggest) { SuggestNoteScreen(model: model, postId: post.id) }
        .sheet(isPresented: $editing) {
            PostEditScreen(model: model, member: member, original: post) { updated in
                post = updated
                editing = false
            }
        }
        .task(id: post.editUntil) {
            editWindowOpen = post.canEdit(viewerID: member.id)
            if editWindowOpen, let deadline = parsePostDate(post.editUntil) {
                do { try await Task.sleep(for: .seconds(max(0,deadline.timeIntervalSinceNow))) }
                catch { return }
                editWindowOpen = false
            }
        }
        .confirmationDialog("Block this account?", isPresented: $block) {
            Button("Block @" + post.author.handle, role: .destructive) {
                Task {
                    do { try await model.api.block(post.author.handle); didBlock(post.author) }
                    catch { model.present(error) }
                }
            }
        } message: { Text("Blocking removes existing follow connections between you.") }
        .confirmationDialog("Delete this post?", isPresented: $confirmDelete, titleVisibility: .visible) {
            Button("Delete post", role: .destructive) {
                guard !busy, member.id == post.author.id else { return }
                busy = true
                Task {
                    defer { busy = false }
                    do { try await model.deleteOwnPost(post) }
                    catch { model.present(error) }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { Text("The post will be removed from Giv’er. This cannot be undone.") }
        .task(id: post.id) {
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("--giver-preview-inline-reply"), post.id == "00000000-0000-4000-8000-000000000001" { replying = true }
            #endif
            guard member.id != post.author.id, post.hidden != true, post.removed != true else { return }
            do { try await Task.sleep(for: .milliseconds(800)) } catch { return }
            if let count = try? await model.api.viewedOnce(post.id), !Task.isCancelled { views = count }
        }
    }
    private var actionRow: some View {
        HStack(spacing: 4) {
            Button {
                replying = true; replySent = false
            } label: {
                Label(String(post.replyCount + replyIncrement), systemImage: "bubble")
                    .frame(minWidth:44,minHeight:44).contentShape(Rectangle())
            }.disabled(post.hidden == true || post.removed == true)
                .accessibilityLabel("Reply").accessibilityIdentifier("reply-to-" + post.id)
                .accessibilityValue(String(post.replyCount + replyIncrement))
            Button { update("boost") } label: {
                Label(String(post.boostCount ?? 0), systemImage: "arrow.2.squarepath")
                    .foregroundStyle(post.boosted == true ? GiverColors.accent : GiverColors.muted)
                    .frame(minWidth:44,minHeight:44).contentShape(Rectangle())
            }.disabled(busy).accessibilityLabel("Repost").accessibilityValue(String(post.boostCount ?? 0))
            Menu {
                ForEach(PostReaction.allCases, id: \.rawValue) { choice in
                    Button(post.reactionSnapshot.menuLabel(choice)) { update("reaction", post.reactionSnapshot.toggled(choice)) }
                        .accessibilityIdentifier("reaction-choice-" + choice.rawValue)
                }
                if post.reaction != nil { Button("Remove reaction") { update("reaction") }.accessibilityIdentifier("remove-reaction") }
            } label: {
                Text(post.reactionSnapshot.emoji + " " + String(max(0,post.likeCount)))
                    .foregroundStyle(post.reaction != nil ? GiverColors.accent : GiverColors.muted)
                    .frame(minWidth:44,minHeight:44).contentShape(Rectangle())
            }.accessibilityLabel(post.reactionSnapshot.accessibilityLabel)
                .accessibilityHint("Choose or remove a reaction")
                .accessibilityIdentifier("reaction-menu-" + post.id)
                .disabled(busy)
            Button { update("bookmark") } label: {
                Image(systemName: post.bookmarked == true ? "bookmark.fill" : "bookmark")
                    .foregroundStyle(post.bookmarked == true ? GiverColors.accent : GiverColors.muted)
                    .frame(minWidth:44,minHeight:44).contentShape(Rectangle())
            }.disabled(busy).accessibilityLabel("Bookmark")
                .accessibilityAddTraits(post.bookmarked == true ? .isSelected : [])
        }.buttonStyle(.plain)
    }
    private func update(_ action: String, _ reaction: String? = nil) {
        guard !busy else { return }; busy = true
        Task {
            defer { busy = false }
            do { post = try await model.api.react(post.id, action: action, reaction: reaction); replyIncrement = 0 }
            catch { model.present(error) }
        }
    }
}

func linkified(_ value: String, mentions: Bool = false) -> AttributedString {
    var result = AttributedString(value)
    if let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) {
        for match in detector.matches(in: value, range: NSRange(location: 0, length: (value as NSString).length)) {
            guard let url = match.url, ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
                  let range = Range(match.range, in: value),
                  let start = AttributedString.Index(range.lowerBound, within: result),
                  let end = AttributedString.Index(range.upperBound, within: result) else { continue }
            result[start..<end].link = url
        }
    }
    if mentions {
        for mention in nativeMentionRanges(value) {
            guard let range = Range(mention.range, in: value),
                  let start = AttributedString.Index(range.lowerBound, within: result),
                  let end = AttributedString.Index(range.upperBound, within: result),
                  let url = URL(string: "giver-mention://profile/" + mention.handle) else { continue }
            result[start..<end].link = url
        }
    }
    return result
}

// In-memory, account-scoped unsent draft. No persistence, request on close or
// password/PII acknowledgement reuse. Only Home owns a retained instance.
final class ComposeDraft: ObservableObject {
    @Published var bodyText: String = ""
    @Published var mentionSelection: NSRange = NSRange(location: 0, length: 0)
    @Published var photoItems: [PhotosPickerItem] = []
    @Published var videoItem: PhotosPickerItem? = nil
    @Published var photos: [UIImage] = []
    @Published var photoData: [Data] = []
    @Published var uploadedPhotos: [String] = []
    @Published var videoData: Data? = nil
    @Published var selectedGIF: GiphyItem? = nil
    @Published var rawGIF: NativeComposerGIFDraft? = nil
    @Published var uploaded: String? = nil
    @Published var replyControl: String = "everyone"
    var configured = false
    var preparedPhotoItems: [PhotosPickerItem]?
    var preparedVideoItem: PhotosPickerItem?
    func reset() {
        bodyText = ""
        mentionSelection = NSRange(location: 0, length: 0)
        photoItems = []
        videoItem = nil
        photos = []
        photoData = []
        uploadedPhotos = []
        videoData = nil
        selectedGIF = nil
        rawGIF = nil
        uploaded = nil
        replyControl = "everyone"
        configured = false; preparedPhotoItems = nil; preparedVideoItem = nil
    }
}
struct ComposeScreen: View {
    @ObservedObject var model: AppModel
    var replyToId: String? = nil
    var quoteOfId: String? = nil
    var cabinId: String? = nil
    var cabinName: String? = nil
    var inlineCancel: (() -> Void)? = nil
    let didPublish: () -> Void
    @StateObject private var draftStorage: ComposeDraft
    private let retainsDraft: Bool
    init(model: AppModel, replyToId: String? = nil, quoteOfId: String? = nil,
         cabinId: String? = nil, cabinName: String? = nil, inlineCancel: (() -> Void)? = nil,
         retainedDraft: ComposeDraft? = nil, didPublish: @escaping () -> Void) {
        self.model = model; self.replyToId = replyToId; self.quoteOfId = quoteOfId
        self.cabinId = cabinId; self.cabinName = cabinName; self.inlineCancel = inlineCancel
        self.didPublish = didPublish; self.retainsDraft = retainedDraft != nil
        _draftStorage = StateObject(wrappedValue: retainedDraft ?? ComposeDraft())
    }
    @Environment(\.dismiss) private var dismiss
    // Only Home uses the retained object. Replies, quote/cabin composers and
    // other short-lived editors keep their original local SwiftUI State and
    // direct bindings, including the shipped Jukebox's inline reply editor.
    @State private var localBodyText: String = ""
    private var bodyText: String {
        get { retainsDraft ? draftStorage.bodyText : localBodyText }
        nonmutating set { if retainsDraft { draftStorage.bodyText = newValue } else { localBodyText = newValue } }
    }
    private var bodyTextBinding: Binding<String> { retainsDraft ? $draftStorage.bodyText : $localBodyText }
    @State private var localMentionSelection: NSRange = NSRange(location: 0, length: 0)
    private var mentionSelection: NSRange {
        get { retainsDraft ? draftStorage.mentionSelection : localMentionSelection }
        nonmutating set { if retainsDraft { draftStorage.mentionSelection = newValue } else { localMentionSelection = newValue } }
    }
    private var mentionSelectionBinding: Binding<NSRange> { retainsDraft ? $draftStorage.mentionSelection : $localMentionSelection }
    @State private var mentionPeople: [MentionSuggestion] = []
    @State private var mentionResultQuery = ""
    @State private var dismissedMention = ""
    private var privateShareBlocked: Bool { PublicShareProtection.inspect(bodyText).blocked }
    private var mentionDraft: MentionDraft? { waiting ? nil : MentionDraft.current(in: bodyText, selection: mentionSelection) }
    private var mentionKey: String { bodyText + ":" + String(mentionSelection.location) }
    private var mentionQuery: String { mentionKey == dismissedMention ? "" : (mentionDraft?.query ?? "") }
    @State private var waiting = false
    @State private var errorText: String?
    @State private var flaggedDraft: String?
    @State private var flaggedAccount: String?
    @State private var piiFlags: [String] = []
    private var confirmationAvailable: Bool { flaggedDraft == bodyText && flaggedAccount == model.member?.id && !piiFlags.isEmpty && !privateShareBlocked }
    @State private var localPhotoItems: [PhotosPickerItem] = []
    private var photoItems: [PhotosPickerItem] {
        get { retainsDraft ? draftStorage.photoItems : localPhotoItems }
        nonmutating set { if retainsDraft { draftStorage.photoItems = newValue } else { localPhotoItems = newValue } }
    }
    private var photoItemsBinding: Binding<[PhotosPickerItem]> { retainsDraft ? $draftStorage.photoItems : $localPhotoItems }
    @State private var localVideoItem: PhotosPickerItem? = nil
    private var videoItem: PhotosPickerItem? {
        get { retainsDraft ? draftStorage.videoItem : localVideoItem }
        nonmutating set { if retainsDraft { draftStorage.videoItem = newValue } else { localVideoItem = newValue } }
    }
    private var videoItemBinding: Binding<PhotosPickerItem?> { retainsDraft ? $draftStorage.videoItem : $localVideoItem }
    @State private var localPhotos: [UIImage] = []
    private var photos: [UIImage] {
        get { retainsDraft ? draftStorage.photos : localPhotos }
        nonmutating set { if retainsDraft { draftStorage.photos = newValue } else { localPhotos = newValue } }
    }
    @State private var localPhotoData: [Data] = []
    private var photoData: [Data] {
        get { retainsDraft ? draftStorage.photoData : localPhotoData }
        nonmutating set { if retainsDraft { draftStorage.photoData = newValue } else { localPhotoData = newValue } }
    }
    @State private var localUploadedPhotos: [String] = []
    private var uploadedPhotos: [String] {
        get { retainsDraft ? draftStorage.uploadedPhotos : localUploadedPhotos }
        nonmutating set { if retainsDraft { draftStorage.uploadedPhotos = newValue } else { localUploadedPhotos = newValue } }
    }
    @State private var localVideoData: Data? = nil
    private var videoData: Data? {
        get { retainsDraft ? draftStorage.videoData : localVideoData }
        nonmutating set { if retainsDraft { draftStorage.videoData = newValue } else { localVideoData = newValue } }
    }
    @State private var preparingMedia = false
    @State private var localSelectedGIF: GiphyItem? = nil
    private var selectedGIF: GiphyItem? {
        get { retainsDraft ? draftStorage.selectedGIF : localSelectedGIF }
        nonmutating set { if retainsDraft { draftStorage.selectedGIF = newValue } else { localSelectedGIF = newValue } }
    }
    @State private var localRawGIF: NativeComposerGIFDraft? = nil
    private var rawGIF: NativeComposerGIFDraft? {
        get { retainsDraft ? draftStorage.rawGIF : localRawGIF }
        nonmutating set { if retainsDraft { draftStorage.rawGIF = newValue } else { localRawGIF = newValue } }
    }
    @State private var gifPicker = false
    @State private var showPhotoPicker = false
    @State private var showVideoPicker = false
    private let gifPreviewClient = NativeGiphyClient.shared
    @State private var localUploaded: String? = nil
    private var uploaded: String? {
        get { retainsDraft ? draftStorage.uploaded : localUploaded }
        nonmutating set { if retainsDraft { draftStorage.uploaded = newValue } else { localUploaded = newValue } }
    }
    @State private var localReplyControl: String = "everyone"
    private var replyControl: String {
        get { retainsDraft ? draftStorage.replyControl : localReplyControl }
        nonmutating set { if retainsDraft { draftStorage.replyControl = newValue } else { localReplyControl = newValue } }
    }
    private var replyControlBinding: Binding<String> { retainsDraft ? $draftStorage.replyControl : $localReplyControl }

    var body: some View {
        Group {
            if inlineCancel != nil { fields }
            else {
                NavigationStack {
                    ScrollView { fields }.background(GiverColors.bg)
                        .navigationTitle(replyToId != nil ? "Reply" : quoteOfId != nil ? "Quote post" : cabinName.map { "Post in " + $0 } ?? "New post").navigationBarTitleDisplayMode(.inline)
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(waiting || (retainsDraft && preparingMedia)) } }
                }.interactiveDismissDisabled(waiting || (retainsDraft && preparingMedia))
            }
        }
        .task {
            if retainsDraft {
                guard !draftStorage.configured else { return }
                draftStorage.configured = true
            }
            replyControl = model.member?.replyPolicy ?? "everyone"
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("--giver-preview-pii-confirmation"), bodyText.isEmpty {
                bodyText = "Fixture fundraiser at 123 Example Street"
                mentionSelection = NSRange(location:bodyText.utf16.count,length:0)
            }
            if ProcessInfo.processInfo.arguments.contains("--giver-preview-share-conversion"), bodyText.isEmpty {
                bodyText = "Shared clip: https://www.facebook.com/share/r/ComposerFixture123/?mibextid=do-not-forward"
                mentionSelection = NSRange(location:bodyText.utf16.count,length:0)
            }
            if replyToId != nil, ProcessInfo.processInfo.arguments.contains("--giver-preview-inline-reply"),
               ProcessInfo.processInfo.arguments.contains("--giver-preview-mentions"), bodyText.isEmpty {
                bodyText = "Hello @may"
                mentionSelection = NSRange(location: (bodyText as NSString).length, length: 0)
            }
            #endif
        }
        .sheet(isPresented: $gifPicker) {
            NativeGIFPicker(api: model.api) { gif in
                photoItems = []; videoItem = nil; photos = []; photoData = []; uploadedPhotos = []; videoData = nil; uploaded = nil; preparingMedia = false; rawGIF = nil
                selectedGIF = gif
            }
        }
        .photosPicker(isPresented: $showPhotoPicker, selection: photoItemsBinding, maxSelectionCount: 4, selectionBehavior: .ordered, matching: .images, preferredItemEncoding: .current)
        .photosPicker(isPresented: $showVideoPicker, selection: videoItemBinding, matching: .videos)
        .onChange(of:bodyText) { _,_ in clearPiiConfirmation() }
        .onChange(of:replyControl) { _,_ in clearPiiConfirmation() }
        .onChange(of:photoItems) { _,_ in clearPiiConfirmation() }
        .onChange(of:videoItem) { _,_ in clearPiiConfirmation() }
        .onChange(of:selectedGIF?.id) { _,_ in clearPiiConfirmation() }
        .onChange(of:model.member?.id) { _,_ in clearPiiConfirmation() }
        .onChange(of:model.member?.agePolicy?.access) { _,_ in clearPiiConfirmation() }
        .task(id: photoItems) { await preparePhotos() }
        .task(id: videoItem) { await prepareVideo() }
        .task(id: mentionQuery) {
            let query = mentionQuery
            mentionPeople = []; mentionResultQuery = ""
            guard !query.isEmpty else { return }
            let viewerID = model.member?.id
            do {
                try await Task.sleep(for: .milliseconds(180))
                let people = try await model.api.mentionSuggestions(query)
                guard !Task.isCancelled, query == mentionQuery, viewerID != nil, model.member?.id == viewerID else { return }
                mentionPeople = people; mentionResultQuery = query
            } catch { /* Manual @handles remain available. */ }
        }
    }
    private var fields: some View {
        VStack(alignment: .leading, spacing: 12) {
                    if let inlineCancel {
                        HStack {
                            Text("Write a reply").font(.subheadline.bold())
                            Spacer()
                            Button("Cancel", action: inlineCancel).disabled(waiting).foregroundStyle(GiverColors.muted)
                        }
                    }
                    MentionTextEditor(text: bodyTextBinding, selection: mentionSelectionBinding,
                                      label: replyToId == nil ? "Post text" : "Reply text", enabled: !waiting)
                        .frame(height: inlineCancel == nil ? 125 : 94)
                        .padding(8).overlay(RoundedRectangle(cornerRadius: 12).stroke(GiverColors.line))
                    if !mentionQuery.isEmpty, mentionResultQuery == mentionQuery, !mentionPeople.isEmpty {
                        VStack(alignment: .leading, spacing: 0) {
                            Text("Tag a member").font(.caption).foregroundStyle(GiverColors.muted).padding(.bottom, 4)
                            ForEach(mentionPeople) { person in
                                Button {
                                    guard let draft = mentionDraft, draft.query == mentionResultQuery,
                                          let completed = draft.completing(bodyText, with: person.handle) else { return }
                                    mentionPeople = []; mentionResultQuery = ""
                                    dismissedMention = completed.body + ":" + String(completed.caret.location)
                                    bodyText = completed.body; mentionSelection = completed.caret
                                } label: {
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(person.displayName).font(.subheadline.bold())
                                        Text("@" + person.handle).font(.caption).foregroundStyle(GiverColors.muted)
                                    }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                                }.buttonStyle(.plain).accessibilityLabel("Tag @" + person.handle)
                                Divider()
                            }
                        }.padding(8).background(GiverColors.panel, in: RoundedRectangle(cornerRadius: 12))
                    }
                    SafeShareConversionPanel(model:model,draft:bodyTextBinding,enabled:!waiting) { caret in
                        mentionSelection = caret
                        mentionPeople = []; mentionResultQuery = ""; dismissedMention = ""; errorText = nil
                    }
                    HStack {
                        Text("\(bodyText.utf16.count) / \(PostBodyLength.limit)").font(.caption).foregroundStyle(PostBodyLength.problem(bodyText) == nil ? GiverColors.muted : Color.red)
                        Spacer()
                        Menu {
                            ForEach(ComposerEmoji.quickChoices, id: \.symbol) { item in
                                Button {
                                    guard let result = ComposerEmoji.inserting(item.symbol, into: bodyText, selection: mentionSelection) else { return }
                                    bodyText = result.body
                                    mentionSelection = result.caret
                                    mentionPeople = []; mentionResultQuery = ""
                                } label: { Text(item.symbol + " " + item.name) }
                            }
                        } label: {
                            Label("Emoji", systemImage: "face.smiling")
                                .font(.subheadline)
                        }
                        .accessibilityLabel("Add emoji")
                        .disabled(waiting)
                    }
                    if let problem = PostBodyLength.problem(bodyText) {
                        Text(problem).font(.caption).foregroundStyle(Color.red).accessibilityIdentifier("post-length-warning")
                    }
                    if !photos.isEmpty {
                        LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())]) {
                            ForEach(photos.indices, id: \.self) { index in
                                VStack {
                                    Image(uiImage: photos[index]).resizable().scaledToFill().frame(height: 120).clipped()
                                    Button("Remove photo \(index+1)") {
                                        if photoItems.indices.contains(index) { photoItems.remove(at:index) }
                                    }.font(.caption)
                                }.clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                        }
                        Text("\(photos.count)/4 photos").font(.caption).foregroundStyle(GiverColors.muted)
                    }
                    if let videoData { Label("Video selected (\(videoData.count / 1024 / 1024) MB)", systemImage: "video") }
                    if let selectedGIF {
                        NativeGiphyStill(url: selectedGIF.still ?? selectedGIF.thumbnail, client: gifPreviewClient, label: selectedGIF.accessibleDescription).frame(maxHeight: 200)
                        NativeGiphyAttribution(gif: selectedGIF)
                        NativeGiphyCredit()
                    }
                    if rawGIF != nil {
                        Text("GIF attachment").font(.subheadline.bold())
                        Text("Your GIF is not added to the public GIF library. Attaching it to a post requests safety review before other members can see it.").font(.caption).foregroundStyle(GiverColors.muted)
                        // A plain switch's label can be a non-activating hit
                        // area inside an inline reply. Make the full consent
                        // row a single deliberate, accessible checkbox action.
                        Button {
                            guard var current = rawGIF else { return }
                            current.rights.toggle()
                            rawGIF = current
                            clearPiiConfirmation()
                        } label: {
                            HStack(alignment:.center,spacing:10) {
                                Image(systemName: rawGIF?.rights == true ? "checkmark.square.fill" : "square")
                                    .font(.title3)
                                    .foregroundStyle(rawGIF?.rights == true ? GiverColors.accent : GiverColors.muted)
                                Text("I made this GIF or have permission to share it.")
                                    .font(.subheadline).foregroundStyle(.primary)
                                Spacer(minLength:0)
                            }
                            .frame(maxWidth:.infinity,minHeight:44,alignment:.leading)
                            .contentShape(Rectangle())
                        }.buttonStyle(.plain)
                        .accessibilityLabel("I made this GIF or have permission to share it.")
                        .accessibilityValue(rawGIF?.rights == true ? "Granted" : "Not granted")
                        .accessibilityAddTraits(rawGIF?.rights == true ? .isSelected : [])
                        .accessibilityIdentifier("composer-gif-rights")
                    }
                    if !photoItems.isEmpty || !photoData.isEmpty || videoData != nil || selectedGIF != nil || rawGIF != nil {
                        Button("Remove attachment") {
                            photoItems = []; videoItem = nil; photos = []; photoData = []; uploadedPhotos = []; videoData = nil; uploaded = nil; preparingMedia = false; selectedGIF = nil; rawGIF = nil
                        }
                    }
                    #if DEBUG
                    if ProcessInfo.processInfo.arguments.contains("--giver-preview"),
                       ProcessInfo.processInfo.arguments.contains("--giver-preview-ordinary-gif") {
                        Button("Use synthetic original GIF") {
                            guard !preparingMedia, rawGIF == nil, photoItems.isEmpty, videoItem == nil, selectedGIF == nil else { return }
                            rawGIF = NativeComposerGIFDraft(data:NativeOriginalGIFFixture.data)
                            clearPiiConfirmation()
                        }.accessibilityIdentifier("fixture-select-original-gif")
                    }
                    #endif
                    attachmentControls
                    if preparingMedia { ProgressView("Preparing attachment…") }
                    Picker("Replies", selection: replyControlBinding) {
                        Text("Everyone").tag("everyone")
                        Text("People I follow").tag("following")
                        Text("Mentioned only").tag("mentioned")
                    }.pickerStyle(.menu)
                    if let problem = PostBodyLength.problem(bodyText) { Text(problem).foregroundStyle(.red) }
                    else if let errorText { Text(errorText).foregroundStyle(.red) }
                    if confirmationAvailable {
                        Text("This may include personal information (" + piiFlags.map { $0 == "phone" ? "possible phone number" : $0 == "sin" ? "possible SIN-like number" : "possible street address" }.joined(separator:", ") + "). Publishing it can put someone at risk. Edit the post or confirm only if safe to share.").font(.caption).foregroundStyle(GiverColors.warning)
                        Button("Confirm and publish",role:.destructive) { submit(confirmPii:true) }.buttonStyle(.bordered).accessibilityIdentifier("confirm-pii-publish").disabled(waiting || preparingMedia || privateShareBlocked || rawGIF?.rights == false)
                    }
                    // Keep the visible trailing pill itself as the accessible
                    // button; blank layout space is not a publish hit target.
                    HStack {
                        Spacer(minLength: 0)
                        Button { submit() } label: { GiverPill(title: waiting ? "Posting…" : "Full Send", selected: true) }
                            .accessibilityIdentifier("publish-public-draft")
                            .disabled(waiting || preparingMedia || privateShareBlocked || rawGIF?.rights == false || (!photoItems.isEmpty && rawGIF == nil && photoData.count != photoItems.count) || (bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && photoData.isEmpty && videoData == nil && selectedGIF == nil && rawGIF == nil && quoteOfId == nil))
                    }
        }.padding(inlineCancel == nil ? 18 : 10).disabled(waiting)
            .background(GiverColors.bg, in: RoundedRectangle(cornerRadius: 12))
    }
    private var attachmentControls: some View {
        HStack(alignment: .center, spacing: 16) {
            Menu {
                Button {
                    showPhotoPicker = true
                } label: {
                    Label("Photos", systemImage: "photo.on.rectangle")
                }
                .accessibilityIdentifier("composer-add-photos")
                .disabled(videoItem != nil)
                Button {
                    showVideoPicker = true
                } label: {
                    Label("Video", systemImage: "video")
                }
                .accessibilityIdentifier("composer-add-video")
                .disabled(!photoItems.isEmpty)
            } label: {
                Label("Add photo/video", systemImage: "photo.on.rectangle")
                    .frame(minHeight: 44)
            }
            .accessibilityIdentifier("composer-add-media")
            .disabled(preparingMedia || selectedGIF != nil || rawGIF != nil)
            Button { gifPicker = true } label: {
                Label("Add GIF", systemImage: "photo.stack").frame(minHeight: 44)
            }
            .accessibilityIdentifier("composer-add-gif")
            .disabled(preparingMedia || !photoItems.isEmpty || videoItem != nil || rawGIF != nil)
        }.font(.subheadline)
    }
    private func preparePhotos() async {
        let items = photoItems
        if retainsDraft && draftStorage.preparedPhotoItems == items &&
           ((photoData.count == items.count && photos.count == items.count) || (items.count == 1 && rawGIF != nil)) { return }
        if retainsDraft { draftStorage.preparedPhotoItems = nil }
        photos = []; photoData = []; uploadedPhotos = []; rawGIF = nil
        guard !items.isEmpty else { preparingMedia = false; return }
        errorText = nil; preparingMedia = true
        defer { if !Task.isCancelled { preparingMedia = false } }
        var prepared: [UIImage] = []
        var bytes: [Data] = []
        for item in items.prefix(4) {
            // The provider may supply a rendered still if asked for generic Data.
            // For a declared GIF require its original file representation.
            let declaredGIF = item.supportedContentTypes.contains { $0.conforms(to: .gif) }
            let data: Data
            if declaredGIF {
                guard items.count == 1, videoItem == nil, selectedGIF == nil else { errorText = "Choose one GIF with no other attachments."; return }
                do {
                    guard let original = try await item.loadTransferable(type: SelectedGIF.self), !Task.isCancelled, items == photoItems else {
                        if !Task.isCancelled { errorText = "Could not open the original GIF. Try Giv’er in Safari to upload it." }
                        return
                    }
                    data = original.data
                } catch {
                    if !Task.isCancelled, items == photoItems { errorText = error.localizedDescription }
                    return
                }
            } else {
                guard let original = try? await item.loadTransferable(type: Data.self), !Task.isCancelled, items == photoItems else {
                    if !Task.isCancelled { errorText = "Could not open a selected photo. Please select the photos again." }
                    return
                }
                data = original
            }
            if NativeComposerGIFDraft.hasGIFHeader(data) {
                guard items.count == 1, videoItem == nil, selectedGIF == nil else { errorText = "Choose one GIF with no other attachments."; return }
                guard data.count <= NativeComposerGIFDraft.maxBytes else { errorText = "GIFs must be 4 MiB or smaller."; return }
                rawGIF = NativeComposerGIFDraft(data: data)
                if retainsDraft { draftStorage.preparedPhotoItems = items }
                return
            }
            guard !declaredGIF, let image = UIImage(data: data), image.size.width > 0, image.size.height > 0 else {
                if !Task.isCancelled { errorText = "Could not open a selected photo. Please select the photos again." }
                return
            }
            let scale = min(1, 1600 / max(image.size.width, image.size.height))
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
            let resized = UIGraphicsImageRenderer(size: size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: size)) }
            guard let jpg = resized.jpegData(compressionQuality: 0.8), jpg.count <= 4 * 1024 * 1024 else {
                errorText = "Photo is too large."; return
            }
            prepared.append(resized); bytes.append(jpg)
        }
        guard !Task.isCancelled, items == photoItems else { return }
        photos = prepared; photoData = bytes
        if retainsDraft { draftStorage.preparedPhotoItems = items }
    }
    private func prepareVideo() async {
        guard let videoItem else {
            if retainsDraft { draftStorage.preparedVideoItem = nil }
            return
        }
        if retainsDraft && draftStorage.preparedVideoItem == videoItem && videoData != nil { return }
        if retainsDraft { draftStorage.preparedVideoItem = nil }
        errorText = nil; uploaded = nil; videoData = nil; preparingMedia = true
        defer { if !Task.isCancelled { preparingMedia = false } }
        do {
            guard let selected = try await videoItem.loadTransferable(type: SelectedVideo.self), !Task.isCancelled else { return }
            videoData = selected.data
            if retainsDraft { draftStorage.preparedVideoItem = videoItem }
        } catch { if !Task.isCancelled { errorText = error.localizedDescription } }
    }
    private func clearPiiConfirmation() {
        if !piiFlags.isEmpty { errorText = nil }
        piiFlags = []; flaggedDraft = nil; flaggedAccount = nil
    }
    private func submit(confirmPii: Bool = false) {
        guard !waiting, !preparingMedia, let account = model.member?.id, model.member?.agePolicy?.restricted != true else { return }
        guard !confirmPii || confirmationAvailable else { return }
        guard rawGIF?.rights != false else { errorText = "Confirm that you have permission to share this GIF."; return }
        let draft = bodyText
        guard !privateShareBlocked else { errorText = PublicShareProtection.warning; return }
        guard PostBodyLength.problem(bodyText) == nil else { return }
        errorText = nil
        // Commit the current reply draft, end editing before disabling the
        // inline UIKit editor, and avoid removing a live first responder.
        if inlineCancel != nil {
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
        }
        waiting = true
        Task {
            var completed = false
            defer { if !completed { waiting = false } }
            do {
                if rawGIF == nil && !photoItems.isEmpty && photoData.count != photoItems.count { errorText = "Please select the photos again."; return }
                if videoItem != nil && videoData == nil { errorText = "Please select the video again."; return }
                if var animation = rawGIF {
                    guard animation.rights, photoData.isEmpty, uploadedPhotos.isEmpty, videoItem == nil, videoData == nil, selectedGIF == nil else { errorText = "Choose one GIF with no other attachments."; return }
                    if animation.uploadedID == nil {
                        animation.uploadedID = try await model.api.uploadPrivateGIF(animation.data, rights: animation.rights)
                        guard model.member?.id == account, bodyText == draft else { return }
                        rawGIF = animation
                    }
                }
                while uploadedPhotos.count < photoData.count {
                    uploadedPhotos.append(try await model.api.uploadPhoto(photoData[uploadedPhotos.count]))
                }
                if let videoData, uploaded == nil { uploaded = try await model.api.uploadVideo(videoData) }
                try await model.api.publish(bodyText, replyControl: replyControl, mediaId: uploadedPhotos.count == 1 ? uploadedPhotos[0] : uploaded, replyToId: replyToId, quoteOfId: quoteOfId, giphyId: selectedGIF?.id, photoIds: uploadedPhotos.count > 1 ? uploadedPhotos : nil, cabinId: cabinId,confirmPii:confirmPii,communityGifId:rawGIF?.uploadedID)
                guard model.member?.id == account, bodyText == draft else { return }
                clearPiiConfirmation()
                // Complete state updates before the parent closes the inline
                // reply; do not write to its state afterward in defer.
                waiting = false
                completed = true
                didPublish()
                if inlineCancel == nil { dismiss() }
            } catch {
                if (error as? APIError)?.status == 401 {
                    waiting = false; completed = true
                    if let inlineCancel { inlineCancel() } else { dismiss() }
                    model.present(error)
                } else {
                    guard model.member?.id == account, bodyText == draft else { return }
                    if let apiError = error as? APIError, apiError.requiresPiiConfirmation, !privateShareBlocked {
                        piiFlags = apiError.piiFlags; flaggedDraft = draft; flaggedAccount = account
                    } else { clearPiiConfirmation() }
                    errorText = error.localizedDescription
                }
            }
        }
    }
}

struct SuggestNoteScreen: View {
    @ObservedObject var model: AppModel
    let postId: String
    @Environment(\.dismiss) private var dismiss
    @State private var note = ""
    @State private var source = ""
    @State private var errorText: String?
    @State private var waiting = false
    @State private var sent = false
    var body: some View {
        NavigationStack {
            Form {
                Text("Add useful factual context with a public source. Don’t include private information or personal attacks.")
                TextField("Your note", text: $note, axis: .vertical).lineLimit(3...8)
                SafeShareConversionPanel(model:model,draft:$note,enabled:!waiting)
                TextField("https://", text: $source).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                SafeShareConversionPanel(model:model,draft:$source,enabled:!waiting)
                if let errorText { Text(errorText).foregroundStyle(.red) }
                Button(waiting ? "Sending…" : "Send for review") {
                    guard !PublicShareProtection.inspect(note).blocked, !PublicShareProtection.inspect(source).blocked else { errorText = PublicShareProtection.warning; return }
                    waiting = true
                    Task {
                        defer { waiting = false }
                        do { try await model.api.suggestNote(postId, body: note, source: source); sent = true }
                        catch { errorText = error.localizedDescription }
                    }
                }.disabled(waiting || note.count < 20 || note.count > 500 || source.count > 1000 || !source.hasPrefix("https://") || PublicShareProtection.inspect(note).blocked || PublicShareProtection.inspect(source).blocked)
            }.navigationTitle("Context Note").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(waiting) } }
            .alert("Sent for moderator review", isPresented: $sent) { Button("Done") { dismiss() } }
        }
    }
}
struct ThreadScreen: View {
    @Environment(\.dismiss) private var dismiss
    @ObservedObject var model: AppModel
    let member: Member
    let id: String
    // A read-only preview of the card the viewer just tapped. Fetch the current
    // thread and its permissions before showing actions and replies.
    var initialPost: Post? = nil
    @State private var data: ThreadResponse?
    @State private var failed = false
    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                if model.deletedPostIDs.contains(id) { Text("This post was deleted.").padding() }
                else if let data {
                    if data.post.replyToId != nil {
                        if let parent = data.parent, !model.deletedPostIDs.contains(parent.id) {
                            Text("Original post").font(.caption).foregroundStyle(GiverColors.muted)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                            PostTile(model: model, member: member, post: parent, didBlock: { _ in Task { await load() } }, didReply: { Task { await load() } })
                            Text("Reply").font(.caption).foregroundStyle(GiverColors.muted)
                                .frame(maxWidth: .infinity, alignment: .leading).padding(12)
                        } else {
                            Text("Original post unavailable").font(.caption).foregroundStyle(GiverColors.muted).padding(12)
                        }
                    }
                    PostTile(model: model, member: member, post: data.post, didBlock: { _ in Task { await load() } }, didReply: { Task { await load() } })
                    ForEach(data.replies.filter { !model.deletedPostIDs.contains($0.id) }) { post in
                        Divider()
                        PostTile(model: model, member: member, post: post, didBlock: { _ in Task { await load() } }, didReply: { Task { await load() } })
                    }
                } else if failed { Text("This conversation is unavailable.").padding() }
                else {
                    if let post = initialPost, post.hidden != true, post.removed != true {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 4) {
                                Text(post.author.displayName + " @" + post.author.handle).font(.headline)
                                FounderBadge(earned: post.author.founderBadge)
                            }
                            Text(post.body).frame(maxWidth: .infinity, alignment: .leading)
                        }.padding(16).background(GiverColors.panel)
                    }
                    ProgressView("Opening conversation…").padding()
                }
            }
        }.background(GiverColors.bg).navigationTitle("Conversation").navigationBarTitleDisplayMode(.inline)
            .task { await load() }.refreshable { await load() }
            .onChange(of: model.deletedPostIDs) { _, ids in
                if ids.contains(id) { dismiss() }
                else { Task { await load() } }
            }
    }
    private func load() async {
        do { data = try await model.api.thread(id); failed = false }
        catch { data = nil; failed = true; model.present(error) }
    }
}

struct CabinsScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var cabins: [Cabin]?
    @State private var error: String?
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                NavigationLink { AnyView(JukeboxScreen(model:model,member:member)) } label: {
                    GiverPill(title:"🎵 The Jukebox",selected:false)
                }.buttonStyle(.plain)
                Text("Find your people. Join the Cabins that interest you and visit their dedicated feeds. Your memberships are private.")
                    .font(.footnote).foregroundStyle(GiverColors.muted)
                if let error { Text(error).foregroundStyle(GiverColors.warning); Button("Retry") { Task { await load() } } }
                else if let cabins {
                    let joined = cabins.filter { $0.joined }
                    let other = cabins.filter { !$0.joined }
                    if !joined.isEmpty { Text("Your Cabins").font(.headline); ForEach(joined) { card($0) } }
                    if !other.isEmpty { Text("Explore Cabins").font(.headline); ForEach(other) { card($0) } }
                    if cabins.isEmpty { Text("No Cabins yet.").foregroundStyle(GiverColors.muted) }
                } else { ProgressView("Loading Cabins…") }
            }.padding(16)
        }.background(GiverColors.bg).navigationTitle("🛖 Cabins").navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
            .task(id: member.id) { await load() }
            .refreshable { await load() }
    }
    private func card(_ cabin: Cabin) -> some View {
        NavigationLink { CabinScreen(model: model, member: member, id: cabin.id) } label: {
            HStack(alignment: .top, spacing: 8) {
                Text(cabin.icon).font(.title)
                VStack(alignment: .leading, spacing: 4) {
                    Text(cabin.name).font(.headline).foregroundStyle(GiverColors.ink)
                    Text(cabin.description).font(.caption).foregroundStyle(GiverColors.muted)
                }
                Spacer(minLength: 4)
                Text(cabin.joined ? "Joined" : "Explore").font(.caption.bold()).foregroundStyle(GiverColors.accent)
            }.padding(12).frame(maxWidth: .infinity, alignment: .leading)
                .background(GiverColors.panel, in: RoundedRectangle(cornerRadius: 12))
        }.buttonStyle(.plain)
    }
    private func load() async {
        error = nil
        do {
            let result = try await model.api.cabins()
            guard !Task.isCancelled, model.member?.id == member.id else { return }
            cabins = result
        } catch {
            guard !Task.isCancelled, model.member?.id == member.id else { return }
            cabins = nil
            if (error as? APIError)?.status == 401 { model.present(error) }
            else { self.error = "Cabins are unavailable right now. Try again shortly." }
        }
    }
}
struct CabinScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    let id: String
    @State private var cabin: Cabin?
    @State private var posts: [Post] = []
    @State private var busy = false
    @State private var loading = true
    @State private var compose = false
    @State private var issue: String?
    @State private var requestID = UUID()
    @State private var hiddenAuthors = Set<String>()
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                if let issue { Text(issue).foregroundStyle(GiverColors.warning).padding(12); Button("Retry") { Task { await load() } }.padding(.horizontal,16) }
                if let cabin {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(cabin.icon + " " + cabin.name).font(.title2.bold())
                        Text(cabin.description)
                        if cabin.id == "music" {
                            NavigationLink { AnyView(JukeboxScreen(model:model,member:member)) } label: { GiverPill(title:"🎵 The Jukebox",selected:false) }
                                .buttonStyle(.plain)
                        }
                        Text("Cabin posts stay out of Home feeds and trending topics. Privacy settings still apply to profiles, search, direct links and deliberate quotes. Membership is private. The Charter applies here.").font(.caption).foregroundStyle(GiverColors.muted)
                        HStack {
                            Button { Task { await membership() } } label: { GiverPill(title: cabin.joined ? "Leave Cabin" : "Join Cabin", selected: !cabin.joined) }
                                .disabled(busy)
                            if cabin.joined {
                                Button { compose = true } label: { GiverPill(title: "Full Send", selected: true) }.disabled(busy)
                            }
                        }.buttonStyle(.plain)
                        if !cabin.joined { Text("Join to start a post. You can browse first.").font(.caption).foregroundStyle(GiverColors.muted) }
                    }.padding(16)
                    Divider()
                    if posts.isEmpty && !loading { Text("This Cabin is quiet. Start a conversation!").padding(16).foregroundStyle(GiverColors.muted) }
                    ForEach(posts.filter { !model.deletedPostIDs.contains($0.id) && !hiddenAuthors.contains($0.author.id) }) { post in
                        PostTile(model: model, member: member, post: post, didBlock: { author in
                            hiddenAuthors.insert(author.id); posts.removeAll { $0.author.id == author.id }
                        })
                        Divider()
                    }
                }
                if loading { ProgressView("Loading Cabin…").padding(16) }
            }
        }.background(GiverColors.bg).navigationTitle(cabin?.name ?? "Cabin").navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible, for: .navigationBar)
            .task(id: id) { await load() }
            .refreshable { await load() }
            .onChange(of: model.muteRevision) { _, _ in posts = []; Task { await load() } }
            .onChange(of: model.deletedPostIDs) { _, ids in posts.removeAll { ids.contains($0.id) } }
            .sheet(isPresented: $compose) {
                ComposeScreen(model: model, cabinId: id, cabinName: cabin?.name) { Task { await load() } }
            }
    }
    private func load() async {
        let request = UUID(); requestID = request
        loading = true; issue = nil
        defer { if requestID == request { loading = false } }
        do {
            let result = try await model.api.cabinFeed(id)
            guard !Task.isCancelled, requestID == request, model.member?.id == member.id else { return }
            cabin = result.cabin; posts = result.posts
        } catch {
            guard !Task.isCancelled, requestID == request, model.member?.id == member.id else { return }
            posts = []; cabin = nil
            if (error as? APIError)?.status == 401 { model.present(error) }
            else { issue = "Cannot open this Cabin right now." }
        }
    }
    private func membership() async {
        guard let cabin, !busy else { return }
        busy = true; defer { busy = false }; issue = nil
        do {
            let result = try await model.api.setCabinMembership(id, joined: !cabin.joined)
            guard model.member?.id == member.id, !Task.isCancelled else { return }
            self.cabin = result
            await load()
        } catch {
            guard model.member?.id == member.id, !Task.isCancelled else { return }
            if (error as? APIError)?.status == 401 { model.present(error) }
            else { issue = error.localizedDescription }
        }
    }
}
struct JukeboxScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @Environment(\.scenePhase) private var phase
    @State private var data: JukeboxResponse?
    @State private var issue: String?
    @State private var busy = false
    @State private var requestID = UUID()
    @State private var hiddenAuthors = Set<String>()
    @State private var title = ""
    @State private var artist = ""
    @State private var link = ""
    @State private var comment = ""
    @State private var status: String?
    @State private var activeAppleKey:String?
    @State private var discussionID:String?
    @State private var restoreTrackID:String?
    @State private var revealReplyID:String?
    @State private var playerToken=UUID()
    @State private var viewportSize:CGSize = .zero
    @State private var presenceTab=UUID().uuidString.lowercased()
    @State private var presenceSequence=0
    @State private var activeCount:Int?
    @State private var roomVisible=false
    private var tracks: [JukeboxTrack] {
        (data?.tracks ?? []).filter { !model.deletedPostIDs.contains($0.post.id) && !hiddenAuthors.contains($0.post.author.id) && !model.blockedProfileIDs.contains($0.post.author.id) }
    }
    private var serverTime: Date { parsePostDate(data?.serverTime) ?? Date() }
    private var activeTrack:JukeboxTrack? { tracks.first{$0.appleKey == activeAppleKey && $0.appleEmbed != nil} }
    private var canPinPlayer:Bool { viewportSize.width >= 245 && viewportSize.height >= 285 }
    var body: some View {
        GeometryReader { viewport in
            VStack(spacing:0) {
                if let track=activeTrack,let embed=track.appleEmbed,canPinPlayer,model.activeAppleMusicCard == playerToken {
                    AppleMusicPinnedView(embed:embed,title:track.title,height:max(150,min(200,viewport.size.height-135)),close:closeApple)
                        .id(track.appleKey)
                    Divider()
                }
                ScrollViewReader { proxy in
                    roomScroll
                        .onChange(of:activeAppleKey) { old,new in
                            Task { @MainActor in
                                await Task.yield()
                                if new != nil { proxy.scrollTo("jukebox-active-discussion",anchor:.top) }
                                else if old != nil, let restoreTrackID { proxy.scrollTo("jukebox-track-" + restoreTrackID,anchor:.top); self.restoreTrackID=nil }
                            }
                        }
                        .onChange(of:revealReplyID) { _,id in
                            guard let id else{return}
                            Task { @MainActor in
                                await Task.yield()
                                proxy.scrollTo("jukebox-reply-" + id,anchor:.top)
                                if revealReplyID == id {revealReplyID=nil}
                            }
                        }
                }
            }
            .onAppear { viewportSize=viewport.size }
            .onChange(of:viewport.size) { _,size in
                viewportSize=size
                if activeAppleKey != nil && !canPinPlayer { closeApple();status="The screen is too small to keep the player visible. Close the keyboard or rotate and load it again." }
            }
        }.background(GiverColors.bg).navigationTitle("🎵 The Jukebox").navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible,for:.navigationBar)
            .onAppear { roomVisible=true }
            .task(id:phase) {
                guard phase == .active,model.member?.id == member.id else{return}
                roomVisible=true;sendPresence(.heartbeat);await load()
                while !Task.isCancelled {
                    do {try await Task.sleep(for:.seconds(30))}catch{return}
                    guard !Task.isCancelled,phase == .active,roomVisible else{return}
                    sendPresence(.heartbeat);await load()
                }
            }
            .onChange(of:phase) { _,value in if value != .active { closeApple();sendPresence(.leave) } }
            .onChange(of:model.activeAppleMusicCard) { _,value in if value != playerToken && activeAppleKey != nil { closeApple() } }
            .onChange(of:model.member?.id) { _,_ in closeApple();activeCount=nil;presenceTab=UUID().uuidString.lowercased();presenceSequence=0 }
            .onChange(of:model.member?.agePolicy?.access) { _,_ in closeApple();activeCount=nil;presenceTab=UUID().uuidString.lowercased();presenceSequence=0 }
            .onChange(of:model.deletedPostIDs) { _,_ in revalidateSelection() }
            .onChange(of:model.muteRevision) { _,_ in data=nil;closeApple();discussionID=nil;Task{await load()} }
            .onDisappear { roomVisible=false;closeApple();sendPresence(.leave) }
    }
    private var roomScroll:some View {
        ScrollView {
            LazyVStack(alignment:.leading,spacing:12) {
                if let track=activeTrack,model.activeAppleMusicCard == playerToken {
                    presenceBadge
                    discussion(track).id("jukebox-active-discussion")
                }
                Text("Share a song, discover an artist, take turns and talk music. Choose to load an individual Apple Music player, or open songs on their own music service. Nothing plays automatically or in sync with the queue. Giv’er doesn’t stream or store audio.").font(.footnote).foregroundStyle(GiverColors.muted)
                if activeAppleKey == nil {presenceBadge}
                Text("Five-minute feature slots · One turn per member · No repeats for three hours").font(.caption).foregroundStyle(GiverColors.muted)
                if let issue { Text(issue).foregroundStyle(GiverColors.warning) }
                if let status { Text(status).foregroundStyle(GiverColors.accent) }
                if let data {
                    let current = tracks.filter { (parsePostDate($0.startsAt) ?? .distantFuture) <= serverTime && (parsePostDate($0.endsAt) ?? .distantPast) > serverTime }
                    let upcoming = tracks.filter { (parsePostDate($0.startsAt) ?? .distantPast) > serverTime }
                    let past = tracks.filter { (parsePostDate($0.endsAt) ?? .distantFuture) <= serverTime }
                    Text("Featured now").font(.headline)
                    if current.isEmpty { Text("The Jukebox is quiet.").foregroundStyle(GiverColors.muted) }
                    ForEach(current) { card($0) }
                    Text("Up next").font(.headline)
                    if upcoming.isEmpty { Text("No songs waiting.").foregroundStyle(GiverColors.muted) }
                    ForEach(upcoming) { card($0) }
                    if data.cabin.joined { composer }
                    else {Button("Join Music Cabin to add a song") {Task{await join()}}.disabled(busy)}
                    Text("Recently featured").font(.headline)
                    ForEach(past) { card($0) }
                } else if issue == nil { ProgressView("Loading the Jukebox…") }
                Button("Refresh") { Task { await load() } }.disabled(busy)
            }.padding(16)
        }.scrollDismissesKeyboard(.interactively).refreshable {await load()}
    }
    private var presenceBadge:some View {
        VStack(alignment:.leading,spacing:2) {
            Text(activeCount.map{"Approximately \($0) active in Jukebox"} ?? "Jukebox activity unavailable")
                .font(.caption.bold()).accessibilityIdentifier("jukebox-presence-count")
            Text("Approximate foreground room activity, not listening. No names or history.")
                .font(.caption2).foregroundStyle(GiverColors.muted)
        }
    }
    private func sendPresence(_ action:JukeboxPresenceAction) {
        guard model.member?.id == member.id,model.member?.agePolicy?.restricted != true,
              (action == .leave ? presenceSequence > 0 : roomVisible && phase == .active),
              presenceSequence < 9_007_199_254_740_991 else{return}
        presenceSequence += 1
        let sent=presenceSequence,input=JukeboxPresenceInput(tabId:presenceTab,sequence:presenceSequence,action:action)
        if action == .leave {activeCount=nil}
        Task {
            do {
                let count=try await model.api.jukeboxPresence(memberID:member.id,input:input)
                guard action == .heartbeat,roomVisible,phase == .active,presenceSequence == sent,model.member?.id == member.id else{return}
                activeCount=count
            } catch {
                if action == .heartbeat,roomVisible,phase == .active,presenceSequence == sent,model.member?.id == member.id {activeCount=nil}
            }
        }
    }
    private func selectApple(_ track:JukeboxTrack) {
        guard roomVisible,phase == .active,model.member?.id == member.id,model.member?.agePolicy?.restricted != true,
              track.appleEmbed != nil,tracks.contains(where:{$0.appleKey == track.appleKey && $0.appleEmbed != nil}) else{return}
        guard canPinPlayer else{status="The screen is too small to keep the player visible. Close the keyboard or rotate and load it again.";return}
        if activeAppleKey == nil {restoreTrackID=track.id}
        model.activeAppleMusicCard=playerToken
        model.activeSocialVideoCard=nil;model.activeYouTubeCard=nil
        activeAppleKey=track.appleKey
    }
    private func closeApple() {
        activeAppleKey=nil
        if model.activeAppleMusicCard == playerToken {model.activeAppleMusicCard=nil}
    }
    private func revalidateSelection() {
        if activeAppleKey != nil && activeTrack == nil {closeApple()}
        if let discussionID,!tracks.contains(where:{$0.id == discussionID && $0.validDiscussionTrack}) {self.discussionID=nil}
    }
    private func discussion(_ track:JukeboxTrack)->some View {
        JukeboxTrackDiscussion(model:model,member:member,track:track,onOwnReply:{id in
            guard roomVisible,phase == .active else{return}
            revealReplyID=id
        },onBlocked:{author in
            hiddenAuthors.insert(author.id);revalidateSelection();Task{await load()}
        },onUnavailable:{
            if discussionID == track.id {discussionID=nil}
            if activeAppleKey == track.appleKey {closeApple()}
            status="This track discussion is no longer available."
        }).id(track.id)
    }
    private var composer: some View {
        VStack(alignment:.leading,spacing:10) {
            Text("Add a song").font(.headline)
            TextField("Song title",text:$title).textFieldStyle(.roundedBorder)
            TextField("Artist or band",text:$artist).textFieldStyle(.roundedBorder)
            TextField("Official music link",text:$link).textFieldStyle(.roundedBorder)
                .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            Text("Use an authorized YouTube, Spotify, SoundCloud, Bandcamp or Apple Music track link.").font(.caption).foregroundStyle(GiverColors.muted)
            TextField("Why this song?",text:$comment,axis:.vertical).textFieldStyle(.roundedBorder).lineLimit(2...5)
            SafeShareConversionPanel(model:model,draft:$comment,enabled:!busy)
            if [title,artist,link].contains(where:{ PublicShareProtection.inspect($0).blocked }) {
                Text(PublicShareProtection.warning).font(.caption).foregroundStyle(GiverColors.warning)
            }
            Button("Add to queue") { Task { await submit() } }.buttonStyle(.borderedProminent)
                .disabled(busy || title.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || artist.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || link.isEmpty || title.count>100 || artist.count>100 || link.count>500 || comment.count>500 || [title,artist,link,comment].contains { PublicShareProtection.inspect($0).blocked })
        }.padding(12).background(GiverColors.panel,in:RoundedRectangle(cornerRadius:12))
    }
    private func card(_ track:JukeboxTrack) -> some View {
        VStack(alignment:.leading,spacing:8) {
            Text(track.title).font(.headline)
            Text(track.artist + " · Added by @" + track.post.author.handle).font(.caption).foregroundStyle(GiverColors.muted)
            if let start = parsePostDate(track.startsAt) { Text(start,style:.time).font(.caption).foregroundStyle(GiverColors.muted) }
            if let url = track.externalURL {
                Link("Listen on " + track.provider + " ↗",destination:url).font(.subheadline.bold())
                    .accessibilityHint("Opens the music service")
            }
            if track.appleEmbed != nil,activeAppleKey != track.appleKey {
                Text("Load Apple’s player only if you choose. Apple may receive your IP address, device details, selected track and playback activity, and use its own cookies/account. Signed-out listeners may hear a short preview; eligible subscribers may listen in full if Apple allows it. Giv’er does not send your account credentials.").font(.caption).foregroundStyle(GiverColors.muted)
                Button("Load Apple Music player") {selectApple(track)}.buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("load-apple-music-player")
            }
            if activeAppleKey == track.appleKey {Text("Selected in the pinned player above.").font(.caption).foregroundStyle(GiverColors.muted)}
            else if activeAppleKey == nil,discussionID == track.id {discussion(track)}
            else {
                if activeAppleKey == nil,track.validDiscussionTrack {
                    Button("Discuss song here") {discussionID=track.id}.buttonStyle(.bordered)
                        .accessibilityIdentifier("discuss-jukebox-song")
                }
                PostTile(model:model,member:member,post:track.post,didBlock:{author in
                    hiddenAuthors.insert(author.id);revalidateSelection();Task{await load()}
                })
            }
        }.padding(12).background(GiverColors.panel,in:RoundedRectangle(cornerRadius:12))
            .id("jukebox-track-" + track.id)
    }
    private func load() async {
        let request=UUID();requestID=request
        do {
            let r=try await model.api.jukebox()
            guard !Task.isCancelled,requestID==request,model.member?.id==member.id,phase == .active else{return}
            data=r;issue=nil;revalidateSelection()
        } catch {
            guard !Task.isCancelled,requestID==request,model.member?.id==member.id else{return}
            data=nil;closeApple();discussionID=nil
            if (error as? APIError)?.status==401 {model.present(error)}
            else {issue="The Jukebox is unavailable right now. Try Refresh."}
        }
    }
    private func join() async {
        guard !busy else{return};busy=true;issue=nil;defer{busy=false}
        do {_ = try await model.api.setCabinMembership("music",joined:true);await load()}
        catch { if !Task.isCancelled{issue=error.localizedDescription} }
    }
    private func submit() async {
        guard !busy else{return}
        guard ![title,artist,link,comment].contains(where:{ PublicShareProtection.inspect($0).blocked }) else { issue=PublicShareProtection.warning;return }
        busy=true;issue=nil;status=nil;defer{busy=false}
        do {
            try await model.api.queueSong(title:title,artist:artist,link:link,comment:comment)
            guard model.member?.id==member.id,!Task.isCancelled else{return}
            title="";artist="";link="";comment="";status="Song queued!";await load()
        } catch {
            if !Task.isCancelled,model.member?.id==member.id {
                if (error as? APIError)?.status==401 { model.present(error) }
                else{issue=error.localizedDescription}
            }
        }
    }
}

private struct JukeboxTrackDiscussion:View {
    @ObservedObject var model:AppModel
    let member:Member
    let track:JukeboxTrack
    let onOwnReply:(String)->Void
    let onBlocked:(Member)->Void
    let onUnavailable:()->Void
    @Environment(\.scenePhase) private var phase
    @State private var thread:ThreadResponse?
    @State private var issue:String?
    @State private var requestID=UUID()
    @State private var replyIDsBeforeOwnPost:Set<String>?
    var body:some View {
        VStack(alignment:.leading,spacing:8) {
            Text("Discuss this song").font(.headline).accessibilityIdentifier("jukebox-discussion-title")
            Text(track.title + " · Replies stay with this track in the Music Cabin.").font(.caption).foregroundStyle(GiverColors.muted)
            if let thread {
                PostTile(model:model,member:member,post:thread.post,replyInitiallyOpen:true,didBlock:{author in onBlocked(author);onUnavailable()},didReply:{
                    replyIDsBeforeOwnPost=Set(thread.replies.map(\.id))
                    Task{await refresh()}
                })
                Text("Replies").font(.subheadline.bold())
                if thread.replies.isEmpty {Text("No replies yet. Start the conversation.").font(.caption).foregroundStyle(GiverColors.muted)}
                ForEach(thread.replies.filter{!model.deletedPostIDs.contains($0.id)}) {reply in
                    PostTile(model:model,member:member,post:reply,didBlock:{author in onBlocked(author);Task{await refresh()}},didReply:{Task{await refresh()}})
                        .id("jukebox-reply-" + reply.id)
                }
            }else if let issue{Text(issue).font(.caption).foregroundStyle(GiverColors.warning)}
            else{ProgressView("Loading discussion…")}
        }.padding(12).background(GiverColors.panel,in:RoundedRectangle(cornerRadius:12))
            .task(id:phase) {
                guard phase == .active else{return}
                await refresh()
                while !Task.isCancelled {
                    do{try await Task.sleep(for:.seconds(30))}catch{return}
                    guard !Task.isCancelled else{return}
                    await refresh()
                }
            }
            .onChange(of:model.deletedPostIDs) { _,ids in if ids.contains(track.id){onUnavailable()} }
            .onDisappear{requestID=UUID();thread=nil;replyIDsBeforeOwnPost=nil}
    }
    private func refresh() async {
        let request=UUID();requestID=request
        guard model.member?.id == member.id,phase == .active,track.validDiscussionTrack else{return}
        do {
            let result=try await model.api.thread(track.id)
            guard !Task.isCancelled,requestID == request,model.member?.id == member.id,phase == .active else{return}
            guard JukeboxDiscussionPolicy.matchesTrack(result.post,id:track.id) else{thread=nil;onUnavailable();return}
            let direct=JukeboxDiscussionPolicy.directReplies(result.replies,id:track.id)
            thread=ThreadResponse(post:result.post,parent:nil,replies:direct)
            issue=nil
            if let prior=replyIDsBeforeOwnPost,let ownReply=direct.last(where:{$0.author.id == member.id && !prior.contains($0.id)}) {
                replyIDsBeforeOwnPost=nil
                onOwnReply(ownReply.id)
            }
        }catch {
            guard !Task.isCancelled,requestID == request,model.member?.id == member.id else{return}
            thread=nil;issue="This discussion is unavailable.";onUnavailable()
        }
    }
}
struct TrendingNewsScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var region: NewsRegion = .canada
    @State private var result: TrendingNewsResponse?
    @State private var failed = false
    @State private var requestID = UUID()
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                HStack {
                    ForEach(NewsRegion.allCases) { current in
                        Button { region=current } label: { GiverPill(title:current.label, selected:region==current) }
                    }
                    Spacer()
                    Button("Refresh") { Task { await load() } }
                }.buttonStyle(.plain)
                Text(region == .canada ? "Recent stories from selected Canadian news outlets." : "Recent stories from selected international news outlets.")
                Text("Similar headlines from multiple publishers are grouped first. Coverage is not a fact check or a global popularity ranking.")
                    .font(.caption).foregroundStyle(GiverColors.muted)
                Link("Powered by FreeNewsApi.io", destination:URL(string:"https://freenewsapi.io/")!)
                    .font(.caption).foregroundStyle(GiverColors.accent)
                Text("Open the original publisher for the full story. Some outlets may require a subscription.")
                    .font(.caption).foregroundStyle(GiverColors.muted)
                if let data=result {
                    if let date=parsePostDate(data.updatedAt) {
                        Text("Last checked: "+date.formatted(date:.abbreviated,time:.shortened)+(data.stale ? " · Last available update" : ""))
                            .font(.caption).foregroundStyle(GiverColors.muted)
                    }
                    if data.unavailable { Text("News is temporarily unavailable. Please check back.").foregroundStyle(GiverColors.muted) }
                    else if data.stories.isEmpty { Text("No recent matching stories are available.").foregroundStyle(GiverColors.muted) }
                    else {
                        ForEach(data.stories.indices, id:\.self) { index in
                            let story=data.stories[index]
                            VStack(alignment:.leading,spacing:10) {
                                Text(story.outletCount>1 ? "Similar coverage from \(story.outletCount) outlets" : "Recent coverage")
                                    .font(.caption).foregroundStyle(GiverColors.muted)
                                ForEach(story.articles) { article in
                                    if let url=article.externalURL {
                                        Link(destination:url) {
                                            VStack(alignment:.leading,spacing:4) {
                                                Text(article.title).font(.body.weight(.semibold)).fixedSize(horizontal:false,vertical:true)
                                                Text(article.source + (parsePostDate(article.publishedAt).map{ " · Published "+$0.formatted(date:.abbreviated,time:.shortened) } ?? ""))
                                                    .font(.caption).foregroundStyle(GiverColors.muted)
                                            }.frame(maxWidth:.infinity,alignment:.leading).padding(.vertical,5)
                                        }.foregroundStyle(GiverColors.accent)
                                    }
                                }
                                Divider()
                            }
                        }
                    }
                } else if failed { Text("News is temporarily unavailable. Please check back.").foregroundStyle(GiverColors.muted) }
                else { ProgressView("Loading news…") }
            }.padding(16)
        }.background(GiverColors.bg).navigationTitle("Trending News").navigationBarTitleDisplayMode(.inline)
            .toolbar(.visible,for:.navigationBar)
            .task(id:region) { await load() }
            .refreshable { await load() }
    }
    @MainActor private func load() async {
        let selected=region,id=UUID(); requestID=id;result=nil;failed=false
        do {
            let response=try await model.api.trendingNews(selected)
            guard !Task.isCancelled, requestID==id, selected==region, model.member?.id==member.id else {return}
            result=response
        } catch {
            guard !Task.isCancelled, requestID==id, selected==region, model.member?.id==member.id else {return}
            failed=true
        }
    }
}

struct SearchScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var query = ""
    @State private var result: SearchResponse?
    @State private var discovery: CanadianDiscoveryResponse?
    @State private var discoveryError: String?
    @State private var searching = false
    @State private var requestID = UUID()
    private var queryIsEmpty: Bool { query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 10) {
                HStack {
                    TextField("Posts and accounts", text: $query).textFieldStyle(.roundedBorder).submitLabel(.search)
                        .onSubmit { Task { await load() } }
                    Button("Search") { Task { await load() } }
                }.padding(16)
                HStack {
                    NavigationLink { CabinsScreen(model: model, member: member) } label: { GiverPill(title: "🛖 Cabins", selected: false) }
                    NavigationLink { TrendingNewsScreen(model: model, member: member) } label: { GiverPill(title: "Trending News", selected: false) }
                }.buttonStyle(.plain).padding(.horizontal,16)
                if queryIsEmpty {
                    discoveryContent
                } else if searching {
                    ProgressView("Searching…").padding(16)
                } else if let result {
                    ForEach(result.people) { person in personLink(person) }
                    ForEach(result.posts) { post in
                        PostTile(model: model, member: member, post: post, didBlock: { _ in Task { await load() } })
                        Divider()
                    }
                    if result.people.isEmpty && result.posts.isEmpty { Text("Nothing found.").padding(16) }
                }
            }
        }.background(GiverColors.bg).navigationTitle("Search").navigationBarTitleDisplayMode(.inline)
            .task(id: member.id) { await loadDiscovery() }
            .refreshable { if queryIsEmpty { await loadDiscovery() } else { await load() } }
            .onChange(of: query) { _, _ in
                requestID = UUID(); result = nil; searching = false
            }
    }
    private var discoveryContent: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Discover Canada 🇨🇦").font(.title2.bold()).accessibilityAddTraits(.isHeader)
                Spacer(minLength: 4)
                Button("Refresh") { Task { await loadDiscovery() } }
                    .accessibilityLabel("Refresh Canadian discovery")
            }
            Text("Public activity from members who shared a Canadian location. No GPS or follower-list data is used.")
                .font(.footnote).foregroundStyle(GiverColors.muted)
            if let discoveryError {
                Text(discoveryError).font(.footnote).foregroundStyle(GiverColors.warning)
            } else if let discovery {
                Text("Trending topics").font(.headline).accessibilityAddTraits(.isHeader)
                if discovery.tags.isEmpty {
                    Text("The Campfire is still warming up. Topics appear when at least three established accounts post about them.")
                        .font(.footnote).foregroundStyle(GiverColors.muted)
                }
                ForEach(discovery.tags) { topic in
                    NavigationLink {
                        CanadianTopicScreen(model: model, member: member, tag: topic.tag)
                    } label: {
                        HStack { Text("#" + topic.tag).bold(); Spacer(); Image(systemName: "chevron.right").accessibilityHidden(true) }
                            .frame(minHeight: 44)
                    }
                }
                Divider()
                Text("Suggested accounts").font(.headline).accessibilityAddTraits(.isHeader)
                if discovery.people.isEmpty {
                    Text("No suggestions yet. Check back as Giv’er grows.")
                        .font(.footnote).foregroundStyle(GiverColors.muted)
                }
                ForEach(discovery.people) { person in personLink(person) }
                Text("Suggestions rotate daily. Choose a profile to see their posts or follow them.")
                    .font(.footnote).foregroundStyle(GiverColors.muted)
            } else {
                ProgressView("Loading discovery…")
            }
        }.padding(16)
    }
    private func personLink(_ person: Member) -> some View {
        NavigationLink { ProfileScreen(model: model, member: person) } label: {
            HStack {
                MemberAvatar(api: model.api, name: person.displayName, path: person.avatarUrl, color: person.avatarColor, size: 42)
                VStack(alignment: .leading) { HStack(spacing: 4) { Text(person.displayName).bold(); FounderBadge(earned: person.founderBadge) }; Text("@"+person.handle).font(.caption).foregroundStyle(GiverColors.muted) }
                Spacer()
            }.padding(.horizontal, 4).frame(minHeight: 44)
        }.buttonStyle(.plain).accessibilityHint("Opens profile")
    }
    private func loadDiscovery() async {
        discovery = nil; discoveryError = nil
        do {
            let value = try await model.api.canadianDiscovery()
            guard !Task.isCancelled, model.member?.id == member.id else { return }
            discovery = value
        } catch {
            guard !Task.isCancelled, !(error is CancellationError), model.member?.id == member.id else { return }
            if (error as? APIError)?.status == 401 { model.present(error) }
            else { discoveryError = "Discovery unavailable. Try Refresh." }
        }
    }
    private func load() async {
        let value = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { result = nil; return }
        let id = UUID()
        requestID = id; searching = true; result = nil
        defer { if requestID == id { searching = false } }
        do {
            let response = try await model.api.search(String(value.prefix(80)))
            if requestID == id, model.member?.id == member.id { result = response }
        } catch { if requestID == id { model.present(error) } }
    }
}

struct CanadianTopicScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    let tag: String
    @State private var posts: [Post]?
    @State private var failed = false
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                Text("Recent public Canadian posts").font(.caption).foregroundStyle(GiverColors.muted).padding(16)
                if failed {
                    Text("Couldn’t load this topic.").padding(16)
                    Button("Try again") { Task { await load() } }.padding(16)
                } else if let posts {
                    if posts.isEmpty { Text("No Canadian posts on this topic right now.").padding(16) }
                    ForEach(posts) { post in
                        PostTile(model: model, member: member, post: post, didBlock: { _ in Task { await load() } })
                        Divider()
                    }
                } else { ProgressView().padding(16) }
            }
        }.navigationTitle("#"+tag).navigationBarTitleDisplayMode(.inline)
            .background(GiverColors.bg).task { await load() }.refreshable { await load() }
    }
    private func load() async {
        failed = false
        do {
            let result = try await model.api.canadianTopic(tag)
            guard !Task.isCancelled, model.member?.id == member.id else { return }
            posts = result
        } catch {
            guard !Task.isCancelled, !(error is CancellationError) else { return }
            if (error as? APIError)?.status == 401 { model.present(error) }
            else { posts = nil; failed = true }
        }
    }
}

struct SavedScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var posts: [Post]?
    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                if let posts {
                    if posts.isEmpty { Text("No saved posts yet.").padding(20) }
                    ForEach(posts.filter { !model.deletedPostIDs.contains($0.id) }) { post in
                        PostTile(model: model, member: member, post: post, didBlock: { _ in Task { await load() } })
                        Divider()
                    }
                } else { ProgressView().padding() }
            }
        }.background(GiverColors.bg).navigationTitle("Saved").navigationBarTitleDisplayMode(.inline)
            .task { await load() }.refreshable { await load() }
            .onChange(of: model.deletedPostIDs) { _, _ in Task { await load() } }
    }
    private func load() async {
        do { posts = try await model.api.saved() } catch { model.present(error) }
    }
}

// Do not show cached actor identity in a new destination until the authenticated
// profile endpoint has confirmed current access and the same immutable account ID.
struct AlertActorProfileScreen: View {
    @ObservedObject var model: AppModel
    let actor: Member
    @State private var allowed = false
    @State private var finished = false
    var body: some View {
        Group {
            if allowed { ProfileScreen(model: model, member: actor) }
            else if finished { Text("This profile is unavailable.").foregroundStyle(GiverColors.muted).padding() }
            else { ProgressView("Opening profile…").padding() }
        }.task(id: actor.id) {
            allowed = false; finished = false
            let viewerID = model.member?.id
            defer { if !Task.isCancelled { finished = true } }
            do {
                let result = try await model.api.profile(actor.handle)
                guard !Task.isCancelled, viewerID != nil, model.member?.id == viewerID else { return }
                allowed = result.profile.authorizesAlertActor(actor)
            } catch {
                if (error as? APIError)?.status == 401 { model.present(error) }
            }
        }
    }
}

struct AlertsScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    let didRead: () -> Void
    @Environment(\.openURL) private var openURL
    @State private var items: [AlertEntry]?
    @State private var through = ""
    @State private var opening = false
    @State private var marking = false
    @State private var active = false
    @State private var destination: String?
    @State private var destinationActor: Member?
    @State private var followStatuses: [String: String] = [:]
    @State private var followingActors: Set<String> = []
    @State private var loading = false
    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                if let items {
                    Button("Mark all as read") { Task { await markAll() } }
                        .buttonStyle(.bordered).frame(minHeight: 44)
                        .disabled(through.isEmpty || opening || marking || loading || items.isEmpty)
                        .accessibilityIdentifier("alerts-mark-all")
                    if items.isEmpty { Text("No notifications yet.").padding(20) }
                    ForEach(items) { entry in
                        HStack(alignment: .center, spacing: 10) {
                            if let actor = entry.authorizedActor {
                                Button { Task { await open(entry, actor: actor) } } label: {
                                    actorLabel(entry, canOpen: true)
                                }.buttonStyle(.plain).disabled(loading || opening || marking)
                                    .accessibilityLabel("Open profile for @" + actor.handle)
                            } else { actorLabel(entry) }
                            if let follower = entry.followerDestination {
                                Button { Task { await open(entry, actor: follower) } } label: {
                                    activityLabel(entry, navigable: true)
                                }.buttonStyle(.plain).disabled(loading || opening || marking)
                                    .accessibilityLabel("Open follower profile for @" + follower.handle)
                            } else if let id = entry.conversationID {
                                Button { Task { await open(entry, conversation: id) } } label: {
                                    activityLabel(entry, navigable: true)
                                }.buttonStyle(.plain).disabled(loading || opening || marking)
                                    .accessibilityLabel("Open conversation: " + entry.action)
                            } else if let path = entry.moderationPath {
                                Button { Task { await open(entry, webPath: path) } } label: {
                                    activityLabel(entry, navigable: true)
                                }.buttonStyle(.plain).disabled(loading || opening || marking).accessibilityLabel(entry.action)
                            } else { activityLabel(entry, navigable: false) }
                        }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
                        if let actor = entry.followActor, actor.id != member.id {
                            HStack {
                                let status = followStatuses[actor.id] ?? actor.followStatus
                                if let status {
                                    Text(status == "pending" ? "Requested" : "Following")
                                        .font(.caption).foregroundStyle(GiverColors.muted)
                                        .accessibilityLabel((status == "pending" ? "Requested @" : "Following @") + actor.handle)
                                } else {
                                    Button { Task { await followActor(actor) } } label: {
                                        GiverPill(title: followingActors.contains(actor.id) ? "Following…" : "Follow", selected: true)
                                    }.buttonStyle(.plain).frame(minHeight: 44)
                                        .disabled(loading || opening || marking || followingActors.contains(actor.id))
                                        .accessibilityLabel("Follow @" + actor.handle)
                                }
                                Spacer()
                            }.padding(.horizontal, 16).padding(.bottom, 8)
                        }
                        Divider()
                    }
                } else { ProgressView().padding() }
            }
        }.background(GiverColors.bg).navigationTitle("Alerts").navigationBarTitleDisplayMode(.inline)
            .onAppear { active = true }.onDisappear { active = false }
            .task { await load() }.refreshable { await load() }
            .navigationDestination(item: $destination) { target in
                if let actor = destinationActor, target == "profile:" + actor.id {
                    AlertActorProfileScreen(model: model, actor: actor)
                } else if target.hasPrefix("thread:") {
                    ThreadScreen(model: model, member: member, id: String(target.dropFirst(7)))
                } else {
                    #if DEBUG
                    if target.hasPrefix("fixture-web:") {
                        Text("Synthetic moderation destination: " + String(target.dropFirst(12)))
                            .accessibilityIdentifier("fixture-moderation-destination")
                            .navigationTitle("Review destination")
                    }
                    #else
                    EmptyView()
                    #endif
                }
            }
    }
    // Only explicit accessible Button activation writes an individual receipt.
    // Loading the inbox, receiving a push, scrolling and refreshing never do.
    private func open(_ entry: AlertEntry, actor: Member? = nil, conversation: String? = nil, webPath: String? = nil) async {
        guard !loading, !opening, !marking, active, model.member?.id == member.id else { return }
        opening = true
        defer { opening = false }
        if entry.unread, let token = entry.validReadToken {
            do {
                try await model.api.markAlert(token, ownerID:member.id)
                guard !Task.isCancelled, model.member?.id == member.id else { return }
                if var current = items, let index = current.firstIndex(where: { $0.readToken == token }) {
                    current[index].unread = false
                    items = current
                }
                didRead()
            } catch {
                if Task.isCancelled || error is CancellationError { return }
                if (error as? APIError)?.status == 401 { model.present(error); return }
                // Opening the authorized destination must not depend on
                // whether its notification receipt could be saved.
            }
        }
        guard !Task.isCancelled, active, model.member?.id == member.id else { return }
        if let actor {
            destinationActor = actor
            destination = "profile:" + actor.id
        } else if let conversation {
            destinationActor = nil
            destination = "thread:" + conversation
        } else if let webPath, let url = URL(string: "https://joingiver.ca" + webPath) {
            // The existing authenticated website enforces current ownership or
            // reviewer access. No credentials or item content enter the URL.
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("--giver-preview"),
               ProcessInfo.processInfo.arguments.contains("--giver-preview-notification-receipts") {
                // Simulated route assertion only. Do not open the real website in CI.
                destinationActor = nil; destination = "fixture-web:" + webPath; return
            }
            #endif
            openURL(url)
        }
    }
    private func markAll() async {
        guard !loading, !opening, !marking, !through.isEmpty, model.member?.id == member.id else { return }
        marking = true
        do {
            try await model.api.markAlerts(through, ownerID:member.id)
            if !Task.isCancelled, model.member?.id == member.id { didRead() }
        } catch { if !Task.isCancelled, model.member?.id == member.id { model.present(error) } }
        marking = false
        if !Task.isCancelled, active, model.member?.id == member.id { await load() }
    }
    private func followActor(_ actor: Member) async {
        guard !loading, !opening, !marking, actor.id != member.id, followStatuses[actor.id] == nil, actor.followStatus == nil,
              !followingActors.contains(actor.id), model.member?.id == member.id else { return }
        followingActors.insert(actor.id)
        defer { followingActors.remove(actor.id) }
        do {
            let status = try await model.api.followAlertActor(actor)
            guard !Task.isCancelled, model.member?.id == member.id else { return }
            followStatuses[actor.id] = status
        } catch { if !Task.isCancelled, model.member?.id == member.id { model.present(error) } }
    }
    private func actorLabel(_ entry: AlertEntry, canOpen: Bool = false) -> some View {
        HStack(spacing: 6) {
            MemberAvatar(api: model.api, name: entry.displayName, path: entry.avatarUrl, color: entry.avatarColor, size: 42)
            VStack(alignment: .leading, spacing: 3) {
                Text(entry.displayName).bold().lineLimit(2)
                FounderBadge(earned: entry.founderBadge)
                if !entry.handle.isEmpty { Text("@" + entry.handle).font(.caption).foregroundStyle(GiverColors.muted).lineLimit(1) }
                if canOpen { Text("View profile").font(.caption.weight(.semibold)).foregroundStyle(GiverColors.accent) }
            }
        }.frame(minHeight: 44, alignment: .leading).contentShape(Rectangle())
    }
    private func activityLabel(_ entry: AlertEntry, navigable: Bool) -> some View {
        HStack(spacing: 5) {
            VStack(alignment: .leading, spacing: 4) {
                Text(entry.action).font(.subheadline)
                if let date = parsePostDate(entry.createdAt) {
                    TimelineView(.everyMinute) { context in
                        Text(alertTimestampLabel(date, now: context.date))
                            .font(.caption).foregroundStyle(GiverColors.muted)
                    }
                }
            }
            Spacer(minLength: 3)
            if entry.unread { Circle().fill(GiverColors.accent).frame(width: 8, height: 8).accessibilityLabel("New") }
            if navigable { Image(systemName: "chevron.right").font(.caption).foregroundStyle(GiverColors.muted) }
        }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
    }
    private func load() async {
        guard !loading, !opening, !marking, followingActors.isEmpty, model.member?.id == member.id else { return }
        loading = true
        defer { loading = false }
        do {
            let response = try await model.api.alerts()
            guard !Task.isCancelled, model.member?.id == member.id else { return }
            items = response.items
            through = response.through
            followStatuses = [:]
        } catch { if !Task.isCancelled, model.member?.id == member.id { model.present(error) } }
    }
}

struct MessagesScreen: View {
    @ObservedObject var model: AppModel
    let didRead: () -> Void
    @State private var entries: [DMEntry]?
    @State private var handle = ""
    @State private var target: String?
    var body: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                HStack {
                    TextField("@handle", text: $handle).textFieldStyle(.roundedBorder)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button("Open chat") {
                        let value = handle.trimmingCharacters(in: CharacterSet(charactersIn: "@ ").union(.whitespacesAndNewlines)).lowercased()
                        if value.range(of: "^[a-z0-9._]{3,20}$", options: .regularExpression) != nil { target = value }
                    }
                }.padding(16)
                if let entries {
                    if entries.isEmpty { Text("No conversations yet.").padding(20) }
                    ForEach(entries) { item in
                        NavigationLink {
                            ConversationScreen(model: model, handle: item.handle, didRead: didRead)
                        } label: {
                            HStack {
                                MemberAvatar(api: model.api, name: item.displayName, path: item.avatarUrl, color: item.avatarColor, size: 42)
                                VStack(alignment: .leading) { HStack(spacing: 4) { Text(item.displayName).bold(); FounderBadge(earned: item.founderBadge) }; Text("@"+item.handle).font(.caption).foregroundStyle(GiverColors.muted) }
                                Spacer()
                                if item.unread { Text("New").foregroundStyle(GiverColors.accent).font(.caption.bold()) }
                            }.padding(16)
                        }.buttonStyle(.plain)
                        Divider()
                    }
                } else { ProgressView().padding() }
            }
        }.background(GiverColors.bg).navigationTitle("Messages").navigationBarTitleDisplayMode(.inline)
            .navigationDestination(item: $target) { name in ConversationScreen(model: model, handle: name, didRead: didRead) }
            .task {
                while !Task.isCancelled {
                    await load()
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                }
            }.refreshable { await load() }
    }
    private func load() async {
        do { entries = try await model.api.messages() } catch { model.present(error) }
    }
}
// Copy only the visible, selected text and only to this device. Do not
// read the clipboard, attach account metadata, or make network requests.
@MainActor private func copyVisibleText(_ value: String) {
    guard !value.isEmpty else { return }
    UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: value]], options: [.localOnly: true])
    UIAccessibility.post(notification: .announcement, argument: "Copied")
}

// Explicit local-only clipboard action for a visible server-authorized post
// or reply. No share sheet, remote request, clipboard read or access grant.
private struct CopyVisibleTextButton: View {
    let value: String
    let kind: String
    @State private var copied = false
    var body: some View {
        Button {
            copyVisibleText(value); copied = true
        } label: {
            Label(copied ? "Copied" : "Copy", systemImage: copied ? "checkmark" : "doc.on.doc")
                .font(.caption)
                .foregroundStyle(GiverColors.muted)
                .frame(minHeight: 32)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(copied ? "Copied " + kind : "Copy " + kind)
        .task(id: copied) {
            guard copied else { return }
            do { try await Task.sleep(for: .seconds(2)); copied = false } catch { }
        }
        .onChange(of: value) { _, _ in copied = false }
    }
}

struct ConversationScreen: View {
    @ObservedObject var model: AppModel
    let handle: String
    let didRead: () -> Void
    @State private var thread: DMThread?
    @State private var text = ""
    @State private var sending = false
    @State private var report: DMMessage?
    @State private var block = false
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                LazyVStack(spacing: 10) {
                    if let thread {
                        if thread.older { Text("Showing the latest messages.").font(.caption).foregroundStyle(GiverColors.muted) }
                        ForEach(thread.messages) { message in
                            Text(linkified(message.body)).padding(12)
                                .background(message.outgoing ? GiverColors.accent.opacity(0.28) : GiverColors.soft, in: RoundedRectangle(cornerRadius: 14))
                                .contextMenu {
                                    if !message.body.isEmpty {
                                        Button { copyVisibleText(message.body) } label: { Label("Copy message", systemImage: "doc.on.doc") }
                                    }
                                }
                                .frame(maxWidth: .infinity, alignment: message.outgoing ? .trailing : .leading)
                            HStack(spacing: 16) {
                                if message.outgoing { Spacer(minLength: 0) }
                                if !message.body.isEmpty {
                                    CopyVisibleTextButton(value: message.body, kind: "message")
                                }
                                if !message.outgoing {
                                    Button("Report message") { report = message }
                                        .font(.caption).foregroundStyle(GiverColors.muted)
                                    Spacer(minLength: 0)
                                }
                            }.frame(maxWidth: .infinity)
                        }
                    } else { ProgressView() }
                }.padding(16)
            }.refreshable { await load() }
            if thread?.canSend == false { Text("This account isn’t accepting messages from you.").foregroundStyle(GiverColors.muted).padding() }
            else if thread?.canSend == true {
                HStack {
                    TextField("Write a message", text: $text, axis: .vertical).textFieldStyle(.roundedBorder).lineLimit(1...4)
                    Button("Send") {
                        sending = true; let body = text
                        Task {
                            defer { sending = false }
                            do { try await model.api.sendMessage(handle, body: body); text = ""; await load() }
                            catch { model.present(error) }
                        }
                    }.disabled(sending || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text.count > 2000)
                }.padding(12).background(GiverColors.panel)
            }
        }.background(GiverColors.bg).navigationTitle("@" + handle).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) {
                    HStack(spacing: 4) { Text("@"+handle).font(.headline); FounderBadge(earned: thread?.person?.founderBadge) }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Menu("Safety") { Button("Block @"+handle, role: .destructive) { block = true } }
                }
            }
            .sheet(item: $report) { DMReportScreen(model: model, messageId: $0.id) }
            .confirmationDialog("Block this account?", isPresented: $block) {
                Button("Block @"+handle, role: .destructive) {
                    Task {
                        do { try await model.api.block(handle); didRead(); dismiss() }
                        catch { model.present(error) }
                    }
                }
            } message: { Text("Blocking ends contact with this account.") }
            .task {
                while !Task.isCancelled {
                    await load()
                    do { try await Task.sleep(for: .seconds(15)) } catch { return }
                }
            }
    }
    private func load() async {
        do {
            let response = try await model.api.conversation(handle)
            guard !Task.isCancelled else { return }
            thread = response
            if let latest = response.messages.last(where: { !$0.outgoing && $0.unread == true }) {
                try await model.api.markConversation(handle, through: latest.id)
                didRead()
            }
        } catch { model.present(error) }
    }
}

struct DMReportScreen: View {
    @ObservedObject var model: AppModel
    let messageId: String
    @Environment(\.dismiss) private var dismiss
    @State private var category: ReportCategory?
    @State private var details = ""
    @State private var waiting = false
    @State private var sent = false
    @State private var errorText: String?
    var body: some View {
        NavigationStack {
            Form {
                Text("Only this reported message and your optional explanation will be shared with moderators.")
                Picker("Reason", selection: $category) {
                    Text("Choose a reason").tag(ReportCategory?.none)
                    ForEach(ReportCategory.allCases) { Text($0.title).tag(Optional($0)) }
                }
                TextField("Optional explanation", text: $details, axis: .vertical)
                if let errorText { Text(errorText).foregroundStyle(.red) }
                Button(waiting ? "Sending…" : "Submit report") {
                    guard let category else { return }
                    waiting = true
                    Task {
                        defer { waiting = false }
                        do { try await model.api.reportMessage(messageId, category: category.rawValue, details: details); sent = true }
                        catch { errorText = error.localizedDescription }
                    }
                }.disabled(waiting || category == nil || details.count > 500)
            }.navigationTitle("Report message").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(waiting) } }
            .alert("Report received", isPresented: $sent) { Button("Done") { dismiss() } } message: { Text("You can view its status in Safety.") }
        }
    }
}
struct ReportTarget: Identifiable {
    let author: Member
    let postID: String?
    var profile: Bool { postID == nil }
    var id: String { profile ? "profile:\(author.id)" : "post:\(postID ?? "")" }
    init(post: Post, profile: Bool) { author = post.author; postID = profile ? nil : post.id }
    init(profile: Member) { author = profile; postID = nil }
}

struct ReportScreen: View {
    @ObservedObject var model: AppModel
    let target: ReportTarget
    @Environment(\.dismiss) private var dismiss
    @State private var category: ReportCategory?
    @State private var details = ""
    @State private var waiting = false
    @State private var errorText: String?
    @State private var sent = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Reporting") {
                    Text(target.profile ? "Account @\(target.author.handle)" : "Post by @\(target.author.handle)")
                    Picker("Reason", selection: $category) {
                        Text("Choose a reason").tag(ReportCategory?.none)
                        ForEach(ReportCategory.allCases) { Text($0.title).tag(Optional($0)) }
                    }
                    TextField("Details for the moderator (optional)", text: $details, axis: .vertical)
                    Text("Please don’t repeat someone’s private information in this field.").font(.footnote)
                }.disabled(waiting)
                if let errorText { Text(errorText).foregroundStyle(.red) }
            }
            .navigationTitle("Send a report").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(waiting) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(waiting ? "Sending…" : "Send") {
                        guard let category else { return }
                        waiting = true
                        Task {
                            defer { waiting = false }
                            let input = ReportInput(targetType: target.profile ? "profile" : "post", category: category.rawValue,
                                                    details: details, postId: target.profile ? nil : target.postID,
                                                    handle: target.profile ? target.author.handle : nil)
                            do {
                                guard let viewer = model.member?.id, viewer != target.author.id else { return }
                                if target.profile { try await model.api.reportVisibleProfile(viewer,target:target.author,category:category,details:details) }
                                else { try await model.api.report(input) }
                                guard model.member?.id == viewer else { return }
                                sent = true
                            }
                            catch {
                                if (error as? APIError)?.status == 401 { dismiss(); model.present(error) }
                                else { errorText = error.localizedDescription }
                            }
                        }
                    }.disabled(category == nil || waiting || sent || details.count > 500)
                }
            }.interactiveDismissDisabled(waiting)
            .alert("Report sent", isPresented: $sent) {
                Button("Done") { dismiss() }
            } message: { Text("You can check its status in the Safety Center.") }
        }
    }
}

struct SafetyScreen: View {
    @ObservedObject var model: AppModel
    @State private var reports: [SafetyReport] = []
    @State private var loading = true

    var body: some View {
        List {
            if let member = model.member { MutedKeywordsPanel(model:model,member:member) }
            Section("My reports") {
                if loading && reports.isEmpty { ProgressView("Loading reports…") }
                if !loading && reports.isEmpty { Text("No reports filed. Pull down to refresh.").foregroundStyle(.secondary) }
                ForEach(reports) { report in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(ReportCategory.title(for: report.category)).font(.headline)
                        Text("\(report.target_type.capitalized) · \(report.status.capitalized)")
                            .foregroundStyle(.secondary)
                        if let outcome = report.outcome { Text("Outcome: \(outcome)") }
                        if let note = report.moderator_note { Text("Moderator note: \(note)") }
                    }
                }
            }
        }.navigationTitle("Safety Center").task { await load() }.refreshable { await load() }
    }

    private func load() async {
        defer { loading = false }
        do { reports = try await model.api.reports() }
        catch { model.present(error) }
    }
}

private struct MutedKeywordsPanel: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var keywords: [MutedKeyword]?
    @State private var phrase = ""
    @State private var busy = false
    @State private var notice: String?
    private var eligible: Bool { model.member?.id == member.id && model.member?.agePolicy?.restricted != true }
    private var phraseValid: Bool { (2...40).contains(phrase.trimmingCharacters(in:.whitespacesAndNewlines).utf16.count) }
    var body: some View {
        Section("Muted keywords") {
            Text("Hide matching posts from your feeds. Your muted words are private.").font(.caption).foregroundStyle(GiverColors.muted)
            if let keywords {
                ForEach(keywords) { keyword in
                    HStack {
                        Text(keyword.phrase)
                        Spacer()
                        Button("Remove",role:.destructive) { remove(keyword) }.buttonStyle(.borderless)
                            .accessibilityIdentifier("remove-muted-keyword-" + keyword.id)
                    }
                }
                TextField("Word or phrase",text:$phrase).textInputAutocapitalization(.never)
                    .accessibilityIdentifier("muted-keyword-input")
                Button("Mute keyword") { add() }.disabled(!phraseValid || keywords.count >= 50)
                    .accessibilityIdentifier("mute-keyword")
                if keywords.count >= 50 { Text("You can mute up to 50 phrases.").font(.caption) }
            } else if busy { ProgressView("Loading muted keywords…") }
            if let notice { Text(notice).font(.caption).foregroundStyle(GiverColors.muted) }
            Button("Refresh muted keywords") { Task { await load() } }
        }.disabled(busy || !eligible)
        .task(id:member.id) { await load() }
        .onChange(of:eligible) { _,value in if !value { keywords = nil; phrase = ""; notice = nil } }
    }
    private func load() async {
        guard eligible else { return }
        busy = true; defer { busy = false }
        await reload()
    }
    private func reload() async {
        do {
            let list = try await model.api.mutedKeywords(member.id)
            guard eligible, !Task.isCancelled else { return }
            keywords = list
        } catch { if eligible, !Task.isCancelled { keywords = nil; notice = error.localizedDescription } }
    }
    private func add() {
        guard eligible, !busy, phraseValid, let keywords, keywords.count < 50 else { return }
        let draft = phrase; busy = true; notice = nil
        Task {
            defer { busy = false }
            do {
                try await model.api.addMutedKeyword(member.id,phrase:draft)
                guard eligible,!Task.isCancelled else { return }
                model.mutedKeywordsChanged(viewerID:member.id); phrase = ""; await reload()
            } catch { if eligible,!Task.isCancelled { notice = error.localizedDescription } }
        }
    }
    private func remove(_ keyword: MutedKeyword) {
        guard eligible,!busy,keywords?.contains(where:{$0.id == keyword.id}) == true else { return }
        busy = true; notice = nil
        Task {
            defer { busy = false }
            do {
                try await model.api.removeMutedKeyword(member.id,id:keyword.id)
                guard eligible,!Task.isCancelled else { return }
                model.mutedKeywordsChanged(viewerID:member.id); await reload()
            } catch { if eligible,!Task.isCancelled { notice = error.localizedDescription } }
        }
    }
}

struct ModerationScreen: View {
    @ObservedObject var model: AppModel
    var showAdminLink = true
    @State private var notesMode = false
    var body: some View {
        if model.member?.canModerate == true {
            VStack(spacing: 0) {
                HStack {
                    Button { notesMode = false } label: { GiverPill(title: "Reports", selected: !notesMode) }
                    Button { notesMode = true } label: { GiverPill(title: "Context Notes", selected: notesMode) }
                    if showAdminLink && model.member?.isAdmin == true {
                        NavigationLink { AdminScreen(model: model) } label: { GiverPill(title: "Admin", selected: false) }
                    }
                }.buttonStyle(.plain).padding(12)
                Divider()
                if notesMode { ContextReviewScreen(model: model) }
                else { ModReportsScreen(model: model) }
            }.background(GiverColors.bg).navigationTitle("Mod tools").navigationBarTitleDisplayMode(.inline)
        } else { Text("Moderator access required.").padding() }
    }
}
private struct ModerationFilter: Equatable {
    var status = "active"
    var category = "all"
    var page = 1
}
struct ModReportsScreen: View {
    @ObservedObject var model: AppModel
    @State private var filter = ModerationFilter()
    @State private var queue: ModQueue?
    @State private var errorText: String?
    @State private var loading = true
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 8) {
                    if let counts = queue?.counts {
                        Text("Priority \(counts.urgent) · Open \(counts.open) · Reviewing \(counts.reviewing) · Closed \(counts.closed)")
                            .font(.subheadline.bold())
                    }
                    Text("Reports of threats, doxxing, nonconsensual intimate imagery and graphic violence appear first for human review. A report is a claim, not proof of a violation.")
                        .font(.caption).foregroundStyle(GiverColors.muted)
                    Picker("Status", selection: Binding(get: { filter.status }, set: { filter.status = $0; filter.page = 1 })) {
                        Text("Needs review").tag("active")
                        Text("Open").tag("open")
                        Text("Reviewing").tag("reviewing")
                        Text("Closed").tag("closed")
                        Text("All reports").tag("all")
                    }.pickerStyle(.menu)
                    Picker("Category", selection: Binding(get: { filter.category }, set: { filter.category = $0; filter.page = 1 })) {
                        Text("All categories").tag("all")
                        ForEach(ReportCategory.allCases) { category in
                            Text(category.title).tag(category.rawValue)
                        }
                    }.pickerStyle(.menu)
                    Button("Refresh queue") { Task { await load() } }.disabled(loading)
                }.padding(16)
                Divider()
                if let errorText { Text(errorText).foregroundStyle(.red).padding(16) }
                if loading { ProgressView("Loading reports…").padding() }
                else if let queue {
                    if queue.counts == nil { Text("Update required for complete queue filters and totals.").font(.caption).padding(16) }
                    if queue.reports.isEmpty { Text("No reports match these filters.").padding(20) }
                    ForEach(queue.reports) { item in
                        ModReportRow(model: model, report: item, refresh: { Task { await load() } })
                        Divider()
                    }
                    if filter.page > 1 || queue.hasMore == true {
                        HStack {
                            Button("Previous") { filter.page -= 1 }.disabled(filter.page <= 1)
                            Spacer()
                            Text("Page \(filter.page)").font(.caption)
                            Spacer()
                            Button("Next") { filter.page += 1 }.disabled(queue.hasMore != true)
                        }.padding(16)
                    }
                }
            }
        }.task(id: filter) { await load() }.refreshable { await load() }
    }
    private func load() async {
        let requested = filter
        loading = true; errorText = nil
        defer { if requested == filter && !Task.isCancelled { loading = false } }
        do {
            let result = try await model.api.moderationQueue(status: requested.status, category: requested.category, page: requested.page)
            guard requested == filter, !Task.isCancelled else { return }
            queue = result
        } catch {
            guard requested == filter, !Task.isCancelled else { return }
            queue = nil
            errorText = error.localizedDescription
            model.present(error)
        }
    }
}
struct ModReportRow: View {
    @ObservedObject var model: AppModel
    let report: ModReport
    let refresh: () -> Void
    @State private var note = ""
    @State private var pending: String?
    @State private var busy = false
    private let actions: [(String,String)] = [("review","Mark reviewing"),("hide","Hide post"),("remove","Remove post"),("warn","Warn user"),("suspend","Suspend account"),("dismiss","Dismiss report")]
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text(ReportCategory.title(for: report.category)).bold()
                if ["open", "reviewing"].contains(report.status) && ReportCategory(rawValue: report.category)?.priorityReview == true {
                    Text("Priority review").font(.caption.bold()).foregroundStyle(.orange)
                }
                Spacer()
                Text(report.status.capitalized).font(.caption).foregroundStyle(GiverColors.muted)
            }
            Text((report.target_type?.capitalized ?? "Member")+" report"+(report.target_handle.map { " · target @"+$0 } ?? "")).font(.caption).foregroundStyle(GiverColors.muted)
            if let date = parsePostDate(report.created_at) { Text(date.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(GiverColors.muted) }
            DisclosureGroup("Reporter (staff only)") { Text("@"+report.reporter_handle) }.font(.caption).foregroundStyle(GiverColors.muted)
            if let evidence = report.message_evidence { Text("Reported direct message").font(.caption.bold()); Text(evidence) }
            else if let body = report.post_body { Text(body) }
            if let mediaID = report.media_id, report.post_removed != true {
                if report.media_mime == "video/mp4" { VideoAttachment(api:model.api, id:mediaID, reportID:report.id) }
                else { PhotoAttachment(api:model.api, id:mediaID, reportID:report.id) }
            }
            if report.post_removed != true {
                ForEach(report.extra_photo_ids ?? [], id: \.self) { id in
                    PhotoAttachment(api: model.api, id: id, reportID: report.id)
                }
            }
            if let flags = report.pii_flags, !flags.isEmpty { Text("PII flags: "+flags.joined(separator:", ")).font(.caption).foregroundStyle(.orange) }
            if !report.details.isEmpty { Text("Details: "+report.details).font(.subheadline) }
            if let outcome = report.outcome {
                Text("Outcome: "+outcome).font(.caption)
                if let date = parsePostDate(report.resolved_at) { Text("Closed: "+date.formatted(date:.abbreviated,time:.shortened)).font(.caption) }
                if let reason = report.moderator_note, reason != outcome { Text("Reason: "+reason).font(.caption) }
            }
            if report.status == "open" || report.status == "reviewing" {
                TextField("Written reason (required for warnings, suspensions and dismissals)", text: $note, axis: .vertical)
                    .textFieldStyle(.roundedBorder).lineLimit(2...5)
                Text("The reason may be shown to the reporter or affected account. Do not include private details.").font(.caption).foregroundStyle(GiverColors.muted)
                Menu("Choose moderation action") {
                    ForEach(actions.indices, id: \.self) { index in
                        let action = actions[index]
                        if (action.0 != "hide" && action.0 != "remove") || report.post_id != nil {
                            Button(action.1) { pending = action.0 }
                                 .disabled((["warn","suspend","dismiss"].contains(action.0) && note.trimmingCharacters(in:.whitespacesAndNewlines).count < 4) || (["warn","suspend"].contains(action.0) && report.target_handle == nil) || (action.0 == "review" && report.status == "reviewing"))
                        }
                    }
                }.disabled(busy || note.count > 500)
            }
        }.padding(16)
        .confirmationDialog("Confirm moderation action", isPresented: Binding(get:{pending != nil},set:{if !$0 { pending = nil }}), presenting: pending) { action in
            Button(actions.first(where:{$0.0 == action})?.1 ?? "Confirm", role: ["remove","suspend"].contains(action) ? .destructive : nil) {
                busy = true
                Task {
                    defer { busy = false }
                    do { try await model.api.moderate(report.id, action:action, note:note); refresh() }
                    catch { model.present(error); refresh() }
                }
            }
        } message: { _ in Text("This action affects the reported account or post. Review the evidence before confirming.") }
    }
}
struct ContextReviewScreen: View {
    @ObservedObject var model: AppModel
    @State private var status = "pending"
    @State private var page = 1
    @State private var queue: ReviewQueue?
    @State private var target: ReviewNote?
    @State private var action = ""
    @State private var busy = false
    var body: some View {
        ScrollView {
            LazyVStack(alignment:.leading, spacing: 10) {
                Picker("Review queue", selection: $status) { Text("Pending").tag("pending"); Text("Published").tag("published") }
                    .pickerStyle(.segmented).onChange(of:status) { _,_ in page = 1 }.padding()
                Text("Check that a public source supports the note and that the note adds useful context without personal information.").font(.caption).padding(.horizontal)
                if let queue {
                    if queue.notes.isEmpty { Text("No notes here yet.").padding() }
                    ForEach(queue.notes) { item in
                        VStack(alignment:.leading, spacing:8) {
                            Text("Post by @"+item.post_handle).font(.subheadline.bold())
                            Text(item.post_body.isEmpty ? "Media post" : item.post_body)
                            Text("Context Note").font(.caption.bold())
                            Text(item.body)
                            if let source = URL(string:item.source_url), source.scheme == "https", source.host != nil {
                                Link("Check source",destination:source)
                            }
                            if item.conflict { Text("Another moderator must review this note.").font(.caption).foregroundStyle(GiverColors.muted) }
                            else if item.status == "pending" {
                                HStack {
                                    Button("Publish") { target = item; action = "publish" }.disabled(busy)
                                    Button("Decline") { target = item; action = "decline" }.disabled(busy)
                                }
                            } else { Button("Withdraw") { target = item; action = "withdraw" }.disabled(busy) }
                        }.padding(16)
                        Divider()
                    }
                    HStack {
                        Button("Previous") { page -= 1 }.disabled(page <= 1)
                        Spacer()
                        Text("Page \(page)").font(.caption)
                        Spacer()
                        Button("Next") { page += 1 }.disabled(!queue.hasMore)
                    }.padding()
                } else { ProgressView().padding() }
            }
        }.task(id:status+String(page)) { await load() }.refreshable { await load() }
        .confirmationDialog("Confirm note review?", isPresented:Binding(get:{target != nil},set:{if !$0 {target = nil}}),presenting:target) { item in
            Button(action.capitalized) {
                busy = true; let selected = action
                Task {
                    defer { busy = false }
                    do { try await model.api.reviewNote(item.id,action:selected); await load() }
                    catch { model.present(error) }
                }
            }
        }
    }
    private func load() async {
        queue = nil
        let requested = status, selectedPage = page
        do {
            let result = try await model.api.contextReview(status:requested,page:selectedPage)
            if !Task.isCancelled && status == requested && page == selectedPage { queue = result }
        } catch { model.present(error) }
    }
}

private struct AdminFilter: Equatable {
    var query = ""
    var status = "all"
    var page = 1
}
private struct AdminAction: Identifiable {
    enum Kind: Equatable { case suspend, unsuspend, grantModerator, revokeModerator }
    let kind: Kind
    let handle: String
    var id: String { title + handle }
    var title: String {
        switch kind {
        case .suspend: return "Suspend"
        case .unsuspend: return "Unsuspend"
        case .grantModerator: return "Grant moderator access"
        case .revokeModerator: return "Revoke moderator access"
        }
    }
    var destructive: Bool { kind == .suspend || kind == .revokeModerator }
    var detail: String {
        switch kind {
        case .suspend: return "This signs @\(handle) out and prevents access until you unsuspend the account."
        case .unsuspend: return "This restores access for @\(handle)."
        case .grantModerator: return "This allows @\(handle) to review reports and context notes. Owner access stays separate."
        case .revokeModerator: return "This removes moderator tools from @\(handle)."
        }
    }
}
struct AdminScreen: View {
    @ObservedObject var model: AppModel
    @State private var overview: AdminOverview?
    @State private var members: AdminMembers?
    @State private var moderators: [AdminModerator] = []
    @State private var query = ""
    @State private var filter = AdminFilter()
    @State private var moderatorHandle = ""
    @State private var pending: AdminAction?
    @State private var busy = false
    @State private var loading = true
    @State private var denied = false
    @State private var errorText: String?
    private var exactHandle: String {
        let value = moderatorHandle.trimmingCharacters(in: .whitespacesAndNewlines)
        return value.hasPrefix("@") ? String(value.dropFirst()) : value
    }
    private var canGrant: Bool {
        exactHandle != model.member?.handle && exactHandle.range(of: "^[a-z0-9._]{3,20}$", options: .regularExpression) != nil
    }
    var body: some View {
        Group {
            if model.member?.isAdmin == true && !denied {
                Form {
                    Section {
                        Text("Your dashboard shows public profile details and totals only. Email addresses, device information and private activity stay hidden.")
                            .font(.footnote).foregroundStyle(.secondary)
                        if loading { ProgressView("Updating Admin…") }
                        if let errorText { Text(errorText).foregroundStyle(.red); Button("Try again") { Task { await load() } }.disabled(busy) }
                    }
                    if let overview { stats(overview.stats); signups(overview.dailySignups) }
                    moderatorSection
                    memberSection
                    if let overview { reportSection(overview.reports) }
                }.refreshable { await load() }
            } else {
                ContentUnavailableView("Owner access required", systemImage:"lock.shield")
            }
        }
        .navigationTitle("Admin").navigationBarTitleDisplayMode(.inline)
        .task(id: filter) { await load() }
        .confirmationDialog("Confirm account change", isPresented: Binding(get:{ pending != nil }, set:{ if !$0 { pending = nil } }), titleVisibility: .visible, presenting: pending) { action in
            Button(action.title + " @" + action.handle, role: action.destructive ? .destructive : nil) {
                busy = true
                Task { await perform(action) }
            }
            Button("Cancel", role: .cancel) { }
        } message: { action in Text(action.detail) }
    }
    private func stats(_ stats: AdminStats) -> some View {
        Section("Giv’er at a glance") {
            LabeledContent("Members", value: String(stats.totalMembers))
            LabeledContent("New in 24 hours", value: String(stats.signups24h))
            LabeledContent("New in 7 days", value: String(stats.signups7d))
            LabeledContent("New in 30 days", value: String(stats.signups30d))
            LabeledContent("Posts", value: String(stats.totalPosts))
            LabeledContent("Open reports", value: String(stats.openReports))
        }
    }
    private func signups(_ items: [AdminSignup]) -> some View {
        Section("Daily signups · last 14 days") {
            let peak = max(1, items.map(\.signups).max() ?? 1)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(items) { item in
                    VStack(spacing: 4) {
                        Text(String(item.signups)).font(.caption2).minimumScaleFactor(0.5).lineLimit(1)
                        RoundedRectangle(cornerRadius: 3).fill(GiverColors.accent).frame(height: max(3, CGFloat(item.signups) / CGFloat(peak) * 70))
                        Text(String(item.day.suffix(2))).font(.system(size: 8))
                    }.frame(maxWidth: .infinity)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel("\(item.day), \(item.signups) signups")
                }
            }.padding(.vertical, 6)
        }
    }
    private var moderatorSection: some View {
        Section("Moderator access") {
            TextField("Exact @handle", text: $moderatorHandle).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button("Grant moderator access") { pending = AdminAction(kind: .grantModerator, handle: exactHandle) }.disabled(!canGrant || busy || loading)
            if !loading && moderators.isEmpty { Text("No moderators.").foregroundStyle(.secondary) }
            ForEach(moderators) { moderator in
                HStack {
                    VStack(alignment: .leading) {
                        Text("@" + moderator.handle)
                        if moderator.suspended { Text("Suspended").font(.caption).foregroundStyle(.secondary) }
                    }
                    Spacer()
                    if moderator.handle != model.member?.handle {
                        Button("Revoke", role:.destructive) { pending = AdminAction(kind:.revokeModerator,handle:moderator.handle) }.buttonStyle(.borderless).disabled(busy || loading)
                    }
                }
            }
        }
    }
    private var memberSection: some View {
        Section("Recent members") {
            TextField("Search handle or display name", text:$query).autocorrectionDisabled().onSubmit(search)
            Button("Search", action:search).disabled(busy || loading)
            Picker("Accounts", selection: Binding(get:{filter.status},set:{value in filter = AdminFilter(query:filter.query,status:value,page:1)})) {
                Text("All").tag("all"); Text("Active").tag("active"); Text("Suspended").tag("suspended")
            }.pickerStyle(.segmented).disabled(busy || loading)
            if let members {
                if members.members.isEmpty { Text("No members match.").foregroundStyle(.secondary) }
                ForEach(members.members) { member in
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(spacing: 8) {
                            MemberAvatar(api:model.api,name:member.displayName,path:member.avatarUrl,color:member.avatarColor,size:36)
                            VStack(alignment:.leading) {
                                Text(member.displayName).bold(); Text("@"+member.handle).font(.caption).foregroundStyle(.secondary)
                            }
                            Spacer()
                            Text(member.status.capitalized).font(.caption).foregroundStyle(.secondary)
                        }
                        Text("Joined \(formattedDate(member.joinedAt)) · \(member.postCount) posts").font(.caption).foregroundStyle(.secondary)
                        if member.isSelf { Text("You").font(.caption).foregroundStyle(.secondary) }
                        else {
                            let suspended = member.status == "suspended"
                            Button(suspended ? "Unsuspend" : "Suspend", role: suspended ? nil : .destructive) {
                                pending = AdminAction(kind: suspended ? .unsuspend : .suspend, handle:member.handle)
                            }.buttonStyle(.borderless).disabled(busy || loading)
                        }
                    }
                }
                if members.pageSize > 0 && members.total > members.pageSize {
                    let count = max(1, Int(ceil(Double(members.total)/Double(members.pageSize))))
                    HStack {
                        Button("Previous") { filter.page -= 1 }.disabled(busy || loading || filter.page <= 1)
                        Spacer(); Text("Page \(filter.page) of \(count)").font(.caption); Spacer()
                        Button("Next") { filter.page += 1 }.disabled(busy || loading || filter.page >= count)
                    }.buttonStyle(.borderless)
                }
            }
        }
    }
    private func reportSection(_ reports: [AdminReport]) -> some View {
        Section("Moderation queue") {
            NavigationLink { ModerationScreen(model:model, showAdminLink:false) } label: { Label("Review reports and context notes", systemImage:"checkmark.shield") }
            if reports.isEmpty { Text("No open reports.").foregroundStyle(.secondary) }
            ForEach(reports) { report in
                VStack(alignment:.leading,spacing:4) {
                    Text(ReportCategory.title(for: report.category)).bold()
                    Text("\(report.targetType.capitalized) report · \(report.status.capitalized)").font(.caption)
                    Text("From @\(report.reporterHandle)" + (report.targetHandle.map { " · for @"+$0 } ?? "")).font(.caption).foregroundStyle(.secondary)
                    Text(formattedDate(report.createdAt)).font(.caption).foregroundStyle(.secondary)
                    if let target = report.targetHandle, target != model.member?.handle {
                        Button("Suspend @"+target, role:.destructive) { pending = AdminAction(kind:.suspend,handle:target) }.buttonStyle(.borderless).disabled(busy || loading)
                    }
                }
            }
        }
    }
    private func formattedDate(_ raw: String) -> String { parsePostDate(raw)?.formatted(date: .abbreviated, time: .omitted) ?? raw }
    private func search() {
        let requested = AdminFilter(query:String(query.trimmingCharacters(in:.whitespacesAndNewlines).prefix(50)),status:filter.status,page:1)
        if requested == filter { Task { await load() } } else { filter = requested }
    }
    private func load() async {
        guard model.member?.isAdmin == true else { return }
        let request = filter
        loading = true; errorText = nil
        defer { if request == filter { loading = false } }
        do {
            let viewer = try await model.api.viewer()
            guard !Task.isCancelled else { return }
            model.member = viewer
            guard viewer?.isAdmin == true else { clear(); return }
            async let nextOverview = model.api.adminOverview()
            async let nextMembers = model.api.adminMembers(query:request.query,status:request.status,page:request.page)
            async let nextModerators = model.api.adminModerators()
            let (overviewValue, membersValue, moderatorsValue) = try await (nextOverview, nextMembers, nextModerators)
            guard !Task.isCancelled && request == filter else { return }
            overview = overviewValue; members = membersValue; moderators = moderatorsValue
        } catch { if !Task.isCancelled && request == filter { handleError(error) } }
    }
    private func perform(_ action: AdminAction) async {
        defer { busy = false }
        guard model.member?.isAdmin == true && !denied, action.handle != model.member?.handle else { return }
        do {
            let viewer = try await model.api.viewer()
            model.member = viewer
            guard viewer?.isAdmin == true, action.handle != viewer?.handle else { clear(); return }
            switch action.kind {
            case .suspend: try await model.api.adminSetSuspended(action.handle,suspended:true)
            case .unsuspend: try await model.api.adminSetSuspended(action.handle,suspended:false)
            case .grantModerator: try await model.api.adminSetModerator(action.handle,grant:true); moderatorHandle = ""
            case .revokeModerator: try await model.api.adminSetModerator(action.handle,grant:false)
            }
            await load()
        } catch { handleError(error) }
    }
    private func clear() { overview = nil; members = nil; moderators = []; denied = true }
    private func handleError(_ error: Error) {
        if let apiError = error as? APIError, [401,403].contains(apiError.status) { clear(); model.present(error) }
        else { errorText = error.localizedDescription }
    }
}

struct AccountScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var waiting = false
    @State private var showDelete = false

    var body: some View {
        Form {
            Section("Signed in") {
                NavigationLink {
                    ProfileScreen(model: model, member: member)
                } label: {
                    VStack(alignment: .leading) {
                        HStack(spacing: 4) { Text(member.displayName).font(.headline); FounderBadge(earned: member.founderBadge) }
                        Text("@\(member.handle)").foregroundStyle(.secondary)
                    }
                }
            }
            // Keep account deletion discoverable without scrolling through all
            // privacy preferences. This row only opens the protected confirmation.
            Section("Account data") {
                Button(role: .destructive) { showDelete = true } label: {
                    Text("Delete account")
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .accessibilityIdentifier("account-deletion-open")
                .accessibilityHint("Opens password confirmation. No account is deleted yet.")
                .disabled(waiting)
                Text("Requires your current password and a separate confirmation.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            if model.member?.isAdmin == true {
                Section("Owner tools") {
                    NavigationLink { AdminScreen(model: model) } label: { Label("Admin", systemImage: "shield.lefthalf.filled") }
                }
            }
            Section {
                Button(waiting ? "Signing out…" : "Sign out", role: .destructive) {
                    waiting = true
                    Task {
                        defer { waiting = false }
                        do { NativePushCoordinator.shared.beginSignOut(member.id); try await model.api.signOut(); model.member = nil }
                        catch { model.present(error) }
                    }
                }.disabled(waiting)
            }
            Section("Push notifications") {
                NavigationLink { PushSettingsScreen(model: model, member: member) } label: {
                    Label("Notification preferences", systemImage: "bell.badge")
                }
            }
            NativePrivacyPreferencesPanel(model:model,member:member)
            Section("External videos") {
                if #available(iOS 18.0, *) {
                    Toggle("Always show external videos", isOn: Binding(
                        get: { model.socialVideoConsent },
                        set: { model.setSocialVideoConsent($0) }
                    ))
                    Text("Off by default. This preference covers Facebook and Instagram only. Players load when visible, and videos still require a tap to play. Meta may receive your IP address and playback activity. This preference is only for your account on this device.")
                        .font(.caption).foregroundStyle(GiverColors.muted)
                    Toggle("Always show TikTok videos", isOn: Binding(
                        get: { model.tikTokVideoConsent },
                        set: { model.setTikTokVideoConsent($0) }
                    ))
                    Text("TikTok is off by default and requires a separate choice. Its player loads when visible if you enable it; play requires a tap. TikTok may receive your IP address and playback activity.")
                        .font(.caption).foregroundStyle(GiverColors.muted)
                } else {
                    Text("Load individual Facebook, Instagram and TikTok players by tapping Load on a post. The selected provider may receive your IP address and playback activity.")
                        .font(.caption).foregroundStyle(GiverColors.muted)
                }
                Link("Meta privacy policy", destination: URL(string: "https://www.facebook.com/privacy/policy/")!)
                Link("TikTok privacy policy", destination: URL(string: "https://www.tiktok.com/legal/page/row/privacy-policy/en")!)
            }
            Section("Privacy & community") {
                Link("Privacy & Safety Charter", destination: URL(string: "https://joingiver.ca/charter")!)
                Link("Contact Giv’er support", destination: URL(string: "mailto:wreil76@gmail.com")!)
                NavigationLink("Send feedback or report an app bug") { FeedbackScreen() }
            }
        }.navigationTitle("Privacy & Security")
            .sheet(isPresented: $showDelete) { DeleteAccountScreen(model: model, member: member) }
    }
}


private struct NativePrivacyPreferencesPanel: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var original: OwnPrivacyPreferences?
    @State private var draft: OwnPrivacyPreferences?
    @State private var requests: [PendingFollowRequest]?
    @State private var busy = false
    @State private var loading = false
    @State private var notice: String?
    @State private var requestNotice: String?
    @State private var loadedAccount: String?
    private var eligible: Bool { model.member?.id == member.id && model.member?.agePolicy?.restricted != true }
    var body: some View {
        Group {
        Section("Account privacy") {
            if let current = draft {
                let value = Binding(get:{draft ?? current},set:{draft = $0})
                Picker("Account visibility",selection:value.visibility) {
                    Text("Public").tag("public")
                    Text("Approved followers only").tag("approved")
                }.accessibilityIdentifier("privacy-visibility")
                Toggle("Hide Crew and Crowd lists",isOn:Binding(
                    get:{draft?.hideFollowLists ?? current.hideFollowLists},set:{draft?.hideFollowLists = $0}))
                    .accessibilityIdentifier("privacy-hide-follow-lists")
                Toggle("Opt out of public search indexing",isOn:Binding(
                    get:{!(draft ?? current).searchIndexable},set:{v in draft?.searchIndexable = !v}))
                Picker("Who can mention you",selection:value.mentionPolicy) {
                    Text("Everyone").tag("everyone")
                    Text("People I follow").tag("following")
                    Text("Mentioned only").tag("mentioned")
                }
                Picker("Default reply control",selection:value.replyPolicy) {
                    Text("Everyone").tag("everyone")
                    Text("People I follow").tag("following")
                    Text("Mentioned only").tag("mentioned")
                }
                Picker("Who can send you messages",selection:value.dmPolicy) {
                    Text("Everyone").tag("everyone")
                    Text("People I follow").tag("following")
                    Text("Off").tag("off")
                }
                Text("Off stops all new incoming messages, including replies in existing chats. You can still read past messages.").font(.caption).foregroundStyle(GiverColors.muted)
                Button(busy ? "Saving…" : "Save privacy settings") { save() }
                    .accessibilityIdentifier("save-privacy-settings").disabled(busy || !eligible || original == draft)
                if let notice { Text(notice).font(.caption).foregroundStyle(GiverColors.muted) }
            } else if loading { ProgressView("Loading account privacy…") }
            else { Text(notice ?? "Privacy preferences are unavailable.").font(.caption) }
            Button("Reload privacy settings") { Task { await load() } }.disabled(loading || busy)
        }.disabled(!eligible || busy)
        Section("Follow requests") {
            if let requestNotice {
                Text(requestNotice).font(.caption).foregroundStyle(GiverColors.muted)
                    .accessibilityIdentifier("follow-request-result")
            }
            if let requests {
                if requests.isEmpty { Text("No pending follow requests.").font(.caption).foregroundStyle(GiverColors.muted) }
                ForEach(requests) { request in
                    VStack(alignment:.leading,spacing:6) {
                        Text(request.displayName).font(.subheadline.bold())
                        Text("@" + request.handle).font(.caption).foregroundStyle(GiverColors.muted)
                        HStack {
                            Button("Approve") { resolve(request,approve:true) }.buttonStyle(.borderedProminent)
                                .accessibilityIdentifier("approve-follow-request-" + request.handle)
                            Button("Deny",role:.destructive) { resolve(request,approve:false) }.buttonStyle(.bordered)
                                .accessibilityIdentifier("deny-follow-request-" + request.handle)
                        }
                    }
                }
            } else if loading { ProgressView("Loading follow requests…") }
            else { Text("Follow requests are unavailable.").font(.caption) }
            Button("Refresh follow requests") { Task { await loadRequests() } }.disabled(loading || busy)
        }.disabled(!eligible || busy)
        }
        .task(id:member.id) {
            guard loadedAccount != member.id else { return }
            loadedAccount = member.id
            await load()
        }
        .onChange(of:eligible) { _,value in
            if !value { original = nil; draft = nil; requests = nil; notice = nil; requestNotice = nil; loadedAccount = nil }
        }
    }
    private func load() async {
        guard eligible, !busy, !loading else { return }
        loading = true; notice = nil; original = nil; draft = nil
        defer { loading = false }
        do {
            let value = try await model.api.ownPrivacyPreferences(member.id)
            guard eligible, !Task.isCancelled else { return }
            original = value; draft = value
        } catch { if eligible, !Task.isCancelled { notice = error.localizedDescription } }
        await loadRequests()
    }
    private func loadRequests() async {
        guard eligible, !busy else { return }
        requestNotice = nil
        do {
            let results = try await model.api.pendingFollowRequests(member.id)
            guard eligible, !Task.isCancelled else { return }
            requests = results
        } catch { if eligible, !Task.isCancelled { requests = nil; requestNotice = error.localizedDescription } }
    }
    private func save() {
        guard eligible, !busy, let original, let draft, original != draft, draft.valid else { return }
        busy = true; notice = nil
        Task {
            defer { busy = false }
            do {
                let updated = try await model.api.updateOwnPrivacy(member.id,original:original,updated:draft)
                guard eligible, !Task.isCancelled else { return }
                model.member = updated; self.original = draft; notice = "Privacy settings saved."
            } catch { if eligible, !Task.isCancelled { notice = error.localizedDescription } }
        }
    }
    private func resolve(_ request: PendingFollowRequest, approve: Bool) {
        guard eligible, !busy, requests?.contains(where:{$0.handle == request.handle}) == true else { return }
        busy = true; requestNotice = nil
        Task {
            defer { busy = false }
            do {
                try await model.api.resolveFollowRequest(member.id,handle:request.handle,approve:approve)
                guard eligible, !Task.isCancelled else { return }
                requests?.removeAll { $0.handle == request.handle }
                let result = approve ? "Follow request approved." : "Follow request denied."
                requestNotice = result
                UIAccessibility.post(notification:.announcement,argument:result)
            } catch { if eligible, !Task.isCancelled { requestNotice = error.localizedDescription } }
        }
    }
}
struct ProfileScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var data: ProfileResponse?
    @State private var failed = false
    @State private var mode = "posts"
    @State private var busy = false
    @State private var editingProfile = false
    @State private var confirmProfileBlock = false
    @State private var profileReport: ReportTarget?
    @Environment(\.dismiss) private var dismiss
    @State private var loadID = UUID()
    private var currentName: String { data?.profile.displayName ?? (model.member?.id == member.id ? model.member?.displayName ?? member.displayName : member.displayName) }
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ZStack(alignment: .bottomLeading) {
                    VStack(spacing: 0) {
                        Rectangle().fill(GiverColors.soft).frame(height: 100)
                        Color.clear.frame(height: 36)
                    }
                    MemberAvatar(api: model.api, name: currentName,
                                 path: data == nil ? member.avatarUrl : data?.profile.avatarUrl,
                                 color: data?.profile.avatarColor ?? member.avatarColor, size: 72,
                                 enlargeProfile: data?.profile.canView == true ? member.handle : nil)
                        .id(data?.profile.avatarUrl ?? (data == nil ? member.avatarUrl : nil))
                        .overlay(Circle().stroke(GiverColors.bg, lineWidth: 4).allowsHitTesting(false))
                        .padding(.leading, 16)
                }
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 6) {
                        Text(currentName).font(.system(.title2, design: .serif).bold())
                        FounderBadge(earned: data?.profile.founderBadge)
                    }
                    Text("@"+member.handle).foregroundStyle(GiverColors.muted)
                    if let profile = data?.profile {
                        if !profile.bio.isEmpty { Text(profile.bio) }
                        if let province = profile.province { Text(province).font(.caption).foregroundStyle(GiverColors.muted) }
                        if let crew = profile.following, let crowd = profile.followers {
                            HStack(spacing: 12) {
                                NavigationLink {
                                    AnyView(FollowListScreen(model: model, owner: member, direction: .following))
                                } label: {
                                    Label("\(crew) Crew", systemImage: "chevron.right").labelStyle(.titleAndIcon).bold()
                                }.accessibilityHint("Show people this member follows")
                                NavigationLink {
                                    AnyView(FollowListScreen(model: model, owner: member, direction: .followers))
                                } label: {
                                    Label("\(crowd) Crowd", systemImage: "chevron.right").labelStyle(.titleAndIcon).bold()
                                }.accessibilityHint("Show people who follow this member")
                            }.font(.subheadline).foregroundStyle(GiverColors.accent)
                        }
                        if profile.isEditableBy(model.member, selectedMemberID: member.id) {
                            Button { editingProfile = true } label: {
                                Label("Edit Profile", systemImage: "pencil")
                                    .font(.subheadline.bold())
                                    .padding(.horizontal, 18).padding(.vertical, 12)
                                    .foregroundStyle(.white)
                                    .background(GiverColors.accent, in: Capsule())
                            }.buttonStyle(.plain).accessibilityIdentifier("editOwnProfile")
                        } else if model.member?.id != member.id {
                            HStack {
                                Button {
                                    busy = true
                                    Task {
                                        defer { busy = false }
                                        do { _ = try await model.api.follow(member.handle, follow: profile.followStatus == nil); await load() }
                                        catch { model.present(error) }
                                    }
                                } label: {
                                    GiverPill(title: profile.followStatus == "accepted" ? "Following" : profile.followStatus == "pending" ? "Requested" : "Follow", selected: profile.followStatus == nil)
                                }.buttonStyle(.plain).disabled(busy)
                                NavigationLink {
                                    ConversationScreen(model: model, handle: member.handle, didRead: {})
                                } label: { GiverPill(title: "Message", selected: false) }.buttonStyle(.plain)
                            }

                            if profile.followStatus == "accepted" && profile.canView && profile.muted != true && profile.radar != nil {
                                Button {
                                    let enabled = profile.radar != true
                                    busy = true
                                    Task {
                                        defer { busy = false }
                                        do { try await model.api.setRadar(member.handle, enabled: enabled); await load() }
                                        catch { model.present(error) }
                                    }
                                } label: {
                                    Label(profile.radar == true ? "On my radar" : "Radar", systemImage: "scope")
                                        .font(.subheadline.bold())
                                        .foregroundStyle(profile.radar == true ? GiverColors.accent : Color.secondary)
                                }.disabled(busy)
                                    .accessibilityLabel(profile.radar == true ? "Turn off new post alerts" : "Turn on new post alerts")
                                if profile.radar == true, let me = model.member {
                                    NavigationLink { PushSettingsScreen(model: model, member: me) } label: {
                                        Text("Turn on Radar phone alerts").font(.footnote)
                                    }
                                }
                            }
                            Button {
                                let next = profile.muted != true
                                busy = true
                                Task {
                                    defer { busy = false }
                                    do { try await model.setMuted(member, muted: next); await load() }
                                    catch { model.present(error) }
                                }
                            } label: {
                                Label(profile.muted == true ? "Unmute account" : "Mute account",
                                      systemImage: profile.muted == true ? "speaker.wave.2" : "speaker.slash")
                            }.disabled(busy)
                            HStack {
                                Button("Hard block",role:.destructive) { confirmProfileBlock = true }
                                    .disabled(busy).accessibilityIdentifier("profile-hard-block")
                                if profile.canView {
                                    Button("Report account") { profileReport = ReportTarget(profile:member) }
                                        .disabled(busy).accessibilityIdentifier("profile-report-account")
                                }
                            }.font(.subheadline)
                            Text(profile.muted == true ? "Muted accounts are hidden from your Home feeds." : "Mute hides this account from your Home feeds without blocking them.")
                                .font(.caption).foregroundStyle(GiverColors.muted)
                        }
                        if !profile.canView { Label("Posts are private", systemImage: "lock").foregroundStyle(GiverColors.muted) }
                    } else if failed { Button("Try again") { Task { await load() } } }
                    else { ProgressView("Loading profile…") }
                }.padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 16)
                if let data, data.profile.canView {
                    HStack {
                        ForEach(["posts", "replies", "media"], id: \.self) { value in
                            Button { mode = value } label: { GiverPill(title: value.capitalized, selected: mode == value) }
                        }
                    }.buttonStyle(.plain).padding(.horizontal, 16).padding(.bottom, 12)
                    Divider()
                    if data.posts.isEmpty { Text("Nothing here yet.").padding(16).foregroundStyle(GiverColors.muted) }
                    if let viewer = model.member {
                        ForEach(data.posts.filter { !model.deletedPostIDs.contains($0.id) }) { post in
                            profilePost(post,profile:data.profile,viewer:viewer)
                        }
                    }
                }
            }
        }.background(GiverColors.bg).navigationTitle("Profile").navigationBarTitleDisplayMode(.inline)
            .task(id: mode) { await load() }.refreshable { await load() }
            .onChange(of: model.deletedPostIDs) { _, _ in Task { await load() } }
            .confirmationDialog("Hard block @" + member.handle + "?",isPresented:$confirmProfileBlock,titleVisibility:.visible) {
                Button("Block account",role:.destructive) {
                    busy = true
                    Task {
                        defer { busy = false }
                        do { try await model.blockVisibleProfile(member); data = nil; dismiss() }
                        catch { model.present(error) }
                    }
                }.accessibilityIdentifier("confirm-profile-block")
                Button("Cancel",role:.cancel) {}
            } message: { Text("Blocking ends contact with this account and removes follow connections. The profile will no longer be available.") }
            .sheet(item:$profileReport) { ReportScreen(model:model,target:$0) }
            .sheet(isPresented: $editingProfile, onDismiss: { Task { await load() } }) {
                if let profile = data?.profile, profile.isEditableBy(model.member, selectedMemberID: member.id) {
                    ProfileEditor(model: model, profile: profile, ownerID: member.id)
                }
            }
    }
    @ViewBuilder private func profilePost(_ post: Post, profile: Profile, viewer: Member) -> some View {
        if mode == "posts", post.replyToId == nil, post.hidden != true, post.removed != true {
            let pinned = profile.pinnedPostId == post.id
            let canPin = profile.pinning == true && post.author.id == viewer.id && viewer.id == member.id
            if pinned || canPin {
                HStack {
                    if pinned { Label("Pinned post",systemImage:"pin.fill").font(.caption.bold()).foregroundStyle(GiverColors.muted) }
                    Spacer()
                    if canPin {
                        Button(pinned ? "Unpin from profile" : "Pin to profile") {
                            busy = true
                            Task {
                                defer { busy = false }
                                do { try await model.api.setPinnedPost(post.id,pinned:!pinned); await load() }
                                catch { model.present(error) }
                            }
                        }.font(.subheadline).disabled(busy)
                    }
                }.padding(.horizontal,16).padding(.vertical,6)
            }
        }
        PostTile(model:model,member:viewer,post:post,didBlock:{ _ in Task { await load() } })
        Divider()
    }
    private func load() async {
        failed = false; let requested = mode
        let requestID = UUID(); loadID = requestID
        let viewerID = model.member?.id
        do {
            let response = try await model.api.profile(member.handle, tab: requested)
            guard !Task.isCancelled, requested == mode, loadID == requestID, model.member?.id == viewerID else { return }
            data = response
        } catch {
            if !Task.isCancelled, loadID == requestID, model.member?.id == viewerID {
                data = nil; failed = true; model.present(error)
            }
        }
    }
}

struct ProfileEditor: View {
    @ObservedObject var model: AppModel
    let profile: Profile
    let ownerID: String
    @Environment(\.dismiss) private var dismiss
    @State private var draft: ProfileDetailsInput
    @State private var saved: ProfileDetailsInput
    @FocusState private var displayNameFocused: Bool
    @State private var selection: PhotosPickerItem?
    @State private var preparedImage: UIImage?
    @State private var preparedBytes: Data?
    @State private var removePhoto = false
    @State private var preparing = false
    @State private var saving = false
    @State private var requiresRefresh = false
    @State private var errorText: String?

    init(model: AppModel, profile: Profile, ownerID: String) {
        self.model = model
        self.profile = profile
        self.ownerID = ownerID
        let initial = ProfileDetailsInput(displayName: profile.displayName, bio: profile.bio, location: profile.province ?? "")
        _draft = State(initialValue: initial)
        _saved = State(initialValue: initial)
    }
    private var changed: Bool { draft.normalized() != saved.normalized() || preparedBytes != nil || removePhoto }
    private var canSave: Bool {
        changed && draft.problem == nil && !saving && !preparing && !requiresRefresh &&
        (selection == nil || preparedBytes != nil) && profile.isEditableBy(model.member, selectedMemberID: ownerID)
    }
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 16) {
                        if let preparedImage {
                            Image(uiImage: preparedImage).resizable().scaledToFill().frame(width: 76, height: 76)
                                .clipShape(Circle()).accessibilityLabel("Selected profile picture")
                        } else {
                            MemberAvatar(api: model.api, name: draft.displayName, path: removePhoto ? nil : profile.avatarUrl,
                                         color: profile.avatarColor, size: 76)
                                .id(removePhoto ? "removed" : profile.avatarUrl ?? "initials")
                        }
                        VStack(alignment: .leading, spacing: 10) {
                            PhotosPicker(selection: $selection, matching: .images) {
                                Label("Choose photo", systemImage: "photo.on.rectangle")
                            }.accessibilityIdentifier("chooseProfilePhoto")
                            if preparedBytes != nil || selection != nil || removePhoto {
                                Button("Undo photo change") {
                                    selection = nil; preparedImage = nil; preparedBytes = nil; removePhoto = false; preparing = false
                                    errorText = nil
                                }
                            } else if profile.avatarUrl != nil {
                                Button("Remove photo", role: .destructive) {
                                    removePhoto = true; errorText = nil
                                }
                            }
                        }
                    }
                    if preparing { ProgressView("Preparing photo…") }
                } header: { Text("Profile picture") }
                  footer: { Text("Your photo is resized on your device. Location data is not included in the saved image.") }
                Section("Profile details") {
                    HStack(spacing:8) {
                        TextField("Display name", text: $draft.displayName)
                            .textContentType(.nickname).accessibilityIdentifier("profileDisplayName")
                            .focused($displayNameFocused)
                            .frame(minHeight:44)
                        // Clear only this unsaved editable draft. Keep the stable
                        // field and explicitly focus it for the replacement.
                        Button {
                            draft.displayName=""
                            displayNameFocused=true
                        } label: {
                            Image(systemName:"xmark.circle.fill")
                                .font(.system(size:19))
                                .foregroundStyle(.secondary)
                                .frame(width:44,height:44)
                                .contentShape(Rectangle())
                        }.buttonStyle(.plain)
                            .accessibilityIdentifier("clearProfileDisplayName")
                            .accessibilityLabel("Clear display name")
                            .accessibilityHint("Clears the unsaved name field without saving changes")
                            .disabled(draft.displayName.isEmpty)
                    }
                    VStack(alignment: .leading) {
                        Text("Bio").font(.caption).foregroundStyle(.secondary)
                        TextEditor(text: $draft.bio).frame(minHeight: 82).accessibilityLabel("Bio")
                            .accessibilityIdentifier("profileBio")
                        Text("\(draft.bio.utf16.count)/160").font(.caption).foregroundStyle(.secondary)
                    }
                    TextField("Location (optional)", text: $draft.location)
                        .accessibilityIdentifier("profileLocation")
                    Text("Share only a city, region or country if you want to. No GPS is used.")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if let errorText {
                    Section { Text(errorText).foregroundStyle(GiverColors.accent).accessibilityIdentifier("profileSaveError") }
                }
                if let problem = draft.problem {
                    Section { Text(problem).font(.caption).foregroundStyle(.secondary) }
                }
            }.disabled(saving || requiresRefresh)
                .navigationTitle("Edit Profile").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(requiresRefresh ? "Close" : "Cancel") { dismiss() }.disabled(saving)
                    }
                    ToolbarItem(placement: .confirmationAction) {
                        Button(saving ? "Saving…" : "Save") { save() }
                            .disabled(!canSave).accessibilityIdentifier("saveProfileChanges")
                    }
                }
        }
        .interactiveDismissDisabled(saving)
        .task(id: selection) { await preparePhoto(selection) }
    }

    private func preparePhoto(_ item: PhotosPickerItem?) async {
        guard let item else { return }
        preparing = true; preparedBytes = nil; preparedImage = nil; removePhoto = false; errorText = nil
        defer { if !Task.isCancelled, selection == item { preparing = false } }
        do {
            guard let source = try await item.loadTransferable(type: Data.self), !Task.isCancelled,
                  source.count <= 25 * 1024 * 1024,
                  let imageSource = CGImageSourceCreateWithData(source as CFData, nil),
                  let thumbnail = CGImageSourceCreateThumbnailAtIndex(imageSource, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 1024
                  ] as CFDictionary) else {
                throw APIError(status: 400, message: "Choose a readable photo 25 MB or smaller.")
            }
            let image = UIImage(cgImage: thumbnail)
            let side: CGFloat = 512
            let scale = side / min(image.size.width, image.size.height)
            let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
            let format = UIGraphicsImageRendererFormat(); format.scale = 1; format.opaque = true
            let square = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { ctx in
                UIColor.white.setFill(); ctx.fill(CGRect(x: 0, y: 0, width: side, height: side))
                image.draw(in: CGRect(x: (side-size.width)/2, y: (side-size.height)/2, width: size.width, height: size.height))
            }
            // Re-encoding an entirely new rendered bitmap omits original EXIF/GPS data.
            guard let jpeg = square.jpegData(compressionQuality: 0.86), jpeg.count <= 4 * 1024 * 1024 else {
                throw APIError(status: 400, message: "Could not prepare that photo.")
            }
            guard !Task.isCancelled, selection == item else { return }
            preparedImage = square; preparedBytes = jpeg
        } catch {
            if !Task.isCancelled, selection == item { errorText = error.localizedDescription }
        }
    }

    private func save() {
        guard canSave else { return }
        saving = true; errorText = nil
        let details = draft.normalized(), jpeg = preparedBytes, remove = removePhoto
        Task {
            defer { saving = false }
            var textWasSaved = false
            var photoAttempted = false
            do {
                if details != saved.normalized() {
                    try await model.api.updateOwnProfile(ownerID, details: details)
                    saved = details; textWasSaved = true
                }
                if let jpeg {
                    photoAttempted = true
                    try await model.api.uploadOwnProfilePhoto(ownerID, jpeg: jpeg)
                    preparedBytes = nil; preparedImage = nil; selection = nil
                } else if remove {
                    photoAttempted = true
                    try await model.api.removeOwnProfilePhoto(ownerID)
                    removePhoto = false
                }
                guard model.member?.id == ownerID,
                      let fresh = try await model.api.viewer(), fresh.id == ownerID else {
                    throw CancellationError()
                }
                model.member = fresh
                dismiss()
            } catch {
                if (error as? APIError)?.status == 401 { model.present(error); dismiss(); return }
                // Do not automatically upload again after an ambiguous failure;
                // close and reload the profile to check whether it was accepted.
                if photoAttempted || textWasSaved || !(error is APIError) {
                    requiresRefresh = true
                    let prefix = textWasSaved ? "Profile details were saved. " : ""
                    errorText = prefix + error.localizedDescription + " Close and check your profile before trying again."
                    if model.member?.id == ownerID,
                       let fresh = try? await model.api.viewer(), fresh.id == ownerID { model.member = fresh }
                } else {
                    errorText = error.localizedDescription
                }
            }
        }
    }
}

struct FollowListScreen: View {
    @ObservedObject var model: AppModel
    let owner: Member
    @State var direction: FollowListDirection
    @State private var page = 1
    @State private var response: FollowListResponse?
    @State private var unavailable = false
    @State private var failed = false
    @State private var requestID = UUID()

    private var pageKey: String { direction.rawValue + ":" + String(page) }
    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 12) {
                Text("@"+owner.handle).font(.headline).foregroundStyle(GiverColors.muted)
                Picker("Crew and Crowd", selection: Binding(get: { direction }, set: { value in
                    guard direction != value else { return }
                    response = nil; unavailable = false; failed = false; direction = value; page = 1
                })) {
                    ForEach(FollowListDirection.allCases) { value in Text(value.title).tag(value) }
                }.pickerStyle(.segmented)
                Text(direction == .following ? "People this member follows." : "People who follow this member.").font(.subheadline).foregroundStyle(GiverColors.muted)
                if unavailable {
                    Label("This list is unavailable.", systemImage: "lock").foregroundStyle(GiverColors.muted)
                } else if failed {
                    Text("Couldn’t load this list.").foregroundStyle(GiverColors.muted)
                    Button("Try again") { Task { await load() } }
                } else if let response {
                    if response.members.isEmpty {
                        Text(page > 1 ? "No more people to show." : direction.emptyMessage).foregroundStyle(GiverColors.muted)
                    }
                    ForEach(response.members) { person in
                        NavigationLink { AnyView(ProfileScreen(model: model, member: person)) } label: {
                            HStack(spacing: 12) {
                                MemberAvatar(api: model.api, name: person.displayName, path: person.avatarUrl, color: person.avatarColor, size: 44)
                                VStack(alignment: .leading) {
                                    HStack(spacing: 4) {
                                        Text(person.displayName).bold().foregroundStyle(.primary)
                                        FounderBadge(earned: person.founderBadge)
                                    }
                                    Text("@"+person.handle).font(.subheadline).foregroundStyle(GiverColors.muted)
                                }
                                Spacer()
                                Image(systemName: "chevron.right").foregroundStyle(GiverColors.muted)
                            }.padding(.vertical, 8).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                        Divider()
                    }
                    if page > 1 || response.hasNext {
                        HStack {
                            Button("Previous") { self.response = nil; page -= 1 }.disabled(page <= 1)
                            Spacer()
                            Text("Page \(page)").foregroundStyle(GiverColors.muted)
                            Spacer()
                            Button("Next") { self.response = nil; page += 1 }.disabled(!response.hasNext || page >= 1000)
                        }
                    }
                } else {
                    ProgressView("Loading \(direction.title)…")
                }
            }.padding(16)
        }.background(GiverColors.bg)
            .navigationTitle(direction.title).navigationBarTitleDisplayMode(.inline)
            .task(id: pageKey) { await load() }
            .refreshable { await load() }
    }
    @MainActor private func load() async {
        let id = UUID(); requestID = id
        let requestedDirection = direction, requestedPage = page
        response = nil; unavailable = false; failed = false
        do {
            let result = try await model.api.followList(owner.handle, direction: requestedDirection, page: requestedPage)
            guard !Task.isCancelled, requestID == id, direction == requestedDirection, page == requestedPage else { return }
            response = result
        } catch {
            guard !Task.isCancelled, requestID == id, direction == requestedDirection, page == requestedPage else { return }
            if let apiError = error as? APIError {
                if apiError.status == 401 { model.present(error) }
                else if apiError.status == 404 || apiError.status == 403 { unavailable = true }
                else { failed = true }
            } else { failed = true }
        }
    }
}

struct DeleteAccountScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var password = ""
    @FocusState private var passwordFocused: Bool
    @State private var confirmed = false
    @State private var waiting = false
    @State private var errorText: String?

    private func clearConfirmation() { passwordFocused = false; password = ""; confirmed = false }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("This deletes your account, posts, messages, sessions and related records from the active service on both iPhone and the web. Other members’ reports may retain selected evidence for safety or legal reasons, and protected backups may persist. You can’t undo account deletion.")
                    SecureField("Current account password",text:$password).textContentType(.password)
                        .accessibilityIdentifier("account-deletion-password").disabled(waiting)
                        .focused($passwordFocused).submitLabel(.done)
                        .onSubmit { passwordFocused = false }
                    // Use one explicit, fully tappable confirmation checkbox.
                    // The password guard and destructive submit remain separate.
                    Button {
                        confirmed.toggle()
                    } label: {
                        HStack(alignment: .center, spacing: 12) {
                            Image(systemName: confirmed ? "checkmark.square.fill" : "square")
                                .font(.system(size: 24))
                                .foregroundStyle(confirmed ? GiverColors.accent : Color.secondary)
                                .accessibilityHidden(true)
                            Text("I understand this permanently deletes my account.")
                                .foregroundStyle(.primary)
                            Spacer(minLength: 0)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("I understand this permanently deletes my account.")
                    .accessibilityValue(confirmed ? "Confirmed" : "Not confirmed")
                    .accessibilityIdentifier("account-deletion-confirmed")
                    .disabled(waiting)
                    if let errorText { Text(errorText).foregroundStyle(.red).accessibilityIdentifier("account-deletion-error") }
                }
                Section {
                    Button(waiting ? "Deleting…" : "Delete my account", role: .destructive) {
                        guard model.member?.id == member.id, confirmed, !password.isEmpty, password.utf16.count <= 128 else { return }
                        let entered = password
                        clearConfirmation(); waiting = true; errorText = nil
                        Task {
                            defer { waiting = false; clearConfirmation() }
                            do {
                                try await model.api.deleteAccount(ownerID:member.id,password:entered,confirmed:true)
                                NativePushCoordinator.shared.beginSignOut(member.id)
                                dismiss()
                                model.member = nil
                            } catch {
                                if (error as? APIError)?.status == 401 { dismiss(); model.present(error) }
                                else { errorText = error.localizedDescription }
                            }
                        }
                    }.accessibilityIdentifier("account-deletion-submit").disabled(waiting || !confirmed || password.isEmpty || password.utf16.count > 128)
                }
                Section("Help") {
                    Link("Forgot your password?",destination:URL(string:"https://joingiver.ca/reset-password")!)
                    Link("Account deletion support",destination:URL(string:"https://joingiver.ca/support")!)
                }
            }.navigationTitle("Delete account").navigationBarTitleDisplayMode(.inline)
                .scrollDismissesKeyboard(.interactively)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { clearConfirmation(); dismiss() }.disabled(waiting) }
                    ToolbarItemGroup(placement: .keyboard) {
                        Spacer()
                        Button("Done") { passwordFocused = false }
                            .accessibilityIdentifier("account-deletion-keyboard-done")
                    }
                }.interactiveDismissDisabled(waiting)
                .onDisappear { clearConfirmation() }
                .onChange(of:scenePhase) { _, phase in if phase == .background { clearConfirmation() } }
        }
    }
}


#if DEBUG
// Synthetic, debug-only fixture for CI visual checks. Never contacts Giv’er.
final class GiverPreviewProtocol: URLProtocol, @unchecked Sendable {
    private static let profileLock = NSLock()
    private static var previewDetails = ProfileDetailsInput(displayName:"Demo Member",bio:"A Canadian place to connect.",location:"Ontario")
    private static var previewPrivacy:[String:Any] = ["visibility":"public","mentionPolicy":"everyone","replyPolicy":"everyone","dmPolicy":"following","hideFollowLists":false,"searchIndexable":true]
    private static var pendingHandles:Set<String> = ["mayar","marcqc"]
    private static var previewKeywords:[[String:String]] = []
    private static var previewMusicReply=false
    private static var previewDeepThreadVisited=false
    private static var previewParityPublished=false
    private static var previewTextReplies: [String] = []
    private static var previewReplyRejected = false
    private static var previewDeleted=false
    private static var previewLoginSignedIn=false
    private static var previewReadTokens: Set<String> = []
    private static var previewOriginalGIFUploaded = false
    private static var previewOriginalGIFPublished = false
    private static var previewOriginalGIFReply = false
    private static var previewReaction: String? = ProcessInfo.processInfo.arguments.contains("--giver-preview-reaction-unknown") ? "future-kind" : nil
    private static func reactionFixture(_ post: [String:Any], mutate: Bool = false, selection: String? = nil) -> [String:Any] {
        profileLock.lock(); defer { profileLock.unlock() }
        if mutate { previewReaction = selection }
        var result = post
        result["reaction"] = previewReaction as Any? ?? NSNull()
        result["likeCount"] = 10 + (previewReaction == nil ? 0 : 1)
        if !ProcessInfo.processInfo.arguments.contains("--giver-preview-reaction-old") {
            var counts = ["like":2,"love":1,"laugh":1,"wow":1,"sad":1,"cheer":1,"angry":0,"skull":0,"future-kind":3]
            if let value = previewReaction { counts[value,default:0] += 1 }
            result["reactionCounts"] = counts
        }
        return result
    }
    private static func privacy() -> [String:Any] { profileLock.lock(); defer { profileLock.unlock() }; return previewPrivacy }
    private static func details() -> ProfileDetailsInput {
        profileLock.lock(); defer { profileLock.unlock() }; return previewDetails
    }
    private func requestBytes() -> Data {
        if let data = request.httpBody { return data }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open(); defer { stream.close() }
        var bytes = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer,maxLength:buffer.count)
            if count <= 0 { break }
            bytes.append(contentsOf:buffer.prefix(count))
        }
        return bytes
    }
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "giver-preview.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url, let client else { return }
        let communityPreview=ProcessInfo.processInfo.arguments.contains("--giver-preview-community-media")
        let gifID="00000000-0000-4000-8000-000000000401"
        let memeID="00000000-0000-4000-8000-000000000402"
        let gifPostID="00000000-0000-4000-8000-000000000001"
        let memePostID="00000000-0000-4000-8000-000000000002"
        if communityPreview,url.path.hasPrefix("/api/community-gifs/") {
            let params=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems ?? []
            let kind=url.lastPathComponent == memeID ? "meme" : "gif"
            let expectedID=kind == "gif" ? gifID : memeID
            let postID=kind == "gif" ? gifPostID : memePostID
            let authorized=url.lastPathComponent == expectedID && request.httpMethod == "GET" &&
                params.count == 2 && params.contains(.init(name:"post",value:postID)) &&
                params.contains(.init(name:"kind",value:kind)) && request.value(forHTTPHeaderField:"Accept") == "image/webp"
            // Synthetic full-frame red/blue GIF and green PNG normalized by
            // the actual server's sharp WebP settings (900ms/700ms frames).
            let encoded=kind == "gif" ?
                "UklGRuAAAABXRUJQVlA4WAoAAAACAAAAHwAAFwAAQU5JTQYAAAD/////AABBTk1GWAAAAAAAAAAAAB8AABcAAIQDAAJWUDggQAAAAFADAJ0BKiAAGAA+qU6iTCYkIyIoCADAFQllAHYABMUXaTHAAP7tkD//WqhU8Ae//+wd/+g7/9B3+qZ/gPDYAABBTk1GVAAAAAAAAAAAAB8AABcAALwCAABWUDggPAAAANQCAJ0BKiAAGAA+qU6iTAKAgAABUJZQDKAPgE4D+gAA/vLrf/9g7//0Hf/+g7/VM+WZwr2X/2GFR3oAAA==" :
                "UklGRlIAAABXRUJQVlA4IEYAAADwAwCdASogABgAPmEsk0akIqGhKAgAgAwJZQDIEoB+AH4AAuiNqVRAAP7nMP/+1oITDn+sl//f6rxfwP/cb/QBHNa8BAAA"
            let response=HTTPURLResponse(url:url,statusCode:authorized ? 200 : 404,httpVersion:nil,
                headerFields:["Content-Type":authorized ? "image/webp" : "application/json","Cache-Control":"private, no-store"])!
            client.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
            if authorized { client.urlProtocol(self,didLoad:Data(base64Encoded:encoded)!) }
            client.urlProtocolDidFinishLoading(self); return
        }
        let galleryPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-photo-gallery")
        let galleryIDs = ["00000000-0000-4000-8000-000000000101","00000000-0000-4000-8000-000000000102","00000000-0000-4000-8000-000000000103","00000000-0000-4000-8000-000000000104"]
        if galleryPreview, let index = galleryIDs.firstIndex(where:{url.path == "/api/media/" + $0}) {
            // Four original solid-color synthetic PNG fixtures, no network media.
            let encoded = ["iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAA00lEQVR4AQHIADf/ANwyMtwyMtwyMtwyMtwyMtwyMtwyMtwyMgDcMjLcMjLcMjLcMjLcMjLcMjLcMjLcMjIA3DIy3DIy3DIy3DIy3DIy3DIy3DIy3DIyANwyMtwyMtwyMtwyMtwyMtwyMtwyMtwyMgDcMjLcMjLcMjLcMjLcMjLcMjLcMjLcMjIA3DIy3DIy3DIy3DIy3DIy3DIy3DIy3DIyANwyMtwyMtwyMtwyMtwyMtwyMtwyMtwyMgDcMjLcMjLcMjLcMjLcMjLcMjLcMjLcMjJtGVABdLcBxAAAAABJRU5ErkJggg==",
                "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAA00lEQVR4AQHIADf/ADKgUDKgUDKgUDKgUDKgUDKgUDKgUDKgUAAyoFAyoFAyoFAyoFAyoFAyoFAyoFAyoFAAMqBQMqBQMqBQMqBQMqBQMqBQMqBQMqBQADKgUDKgUDKgUDKgUDKgUDKgUDKgUDKgUAAyoFAyoFAyoFAyoFAyoFAyoFAyoFAyoFAAMqBQMqBQMqBQMqBQMqBQMqBQMqBQMqBQADKgUDKgUDKgUDKgUDKgUDKgUDKgUDKgUAAyoFAyoFAyoFAyoFAyoFAyoFAyoFAyoFBM7EiBYYzn8QAAAABJRU5ErkJggg==",
                "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAA00lEQVR4AQHIADf/ADxu3Dxu3Dxu3Dxu3Dxu3Dxu3Dxu3Dxu3AA8btw8btw8btw8btw8btw8btw8btw8btwAPG7cPG7cPG7cPG7cPG7cPG7cPG7cPG7cADxu3Dxu3Dxu3Dxu3Dxu3Dxu3Dxu3Dxu3AA8btw8btw8btw8btw8btw8btw8btw8btwAPG7cPG7cPG7cPG7cPG7cPG7cPG7cPG7cADxu3Dxu3Dxu3Dxu3Dxu3Dxu3Dxu3Dxu3AA8btw8btw8btw8btw8btw8btw8btw8btzw82GBriBTQQAAAABJRU5ErkJggg==",
                "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAA00lEQVR4AQHIADf/ANy0KNy0KNy0KNy0KNy0KNy0KNy0KNy0KADctCjctCjctCjctCjctCjctCjctCjctCgA3LQo3LQo3LQo3LQo3LQo3LQo3LQo3LQoANy0KNy0KNy0KNy0KNy0KNy0KNy0KNy0KADctCjctCjctCjctCjctCjctCjctCjctCgA3LQo3LQo3LQo3LQo3LQo3LQo3LQo3LQoANy0KNy0KNy0KNy0KNy0KNy0KNy0KNy0KADctCjctCjctCjctCjctCjctCjctCjctCgoTW4B8BcpKQAAAABJRU5ErkJggg=="]
            let payload=Data(base64Encoded:encoded[index])!
            let response=HTTPURLResponse(url:url,statusCode:200,httpVersion:"HTTP/1.1",headerFields:["Content-Type":"image/png","Cache-Control":"no-store"])!
            client.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
            client.urlProtocol(self,didLoad:payload); client.urlProtocolDidFinishLoading(self); return
        }
        let now = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-120))
        let youtubePreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-youtube")
        let socialVideoPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-social-video")
        let feedStabilityPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-feed-stability")
        let webParityPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-web-parity")
        let textReplyPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-text-reply")
        let threadReturnPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-thread-return")
        let tikTokPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-tiktok")
        let opaqueViewerPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-opaque-viewer")
        let authorRepairPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-author-repair")
        let privacyPreview = webParityPreview || ProcessInfo.processInfo.arguments.contains("--giver-preview-privacy") || ProcessInfo.processInfo.arguments.contains("--giver-preview-profile-safety")
        let piiPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-pii-confirmation")
        let keywordsPreview = webParityPreview || ProcessInfo.processInfo.arguments.contains("--giver-preview-muted-keywords")
        let jukeboxPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-jukebox-apple")
        let adminPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-admin")
        let ineligiblePreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-ineligible")
        let declarePreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-age-declare")
        let currentDetails = Self.details()
        var owner: [String: Any] = ["id": "demo-owner", "handle": "demo", "displayName": currentDetails.displayName, "founderBadge": true, "avatarColor": "#ad4756", "dmPolicy": "following", "isAdmin":adminPreview]
        owner.merge(Self.privacy()) { _,new in new }
        if ineligiblePreview || declarePreview {
            owner["agePolicy"] = ["enabled": true, "access": ineligiblePreview ? "ineligible" : "declare", "canRedeclare": declarePreview]
            owner["dmPolicy"] = "off"
        } else {
            owner["agePolicy"] = ["enabled": true, "access": "normal", "canRedeclare": false]
        }
        let maya: [String: Any] = ["id":"demo-maya","handle":"mayar","displayName":"Maya R.","founderBadge":true,"avatarColor":"#417d68","province":"Ontario"]
        let marc: [String: Any] = ["id":"demo-marc","handle":"marcqc","displayName":"Marc T.","founderBadge":false,"avatarColor":"#426e9f","province":"Québec", "followStatus": "accepted"]
        let musicCabin:[String:Any]=["id":"music","name":"Music","description":"Synthetic Music Cabin","icon":"🎵","joined":true]
        let musicTrackID="00000000-0000-4000-8000-000000000201"
        let musicPost:[String:Any]=["id":musicTrackID,"body":"Fixture track conversation","author":maya,"likeCount":0,"replyCount":1,"createdAt":now,"cabinId":"music","cabinName":"Music"]
        let musicReply:[String:Any]=["id":"00000000-0000-4000-8000-000000000202","body":"Direct reply fixture","author":marc,"likeCount":0,"replyCount":0,"createdAt":now,"replyToId":musicTrackID,"cabinId":"music","cabinName":"Music"]
        let unrelatedReply:[String:Any]=["id":"00000000-0000-4000-8000-000000000203","body":"Unrelated reply fixture","author":marc,"likeCount":0,"replyCount":0,"createdAt":now,"replyToId":musicTrackID,"cabinId":"books","cabinName":"Books"]
        let newMusicReply:[String:Any]=["id":"00000000-0000-4000-8000-000000000204","body":"A synthetic Jukebox reply","author":owner,"likeCount":0,"replyCount":0,"createdAt":now,"replyToId":musicTrackID,"cabinId":"music","cabinName":"Music"]
        let musicNow=ISO8601DateFormatter().string(from:Date())
        let musicEnd=ISO8601DateFormatter().string(from:Date().addingTimeInterval(180))
        let musicTrack:[String:Any]=["title":"Synthetic track","artist":"Fixture artist","link":"https://music.apple.com/ca/song/synthetic-fixture/12345","provider":"Apple Music","startsAt":now,"endsAt":musicEnd,"post":musicPost]
        var first: [String: Any] = [
            "id":"00000000-0000-4000-8000-000000000001","body":authorRepairPreview ? PublicShareProtection.placeholder : (opaqueViewerPreview ? "Shared clip: https://www.facebook.com/share/r/PrivateViewerToken123/" : (socialVideoPreview ? (tikTokPreview ? "Shared clip: https://www.tiktok.com/@synthetic/video/1234567890123456789" : "Shared clip: https://www.facebook.com/reel/123456789/") : (youtubePreview ? "A shared video for the Campfire: https://youtu.be/dQw4w9WgXcQ" : "Good morning, Giv’er! 🇨🇦 What’s everybody up to today?"))),
            "author":authorRepairPreview ? owner : maya,"likeCount":12,"replyCount":3,"viewCount":42,"boostCount":2,"createdAt":now,"province":"Ontario"
        ]
        if textReplyPreview { first["body"] = "Synthetic reply test root"; first["replyCount"] = 0 }
        let reactionPreview = ProcessInfo.processInfo.arguments.contains("--giver-preview-reactions")
        if reactionPreview { first["body"]="Synthetic reaction fixture"; first=Self.reactionFixture(first) }
        if galleryPreview { first["body"]="Photo gallery fixture"; first["photoIds"]=galleryIDs; first["mediaReviewStatus"]="approved" }
        if communityPreview {
            first["body"]="Synthetic community GIF"; first["hidden"]=false; first["removed"]=false
            first["communityGif"]=["id":gifID,"title":"Synthetic red and blue GIF","status":"approved","width":32,"height":24]
        }
        var second: [String: Any] = [
            "id":"00000000-0000-4000-8000-000000000002","body":"A little kindness goes a long way. Glad to have a Canadian place to connect.",
            "author":marc,"likeCount":8,"replyCount":1,"viewCount":29,"boostCount":1,"createdAt":now,"province":"Québec"
        ]
        if communityPreview {
            second["body"]="Synthetic community meme"; second["hidden"]=false; second["removed"]=false
            second["communityMeme"]=["id":memeID,"title":"Synthetic green meme","status":"approved","kind":"meme","width":32,"height":24]
        }
        var scrollFixturePosts: [[String:Any]] = []
        var scrollFixtureReply: [String:Any] = [:]
        if feedStabilityPreview {
            first["hidden"] = false; first["removed"] = false; first["piiFlags"] = [String]()
            for index in 2...9 {
                var card = second
                card["id"] = "00000000-0000-4000-8000-" + String(format:"%012d",index)
                card["body"] = "Synthetic feed card " + String(index) + ". " + String(repeating:"Local test only. ",count:9)
                card["hidden"] = false; card["removed"] = false; card["piiFlags"] = [String]()
                scrollFixturePosts.append(card)
            }
            scrollFixtureReply = second
            scrollFixtureReply["id"] = "00000000-0000-4000-8000-000000000010"
            scrollFixtureReply["replyToId"] = first["id"]
            scrollFixtureReply["body"] = "Synthetic local reply"
            scrollFixtureReply["hidden"] = false; scrollFixtureReply["removed"] = false; scrollFixtureReply["piiFlags"] = [String]()
        }
        var quotedPreview = first
        let originalID = "00000000-0000-4000-8000-000000000002"
        quotedPreview["quote"] = ["id":originalID,"body":"A little kindness goes a long way. Glad to have a Canadian place to connect.", "authorHandle":"marcqc","authorName":"Marc T.","unavailable":false,"hidden":false,"removed":false]
        var redactedPreview = second
        redactedPreview["quote"] = ["id":"00000000-0000-4000-8000-000000000003","body":"","authorHandle":"","authorName":"","unavailable":true,"hidden":true,"removed":false]
        var pendingMediaPreview = first
        pendingMediaPreview["mediaReviewStatus"] = "pending"
        var rejectedMediaPreview = second
        rejectedMediaPreview["mediaReviewStatus"] = "rejected"
        let alert: [String: Any] = [
            "id":"alert-demo","kind":"reply","postId":"00000000-0000-4000-8000-000000000003",
            "handle":"mayar","displayName":"Maya R.","founderBadge":true,"avatarColor":"#417d68","createdAt":now,"unread":true,
            "actorProfile":["id":"00000000-0000-4000-8000-000000000005","handle":"mayar","displayName":"Maya R.","founderBadge":true,"avatarColor":"#417d68"]
        ]
        var status = 200
        let data: [String: Any]
        switch url.path {
        case "/api/me" where request.httpMethod == "PATCH":
            let patchBody = requestBytes()
            if let values = try? JSONSerialization.jsonObject(with:patchBody) as? [String:String],
               let name = values["displayName"], let bio = values["bio"], let location = values["location"] {
                Self.profileLock.lock()
                Self.previewDetails = ProfileDetailsInput(displayName:name,bio:bio,location:location)
                Self.profileLock.unlock()
                data = ["ok":true]
            } else if privacyPreview, let patch = try? JSONSerialization.jsonObject(with:patchBody) as? [String:Any],
                      !patch.isEmpty, Set(patch.keys).isSubset(of:Set(Self.privacy().keys)) {
                Self.profileLock.lock()
                Self.previewPrivacy.merge(patch) { _,new in new }
                Self.profileLock.unlock()
                data = ["ok":true]
            } else { status = 400; data = ["error":"Incomplete synthetic profile details."] }
        case "/api/requests":
            Self.profileLock.lock()
            let pending = Self.pendingHandles
            Self.profileLock.unlock()
            data = ["requests":privacyPreview ? [maya,marc].filter { pending.contains($0["handle"] as? String ?? "") } : []]
        case let path where privacyPreview && ["/api/users/mayar/relate","/api/users/marcqc/relate"].contains(path):
            let input = (try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:String]) ?? [:]
            if ["approve","deny"].contains(input["action"] ?? "") {
                let handle = url.path.contains("/mayar/") ? "mayar" : "marcqc"
                Self.profileLock.lock()
                let removed = Self.pendingHandles.remove(handle) != nil
                Self.profileLock.unlock()
                if removed { data = ["ok":true] } else { status = 404; data = ["error":"No pending request."] }
            } else if input["action"] == "block" { data = ["blocked":true] }
            else { status = 400; data = ["error":"Unknown synthetic action."] }
        case "/api/cabins" where jukeboxPreview:
            data=["cabins":[musicCabin]]
        case "/api/jukebox" where jukeboxPreview:
            data=["cabin":musicCabin,"tracks":[musicTrack],"serverTime":musicNow]
        case "/api/jukebox/presence" where jukeboxPreview:
            let input=(try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            if Set(input.keys) == Set(["tabId","sequence","action"]),let tab=input["tabId"] as? String,
               UUID(uuidString:tab) != nil,let sequence=input["sequence"] as? Int,sequence>0,
               ["heartbeat","leave"].contains(input["action"] as? String ?? "") {data=["activeCount":3]}
            else{status=400;data=["error":"Invalid synthetic presence."]}
        case "/api/posts/00000000-0000-4000-8000-000000000201" where jukeboxPreview:
            Self.profileLock.lock();let replied=Self.previewMusicReply;Self.profileLock.unlock()
            var post=musicPost
            if replied {post["replyCount"]=2}
            data=["post":post,"parent":NSNull(),"replies":replied ? [musicReply,unrelatedReply,newMusicReply] : [musicReply,unrelatedReply]]
        case "/api/posts" where jukeboxPreview && request.httpMethod == "POST":
            let input=(try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            if input["replyToId"] as? String == musicTrackID,input["body"] as? String == "A synthetic Jukebox reply",input["cabinId"] == nil {
                Self.profileLock.lock();Self.previewMusicReply=true;Self.profileLock.unlock()
                data=["ok":true]
            }else{status=400;data=["error":"Unexpected synthetic discussion write."]}
        case "/api/keywords" where keywordsPreview:
            if request.httpMethod == "POST",
               let input = try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:String],
               let phrase = input["phrase"] {
                Self.profileLock.lock()
                Self.previewKeywords.append(["id":"00000000-0000-4000-8000-000000000001","phrase":phrase.lowercased()])
                Self.profileLock.unlock()
                data = ["ok":true]
            } else if request.httpMethod == "DELETE" {
                let id = URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.first?.value
                Self.profileLock.lock()
                Self.previewKeywords.removeAll { $0["id"] == id }
                Self.profileLock.unlock()
                data = ["ok":true]
            } else {
                Self.profileLock.lock(); let list = Self.previewKeywords; Self.profileLock.unlock()
                data = ["keywords":list]
            }
        case "/api/reports" where keywordsPreview && request.httpMethod == "GET":
            data = ["reports":[]]
        case "/api/reports" where privacyPreview && request.httpMethod == "POST":
            let input = (try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            if input["targetType"] as? String == "profile", input["handle"] as? String == "mayar" { data = ["ok":true] }
            else { status = 400; data = ["error":"Invalid synthetic report."] }
        case "/api/posts" where textReplyPreview && request.httpMethod == "POST":
            let input = (try? JSONSerialization.jsonObject(with: requestBytes()) as? [String:Any]) ?? [:]
            let body = input["body"] as? String ?? ""
            let allowed = ["Synthetic Home text reply", "Synthetic Thread text reply", "Synthetic retry text reply"]
            Self.profileLock.lock(); defer { Self.profileLock.unlock() }
            if input["replyToId"] as? String != first["id"] as? String || !allowed.contains(body) || Self.previewTextReplies.contains(body) || input["mediaId"] != nil || input["giphyId"] != nil || input["quoteOfId"] != nil {
                status = 400; data = ["error":"Unexpected or duplicate synthetic reply."]
            } else if body == "Synthetic retry text reply" && !Self.previewReplyRejected {
                Self.previewReplyRejected = true
                status = 422; data = ["error":"Synthetic reply rejected once; try again."]
            } else {
                Self.previewTextReplies.append(body)
                let id = "00000000-0000-4000-8000-" + String(format:"%012d", 300 + Self.previewTextReplies.count)
                status = 201; data = ["post":["id":id,"body":body,"replyToId":first["id"] as? String ?? "","author":owner,"likeCount":0,"replyCount":0,"createdAt":now]]
            }
        case "/api/community-gifs" where ProcessInfo.processInfo.arguments.contains("--giver-preview-ordinary-gif") && request.httpMethod == "POST":
            let multipart = requestBytes()
            // Assert original bytes and explicit private semantics; no real provider involved.
            let expected = NativeOriginalGIFFixture.data
            let privateParts = [
                "name=\"kind\"\r\n\r\ngif\r\n",
                "name=\"rights\"\r\n\r\ntrue\r\n",
                "name=\"contribute\"\r\n\r\nfalse\r\n",
                "name=\"credit\"\r\n\r\nfalse\r\n",
                "filename=\"attachment.gif\"\r\nContent-Type: image/gif\r\n\r\n"
            ]
            Self.profileLock.lock(); defer { Self.profileLock.unlock() }
            if !Self.previewOriginalGIFUploaded,
               request.value(forHTTPHeaderField:"X-CSRF-Token") == "fixture-only",
               request.value(forHTTPHeaderField:"Content-Type")?.hasPrefix("multipart/form-data; boundary=") == true,
               multipart.range(of:expected) != nil,
               privateParts.allSatisfy({ multipart.range(of:Data($0.utf8)) != nil }) {
                Self.previewOriginalGIFUploaded = true
                status = 201; data = ["id":NativeOriginalGIFFixture.assetID,"reviewStatus":"pending"]
            } else { status = 400; data = ["error":"Unexpected, duplicate or non-private GIF fixture upload."] }
        case "/api/posts" where ProcessInfo.processInfo.arguments.contains("--giver-preview-ordinary-gif") && request.httpMethod == "POST":
            let input = (try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            Self.profileLock.lock(); defer { Self.profileLock.unlock() }
            let reply = input["replyToId"] as? String
            if Self.previewOriginalGIFUploaded, !Self.previewOriginalGIFPublished,
               input["communityGifId"] as? String == NativeOriginalGIFFixture.assetID,
               input["mediaId"] == nil, input["photoIds"] == nil, input["giphyId"] == nil,
               (reply == nil || reply == (first["id"] as? String)) {
                Self.previewOriginalGIFPublished = true
                Self.previewOriginalGIFReply = reply != nil
                status = 201; data = ["ok":true]
            } else { status = 400; data = ["error":"Unexpected GIF post or reply fixture."] }
        case "/api/posts" where webParityPreview && request.httpMethod == "POST":
            let input = (try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            Self.profileLock.lock(); defer { Self.profileLock.unlock() }
            if !Self.previewParityPublished,
               input["body"] as? String == "Synthetic parity draft stays here",
               input["replyToId"] == nil || input["replyToId"] is NSNull,
               input["mediaId"] == nil || input["mediaId"] is NSNull {
                Self.previewParityPublished = true
                data = ["ok":true]
            } else { status=400; data=["error":"Unexpected or duplicate synthetic parity draft."] }
        case "/api/posts" where piiPreview && request.httpMethod == "POST":
            let input = (try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            if input["body"] as? String == "Fixture fundraiser at 123 Example Street" {
                if input["confirmPii"] as? Bool == true { data = ["ok":true] }
                else { status = 409; data = ["error":"This post may contain personal information. Confirm before publishing.","piiFlags":["address"]] }
            } else { status = 400; data = ["error":"Unexpected synthetic public draft."] }
        case "/api/account" where ProcessInfo.processInfo.arguments.contains("--giver-preview-account-deletion"):
            let input=(try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            if request.httpMethod != "DELETE" || Set(input.keys) != Set(["password","confirmed"]) || input["confirmed"] as? Bool != true {
                status=400; data=["error":"Invalid fixture confirmation."]
            } else if input["password"] as? String != "valid synthetic deletion password" {
                status=403; data=["error":"That password did not match."]
            } else {
                Self.profileLock.lock(); Self.previewDeleted=true; Self.profileLock.unlock(); data=["ok":true]
            }
        case "/api/auth/login" where ProcessInfo.processInfo.arguments.contains("--giver-preview-login-eye"):
            let input=(try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            if request.httpMethod=="POST", Set(input.keys)==Set(["login","password"]),
               input["login"] as? String=="testviewer",input["password"] as? String=="valid synthetic login password" {
                Self.profileLock.lock(); Self.previewLoginSignedIn=true;Self.profileLock.unlock()
                data=["ok":true]
            } else { status=401;data=["error":"Those sign-in details did not match."] }
        case "/api/me":
            Self.profileLock.lock(); let deleted=Self.previewDeleted;let loginSignedIn=Self.previewLoginSignedIn; Self.profileLock.unlock()
            let signedOut = deleted || (ProcessInfo.processInfo.arguments.contains("--giver-preview-login-eye") && !loginSignedIn) || ProcessInfo.processInfo.arguments.contains("--giver-preview-recovery") || ProcessInfo.processInfo.arguments.contains("--giver-preview-feedback")
            data = ["user": signedOut ? NSNull() as Any : owner as Any, "csrf":"fixture-only"]
        case "/api/tiktok/resolve-share", "/api/facebook/resolve-share":
            data = ["url":NSNull()]
        case "/api/posts/00000000-0000-4000-8000-000000000001/repair-link" where authorRepairPreview:
            let input = (try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any]) ?? [:]
            let ticket = String(repeating:"A", count:43)
            if input["action"] as? String == "preview", input["consent"] as? Bool == true {
                data = ["url":"https://www.facebook.com/reel/123456789/","ticket":ticket]
            } else if input["action"] as? String == "confirm", input["ticket"] as? String == ticket {
                var repaired = first
                repaired["body"] = "https://www.facebook.com/reel/123456789/"
                repaired["editedAt"] = now
                data = ["post":repaired]
            } else { status = 400; data = ["error":"Invalid synthetic repair."] }
        case "/api/share/convert":
            if let input = try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any],
               input["consent"] as? Bool == true,
               input["url"] as? String == "https://www.facebook.com/share/r/ComposerFixture123/" {
                data = ["url":"https://www.facebook.com/reel/123456789/"]
            } else { status = 400; data = ["error":"Synthetic consent required."] }
        case "/api/youtube/config":
            data = ["enabled":youtubePreview]
        case "/api/youtube/eligibility":
            // Debug previews never contact the real YouTube player or service.
            data = ["id":"dQw4w9WgXcQ","permitted":false]
        case "/api/age/policy":
            data = ["enabled":ineligiblePreview || declarePreview]
        case "/api/push":
            data = ["available": false, "environment": "sandbox", "preferences": ["dm": false, "reply": false, "follower": false]]
        case "/api/auth/forgot":
            data = request.httpMethod == "POST"
                ? ["ok":true, "message":"If an eligible account uses that address and delivery succeeds, a reset link will arrive shortly."]
                : ["available":true]
        case "/api/admin/overview" where adminPreview:
            let days = (0..<14).reversed().map { i -> [String:Any] in
                let day = String(ISO8601DateFormatter().string(from: Date().addingTimeInterval(-86400 * Double(i))).prefix(10))
                return ["day":day,"signups": (i % 5)+1]
            }
            data = ["stats":["totalMembers":42,"signups24h":5,"signups7d":14,"signups30d":20,"totalPosts":80,"openReports":1],"dailySignups":days,"reports":[]]
        case "/api/admin/members" where adminPreview:
            data = ["members":[["handle":"demo","displayName":"Demo Member","joinedAt":now,"postCount":3,"status":"active","self":true],["handle":"mayar","displayName":"Maya R.","joinedAt":now,"postCount":8,"status":"active","self":false]],"total":2,"page":1,"pageSize":20]
        case "/api/admin/moderator" where adminPreview && request.httpMethod == "GET":
            data = ["moderators":[["handle":"mayar","suspended":false]]]
        case "/api/users/demo":
            let ownPost: [String: Any] = [
                "id":"00000000-0000-4000-8000-000000000004",
                "body":"Hello from Ontario! Looking forward to finding new conversations around the Campfire.",
                "author":owner,"likeCount":4,"replyCount":2,"viewCount":13,"boostCount":1,"createdAt":now,"province":"Ontario"
            ]
            data = ["profile": ["id":"demo-owner","displayName":currentDetails.displayName,"handle":"demo","founderBadge":true,"bio":currentDetails.bio,"canView":true,"followers":1,"following":2,"province":currentDetails.location], "posts":[ownPost]]
        case "/api/users/demo/following", "/api/users/demo/followers":
            data = ["members": url.path.hasSuffix("/following") ? [maya, marc] : [maya], "page":1, "hasNext":false]
        case "/api/users/mayar":
            data = ["profile": ["id":privacyPreview ? "demo-maya" : "00000000-0000-4000-8000-000000000005","displayName":"Maya R.","handle":"mayar","founderBadge":true,"bio":"","canView":true,"followers":1,"following":0], "posts":[first]]
        case "/api/users/marcqc":
            data = ["profile": ["displayName":"Marc T.","handle":"marcqc","founderBadge":false,"bio":"","canView":true,"followers":1,"following":0], "posts":[second]]
        case "/api/posts/00000000-0000-4000-8000-000000000001/react" where reactionPreview:
            if request.httpMethod == "POST",
               let input = try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:Any],
               input["action"] as? String == "reaction",
               input.keys.contains("reaction") {
                let selected = input["reaction"] as? String
                if ProcessInfo.processInfo.arguments.contains("--giver-preview-reaction-old") && (selected == "angry" || selected == "skull") {
                    status = 400; data = ["error":"Unknown reaction."]
                } else if input["reaction"] is NSNull || selected.flatMap(PostReaction.init(rawValue:)) != nil {
                    data = ["post":Self.reactionFixture(first,mutate:true,selection:selected)]
                } else { status = 400; data = ["error":"Unknown reaction."] }
            } else { status = 400; data = ["error":"Invalid fixture reaction."] }
        case "/api/feed":
            let args = ProcessInfo.processInfo.arguments
            if feedStabilityPreview {
                Self.profileLock.lock(); let visited = Self.previewDeepThreadVisited; Self.profileLock.unlock()
                let fresh = threadReturnPreview && visited ? scrollFixturePosts.filter { $0["id"] as? String != "00000000-0000-4000-8000-000000000002" } : scrollFixturePosts
                var fixtureRows = [first] + fresh
                if webParityPreview {
                    Self.profileLock.lock(); let published = Self.previewParityPublished; Self.profileLock.unlock()
                    if published {
                        var newPost=first
                        newPost["id"]="00000000-0000-4000-8000-000000000099"
                        newPost["body"]="Synthetic parity draft stays here"
                        newPost["author"]=owner
                        fixtureRows.insert(newPost,at:0)
                    }
                    if let requested = URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.first(where:{$0.name=="location"})?.value,
                       !requested.isEmpty && requested != "ALL" {
                        fixtureRows = fixtureRows.filter { ($0["province"] as? String)?.caseInsensitiveCompare(requested) == .orderedSame }
                    }
                }
                data = ["posts":fixtureRows]
            }
            else if args.contains("--giver-preview-ordinary-gif") {
                Self.profileLock.lock(); let published=Self.previewOriginalGIFPublished, isReply=Self.previewOriginalGIFReply; Self.profileLock.unlock()
                var fixtureRows=[first,second]
                if published && !isReply {
                    var gifPost=first
                    gifPost["id"]="00000000-0000-4000-8000-000000000099"
                    gifPost["body"]="Synthetic original GIF posted"
                    gifPost["author"]=owner
                    fixtureRows.insert(gifPost,at:0)
                }
                data=["posts":fixtureRows]
            }
            else if args.contains("--giver-preview-media-review") { data = ["posts":[pendingMediaPreview,rejectedMediaPreview]] }
            else { data = ["posts": args.contains("--giver-preview-quote") ? [quotedPreview,redactedPreview] : [first,second]] }
        case "/api/posts/00000000-0000-4000-8000-000000000001" where communityPreview:
            data = ["post":first,"parent":NSNull(),"replies":[second]]
        case "/api/posts/00000000-0000-4000-8000-000000000001" where ProcessInfo.processInfo.arguments.contains("--giver-preview-ordinary-gif"):
            Self.profileLock.lock(); let posted=Self.previewOriginalGIFPublished && Self.previewOriginalGIFReply; Self.profileLock.unlock()
            var original=first; original["replyCount"]=posted ? 1 : 0
            var reply=first
            reply["id"]="00000000-0000-4000-8000-000000000399"; reply["body"]="Synthetic original GIF reply posted"
            reply["replyToId"]=first["id"]; reply["author"]=owner
            data=["post":original,"parent":NSNull(),"replies":posted ? [reply] : []]
        case "/api/posts/00000000-0000-4000-8000-000000000001" where textReplyPreview:
            Self.profileLock.lock(); let replies = Self.previewTextReplies; Self.profileLock.unlock()
            var original = first; original["replyCount"] = replies.count
            let rows: [[String:Any]] = replies.enumerated().map { index, body in
                ["id":"00000000-0000-4000-8000-" + String(format:"%012d", 301 + index),"body":body,"replyToId":first["id"] as? String ?? "","author":owner,"likeCount":0,"replyCount":0,"createdAt":now]
            }
            data = ["post":original,"parent":NSNull(),"replies":rows]
        case "/api/posts/00000000-0000-4000-8000-000000000001" where feedStabilityPreview:
            data = ["post":first,"replies":[scrollFixtureReply]]
        case "/api/posts/00000000-0000-4000-8000-000000000004" where threadReturnPreview || webParityPreview:
            if threadReturnPreview { Self.profileLock.lock(); Self.previewDeepThreadVisited = true; Self.profileLock.unlock() }
            data = ["post":scrollFixturePosts.first { $0["id"] as? String == "00000000-0000-4000-8000-000000000004" } ?? first,"replies":[]]
        case "/api/posts/00000000-0000-4000-8000-000000000010" where feedStabilityPreview:
            data = ["post":scrollFixtureReply,"parent":first,"replies":[]]
        case "/api/posts/00000000-0000-4000-8000-000000000002":
            data = ["post":second,"replies":[]]
        case "/api/discovery":
            data = url.query?.hasPrefix("topic=") == true
                ? ["posts":[first]]
                : ["tags":[["tag":"Canada"],["tag":"Hockey"]], "people":[maya]]
        case "/api/mentions":
            data = ["people": [["handle":"mayar","displayName":"Maya R."]]]
        case "/api/news" where webParityPreview:
            data = ["stories":[],"updatedAt":now,"stale":false,"unavailable":false]
        case "/api/bookmarks" where webParityPreview: data = ["posts":[]]
        case "/api/dm-unread": data = ["unreadConversations":2]
        case "/api/notifications" where ProcessInfo.processInfo.arguments.contains("--giver-preview-notification-receipts"):
            let firstToken = String(repeating: "a", count: 64), secondToken = String(repeating: "b", count: 64)
            let approvalToken = String(repeating: "c", count: 64), reviewerToken = String(repeating: "d", count: 64)
            let tokens = [firstToken,secondToken,approvalToken,reviewerToken]
            Self.profileLock.lock()
            if request.httpMethod == "POST" {
                let body = (try? JSONSerialization.jsonObject(with:requestBytes()) as? [String:String]) ?? [:]
                if let token = body["readToken"], tokens.contains(token), body["through"] == nil { Self.previewReadTokens.insert(token) }
                else if body["through"] == "2026-12-22T07:00:00.000000Z", body["readToken"] == nil { Self.previewReadTokens.formUnion(tokens) }
                else { status = 400 }
                data = ["ok":status==200,"unread":tokens.count-Self.previewReadTokens.count]
            } else if URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.contains(.init(name:"unread",value:"1")) == true {
                data = ["unread":tokens.count-Self.previewReadTokens.count]
            } else {
                var one = alert, two = alert
                one["postId"] = "00000000-0000-4000-8000-000000000002"
                one["readToken"] = firstToken; one["unread"] = !Self.previewReadTokens.contains(firstToken)
                two["id"] = "alert-demo-two"; two["kind"] = "mention"; two["postId"] = "00000000-0000-4000-8000-000000000001"
                two["readToken"] = secondToken; two["unread"] = !Self.previewReadTokens.contains(secondToken)
                let approved: [String:Any] = ["id":"approval-demo","kind":"approval","moderationType":"gif",
                    "postId":NSNull(),"handle":"","displayName":"Giv’er","createdAt":now,
                    "readToken":approvalToken,"unread":!Self.previewReadTokens.contains(approvalToken)]
                let pending: [String:Any] = ["id":"review-demo","kind":"review_needed","moderationType":"meme",
                    "postId":NSNull(),"handle":"","displayName":"Giv’er","createdAt":now,
                    "readToken":reviewerToken,"unread":!Self.previewReadTokens.contains(reviewerToken)]
                data = ["items":[one,two,approved,pending],"through":"2026-12-22T07:00:00.000000Z"]
            }
            Self.profileLock.unlock()
        case "/api/notifications":
            if request.httpMethod == "POST" { data = ["ok":true] }
            else if URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains(URLQueryItem(name: "unread",value: "1")) == true { data = ["unread":3] }
            else { data = ["items":[alert], "through":"2026-12-22T07:00:00.000000Z"] }
        case "/api/messages": data = ["conversations":[
            ["handle":"mayar","displayName":"Maya R.","avatarColor":"#417d68","updatedAt":now,"unread":true],
            ["handle":"marcqc","displayName":"Marc T.","avatarColor":"#426e9f","updatedAt":now,"unread":true]
        ]]
        default:
            if url.path.hasSuffix("/view") { data = ["viewCount":42] }
            else { status = 404; data = ["error":"Synthetic preview only."] }
        }
        guard let bytes = try? JSONSerialization.data(withJSONObject: data),
              let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: ["Content-Type":"application/json"]) else {
            client.urlProtocol(self, didFailWithError: URLError(.cannotDecodeContentData)); return
        }
        client.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client.urlProtocol(self, didLoad: bytes)
        client.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
#endif
