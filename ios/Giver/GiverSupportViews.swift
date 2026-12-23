import SwiftUI
import MessageUI
import UIKit

struct WelcomeScreen: View {
    let choose: (WelcomeDiscoveryChoice) -> Void
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                Image("GiverMark").resizable().scaledToFit().frame(width: 66, height: 66)
                    .accessibilityHidden(true)
                Text("Welcome to Giv’er!").font(.system(size: 34, weight: .bold, design: .serif))
                    .accessibilityAddTraits(.isHeader)
                Text("A Canadian town square for everyone. Find your people, join the conversation, and speak freely without putting your personal life on display.")
                    .foregroundStyle(GiverColors.muted)
                VStack(alignment: .leading, spacing: 16) {
                    Label("Gather around The Campfire", systemImage: "flame.fill").font(.headline)
                    Text("Discover recent posts you haven’t seen yet, with a mix of voices. No popularity ranking.").font(.subheadline)
                    Label("Explore Canadian conversations", systemImage: "globe.americas.fill").font(.headline)
                    Text("Canada only filters by the location people choose to share. It never uses your GPS. You can switch to Anywhere whenever you like.").font(.subheadline)
                    Label("You choose who you follow", systemImage: "person.2").font(.headline)
                    Text("Visit a profile or use Follow when you find someone interesting; nobody is followed automatically.").font(.subheadline)
                }.frame(maxWidth: .infinity, alignment: .leading).padding(18)
                    .background(GiverColors.panel, in: RoundedRectangle(cornerRadius: 18))
                Button { choose(.canadianCampfire) } label: {
                    Text("🇨🇦 Explore the Canadian Campfire").font(.headline).frame(maxWidth: .infinity, minHeight: 52)
                }.buttonStyle(.borderedProminent).tint(GiverColors.accent)
                Button { choose(.anywhere) } label: {
                    Text("Explore Anywhere").frame(maxWidth: .infinity, minHeight: 44)
                }.buttonStyle(.bordered)
                Button("Skip for now") { choose(.anywhere) }.frame(maxWidth: .infinity, minHeight: 44)
            }.padding(24).frame(maxWidth: 550)
                .frame(maxWidth: .infinity, alignment: .center)
        }.background(GiverColors.bg)
    }
}

struct EmailRecoveryScreen: View {
    @ObservedObject var model: AppModel
    @Environment(\.dismiss) private var dismiss
    @State private var email = ""
    @State private var available: Bool?
    @State private var waiting = false
    @State private var notice: String?
    @State private var failure: String?

    var body: some View {
        Form {
            Section("Email recovery") {
                if available == nil {
                    ProgressView("Checking email recovery…")
                } else if available == false {
                    Text("Email recovery isn’t available right now. You can still use a saved recovery code.").foregroundStyle(.secondary)
                    Button("Try again") { Task { await checkAvailability() } }
                } else {
                    Text("Enter the email you used to sign up. You need access to that inbox. An eligible account can receive a one-time link to Giv’er’s secure website to choose a new password.")
                    Text("Your email address and one-time link go to Giv’er’s email delivery provider only for this request.").font(.caption).foregroundStyle(.secondary)
                    TextField("Account email", text: $email)
                        .textContentType(.emailAddress).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    Button(waiting ? "Requesting link…" : "Send reset link") {
                        waiting = true; notice = nil; failure = nil
                        Task {
                            defer { waiting = false }
                            do {
                                notice = try await model.api.requestEmailReset(email: email)
                                email = ""
                            } catch { failure = error.localizedDescription }
                        }
                    }.disabled(waiting || email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || email.count > 120)
                    if let notice { Text(notice) }
                }
                if let failure { Text(failure).foregroundStyle(.red) }
            }
            Section("Other ways to recover") {
                NavigationLink("Use a saved recovery code") { ResetPasswordScreen(model: model) }
                Link("Open Giv’er password recovery in your browser", destination: URL(string: "https://joingiver.ca/reset-password")!)
            }
            Section {
                Button("Back to sign in") { dismiss() }
            }
        }.navigationTitle("Forgot password?")
            .navigationBarBackButtonHidden(waiting)
            .task { await checkAvailability() }
            .disabled(waiting)
    }
    private func checkAvailability() async {
        available = nil; failure = nil
        do { available = try await model.api.emailRecoveryAvailable() }
        catch { available = false; failure = "Couldn’t check email recovery. You can still use your recovery codes." }
    }
}

