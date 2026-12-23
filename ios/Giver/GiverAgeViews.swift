import SwiftUI
struct GiverAgeScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    let policy: AgePolicyState
    @State private var birthDate = ""
    @State private var recoveryPassword = ""
    @State private var recoveryCodes: [String] = []
    @State private var busy = false
    @State private var errorText: String?
    @State private var notice: String?
    @State private var posts: [YouthSafePost] = []
    @State private var reports: [YouthSafetyReport] = []
    @State private var loaded = false
    @State private var reporting: String?
    @State private var category: ReportCategory?
    @State private var showDelete = false
    @State private var showRecovery = false
    var body: some View {
        Form {
            if policy.access == .declare {
                Section("Confirm your age") {
                    if !policy.canRedeclare { Text("Eligibility checks are temporarily unavailable. Account controls remain available.") }
                    Text("Enter your birth date to determine which account features are available. We keep your age band and a coarse transition month, not your birth date. If a protected experience applies, your account becomes private and some existing access is limited.")
                }
            } else if policy.access == .ineligible {
                Section("Account access restricted") {
                    Text("You can use account controls below or contact support about an age declaration made in error.")
                }
            } else {
                Section("Reviewed Campfire") {
                    Text("Your private account uses a reviewed, read-only feed for ages 13–17. Only individually reviewed text can appear here. Messaging, following, media, general discovery and broadcasting are unavailable in this pilot.")
                    Button("Refresh reviewed feed") { Task { await load() } }.disabled(busy)
                    if !loaded { ProgressView("Loading reviewed posts…") }
                    else if posts.isEmpty { Text("No reviewed posts yet. Check back later.") }
                    ForEach(posts) { post in
                        VStack(alignment: .leading, spacing: 8) {
                            // Display plain text only, never a linkified text view,
                            // media, author profile, or navigation to the ordinary feed.
                            Text(post.body)
                            Button("Report") { reporting = post.id; category = nil }.disabled(busy)
                            Button("Hide posts from this author") { Task { await change(post.id, action: "hide") } }.disabled(busy)
                            if reporting == post.id {
                                Picker("Reason", selection: $category) {
                                    Text("Choose a reason").tag(ReportCategory?.none)
                                    ForEach(ReportCategory.allCases) { item in Text(item.title).tag(Optional(item)) }
                                }
                                Button("Send private report") { Task { await change(post.id, action: "report") } }.disabled(busy || category == nil)
                                Button("Cancel") { reporting = nil; category = nil }.disabled(busy)
                            }
                        }.padding(.vertical, 6)
                    }
                }
                Section("Your reports") {
                    if reports.isEmpty { Text("No safety reports.") }
                    ForEach(reports) { report in
                        Text(ReportCategory.title(for: report.category) + ": " + report.status + (report.outcome.map { " · " + $0 } ?? ""))
                    }
                }
            }
            if policy.canRedeclare {
                Section(policy.access == .teen ? "Review age eligibility" : "Birth date") {
                    TextField("YYYY-MM-DD", text: $birthDate)
                        .keyboardType(.numbersAndPunctuation).autocorrectionDisabled()
                    Button("Confirm birth date") { Task { await declare() } }.disabled(busy || birthDate.count != 10)
                }
            }
            Section("Account controls") {
                Button("Account recovery") { showRecovery = true }
                Text("Regenerate your recovery codes if you reset your password or lost the old ones. This invalidates the previous set.")
                    .font(.caption).foregroundStyle(.secondary)
                if !recoveryCodes.isEmpty {
                    ForEach(recoveryCodes.indices, id: \.self) { index in
                        Text(recoveryCodes[index]).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                    }
                    Button("I saved my new recovery codes") { recoveryCodes = [] }
                } else {
                    SecureField("Current password", text: $recoveryPassword).textContentType(.password)
                    Button("Regenerate recovery codes") { Task { await regenerateCodes() } }.disabled(busy || recoveryPassword.isEmpty)
                }
                Link("Download your data on the website", destination: URL(string:"https://joingiver.ca")!)
                Link("Contact Giv’er Support", destination: URL(string:"https://joingiver.ca/support")!)
                Link("Privacy & Safety Charter", destination: URL(string:"https://joingiver.ca/charter")!)
                Button("Delete account", role: .destructive) { showDelete = true }.disabled(busy)
                Button("Sign out", role: .destructive) {
                    busy = true
                    Task {
                        defer { busy = false }
                        do { NativePushCoordinator.shared.beginSignOut(member.id); try await model.api.signOut(); model.member = nil }
                        catch { errorText = error.localizedDescription }
                    }
                }.disabled(busy)
            }
            if let notice { Text(notice).foregroundStyle(.secondary) }
            if let errorText { Text(errorText).foregroundStyle(.red) }
        }
        .navigationTitle("Giv’er")
        .sheet(isPresented: $showDelete) { DeleteAccountScreen(model: model, member: member) }
        .navigationDestination(isPresented: $showRecovery) { EmailRecoveryScreen(model: model) }
        .task(id: policy.access) {
            guard policy.access == .teen else { return }
            await load()
            while !Task.isCancelled {
                do { try await Task.sleep(for: .seconds(30)) } catch { return }
                if !busy { await load() }
            }
        }
    }
    @MainActor private func load() async {
        guard policy.access == .teen else { return }
        busy = true; errorText = nil
        defer { busy = false; loaded = true }
        do {
            async let feed = model.api.youthFeed()
            async let statuses = model.api.youthReports()
            let (newPosts, newReports) = try await (feed, statuses)
            guard !Task.isCancelled else { return }
            posts = newPosts; reports = newReports
        } catch {
            posts = []; reports = []
            if !Task.isCancelled { errorText = "Could not load the reviewed feed. Try again later." }
        }
    }
    @MainActor private func regenerateCodes() async {
        busy = true; errorText = nil
        defer { recoveryPassword = ""; busy = false }
        do { recoveryCodes = try await model.api.regenerateOwnRecoveryCodes(password:recoveryPassword) }
        catch { errorText = error.localizedDescription }
    }
    @MainActor private func declare() async {
        busy = true; errorText = nil
        defer { birthDate = ""; busy = false }
        do { model.member = try await model.api.declareAge(birthDate: birthDate) }
        catch { errorText = error.localizedDescription }
    }
    @MainActor private func change(_ id: String, action: String) async {
        busy = true; errorText = nil; notice = nil
        defer { busy = false }
        do {
            try await model.api.youthAction(id: id, action: action, category: action == "report" ? category?.rawValue : nil)
            posts.removeAll { $0.id == id }; reporting = nil; category = nil
            notice = action == "report" ? "Report received. The post was removed from the youth feed for review." : "Posts from this author are hidden from your feed."
            await load()
        } catch { errorText = error.localizedDescription }
    }
}
