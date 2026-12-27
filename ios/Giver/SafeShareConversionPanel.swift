import SwiftUI

/// Conversion belongs to the author's in-memory public draft, not the viewer,
/// player settings, or a background task. The server receives a normalized
/// short URL only after the author confirms this individual request.
@MainActor struct SafeShareConversionPanel: View {
    @ObservedObject var model: AppModel
    @Binding var draft: String
    var enabled = true
    var onReplacement: (NSRange) -> Void = { _ in }
    @Environment(\.scenePhase) private var scenePhase
    @State private var pending: PublicShareIssue?
    @State private var pendingAccount: String?
    @State private var snapshot: String?
    @State private var clean: URL?
    @State private var consentDialog = false
    @State private var requestID: UUID?
    @State private var task: Task<Void,Never>?
    @State private var notice: String?
    private var issue: PublicShareIssue? { PublicShareProtection.inspect(draft).issue }

    var body: some View {
        VStack(alignment:.leading,spacing:8) {
            if let issue {
                Label("Protect your sharing link",systemImage:"lock.shield")
                    .font(.subheadline.bold()).foregroundStyle(GiverColors.ink)
                Text(PublicShareProtection.warning)
                    .font(.caption).foregroundStyle(GiverColors.muted)
                if let candidate = issue.candidate {
                    if requestID != nil {
                        ProgressView("Checking public link…").font(.caption)
                        Button("Cancel conversion") { reset() }.font(.caption).buttonStyle(.bordered)
                    } else if let clean, snapshot == draft, pending == issue {
                        Text("Verified direct public link").font(.caption.bold())
                        Text(clean.absoluteString).font(.caption).textSelection(.enabled)
                            .accessibilityIdentifier("verified-share-url")
                        Button("Use clean link") { apply(clean) }.buttonStyle(.borderedProminent)
                            .accessibilityIdentifier("use-clean-share")
                        Button("Cancel conversion") { reset() }.font(.caption).buttonStyle(.bordered)
                        Text("Review the replacement before publishing. No post has been sent.")
                            .font(.caption).foregroundStyle(GiverColors.muted)
                    } else {
                        Text(PublicShareProtection.consent).font(.caption).foregroundStyle(GiverColors.muted)
                        Button("Convert " + candidate.provider.rawValue + " link privately") {
                            guard enabled, scenePhase == .active, let account = model.member?.id,
                                  model.member?.agePolicy?.restricted != true else { return }
                            reset(); pending = issue; pendingAccount = account; snapshot = draft; consentDialog = true
                        }.buttonStyle(.bordered).accessibilityIdentifier("convert-private-share")
                    }
                } else {
                    Text("Remove this link or copy the direct public address from the original post or page. This sharing form cannot be converted safely.")
                        .font(.caption).foregroundStyle(GiverColors.warning)
                }
            }
            if let notice {
                Text(notice).font(.caption).foregroundStyle(GiverColors.muted)
                    .accessibilityIdentifier("share-conversion-status")
            }
        }
        .frame(maxWidth:.infinity,alignment:.leading)
        .disabled(!enabled)
        .confirmationDialog("Convert this sharing link privately?",isPresented:$consentDialog,titleVisibility:.visible) {
            Button("Convert privately") { begin() }.accessibilityIdentifier("confirm-private-share-conversion")
            Button("Cancel",role:.cancel) { reset() }
        } message: { Text(PublicShareProtection.consent) }
        .onChange(of:draft) { _,_ in
            if let snapshot, snapshot != draft { reset() }
            else if snapshot == nil && issue != nil { notice = nil }
        }
        .onChange(of:model.member?.id) { _,_ in reset() }
        .onChange(of:model.member?.agePolicy?.access) { _,_ in reset() }
        .onChange(of:enabled) { _,value in if !value { reset() } }
        .onChange(of:scenePhase) { _,value in if value != .active { reset() } }
        .onDisappear { reset() }
    }
    private func begin() {
        // Revalidate exact originating occurrence and account after the dialog.
        guard enabled, scenePhase == .active, let pending, let candidate = pending.candidate,
              snapshot == draft, pending == issue, let account = model.member?.id,
              pendingAccount == account, model.member?.agePolicy?.restricted != true, requestID == nil else { reset(); return }
        let id = UUID()
        requestID = id; clean = nil; notice = nil
        task = Task {
            defer { if requestID == id { requestID = nil; task = nil } }
            do {
                let url = try await model.api.convertPrivateShare(candidate, memberID:account, consent:true)
                guard !Task.isCancelled, id == requestID, snapshot == draft,
                      model.member?.id == account, model.member?.agePolicy?.restricted != true else { return }
                if let url { clean = url }
                else { reset(); notice = PublicShareProtection.failure }
            } catch {
                guard !Task.isCancelled, id == requestID, snapshot == draft,
                      model.member?.id == account, model.member?.agePolicy?.restricted != true else { return }
                // Do not surface provider responses or any raw share token.
                reset(); notice = PublicShareProtection.failure
            }
        }
    }
    private func apply(_ url: URL) {
        guard enabled, scenePhase == .active, snapshot == draft, let pending, let account = pendingAccount,
              model.member?.id == account, model.member?.agePolicy?.restricted != true,
              pending == issue, let result = pending.replacing(in:draft,with:url) else {
            reset(); notice = "The draft changed. Convert the current link again."; return
        }
        reset()
        draft = result.text
        onReplacement(result.caret)
        notice = "Clean link inserted. Review your draft before posting."
    }
    private func reset() {
        task?.cancel(); task = nil; requestID = nil
        pending = nil; pendingAccount = nil; snapshot = nil; clean = nil; consentDialog = false; notice = nil
    }
}