struct FeedbackScreen: View {
    @State private var category: FeedbackCategory = .bug
    @State private var details = ""
    @State private var includeVersion = false
    @State private var mailDraft: GiverFeedbackDraft?
    @State private var copied = false
    @State private var mailNotice: String?

    private var version: String? {
        guard includeVersion,
              let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
              !version.isEmpty else { return nil }
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        return build.map { "\(version) (\($0))" } ?? version
    }
    private var draft: GiverFeedbackDraft { .init(category: category, details: details, appVersion: version) }

    var body: some View {
        Form {
            Section("What would you like to share?") {
                Picker("Type", selection: $category) {
                    ForEach(FeedbackCategory.allCases) { Text($0.rawValue).tag($0) }
                }
                TextField("Tell us what happened or what you’d like improved", text: $details, axis: .vertical)
                    .lineLimit(4...10)
                    .onChange(of: details) { _, _ in copied = false; mailNotice = nil }
                Text("\(details.count) / 2000").font(.caption).foregroundStyle(.secondary)
                Toggle("Include the app version", isOn: $includeVersion)
                Text("Do not include passwords, recovery codes, private messages or other people’s personal information. Giv’er does not attach logs, screenshots, account details or device identifiers.").font(.caption).foregroundStyle(.secondary)
            }
            Section("Send to Giv’er support") {
                if MFMailComposeViewController.canSendMail() {
                    Button("Open email draft") { mailDraft = draft }.disabled(!draft.isValid)
                    Text("Review the email and tap Send yourself. Nothing is sent when you open the draft.").font(.caption).foregroundStyle(.secondary)
                } else {
                    Text("Mail is not configured on this iPhone. Copy your draft and send it in your preferred email app.").font(.caption).foregroundStyle(.secondary)
                    Button(copied ? "Draft copied" : "Copy email draft") {
                        UIPasteboard.general.string = draft.copyText
                        copied = true
                    }.disabled(!draft.isValid)
                }
                if let mailNotice { Text(mailNotice).font(.caption).foregroundStyle(.secondary) }
                Text("For harassment, threats or other safety concerns, report the post or account in Giv’er’s Safety Center instead.").font(.caption).foregroundStyle(.secondary)
            }
        }.navigationTitle("Feedback")
            .sheet(item: $mailDraft) { selected in
                FeedbackMailComposer(draft: selected) { result in
                    mailDraft = nil
                    switch result {
                    case .sent: mailNotice = "Mail accepted your message for sending."
                    case .saved: mailNotice = "Mail saved your draft."
                    case .cancelled: break
                    case .failed: mailNotice = "Mail couldn’t send your message. Try again or copy your draft."
                    @unknown default: break
                    }
                }
            }
    }
}

private struct FeedbackMailComposer: UIViewControllerRepresentable {
    let draft: GiverFeedbackDraft
    let completion: (MFMailComposeResult) -> Void
    final class Coordinator: NSObject, MFMailComposeViewControllerDelegate {
        let completion: (MFMailComposeResult) -> Void
        init(completion: @escaping (MFMailComposeResult) -> Void) { self.completion = completion }
        func mailComposeController(_ controller: MFMailComposeViewController, didFinishWith result: MFMailComposeResult, error: Error?) {
            completion(result)
        }
    }
    func makeCoordinator() -> Coordinator { Coordinator(completion: completion) }
    func makeUIViewController(context: Context) -> MFMailComposeViewController {
        let controller = MFMailComposeViewController()
        controller.mailComposeDelegate = context.coordinator
        controller.setToRecipients([GiverFeedbackDraft.recipient])
        controller.setSubject(draft.subject)
        controller.setMessageBody(draft.body, isHTML: false)
        return controller
    }
    func updateUIViewController(_ uiViewController: MFMailComposeViewController, context: Context) {}
}
