import SwiftUI
import UIKit

#if DEBUG
import OSLog
// Synthetic simulator diagnostics only. Never log text, account IDs or
// credentials, never run on a real member's normal app launch.
func traceSyntheticJukeboxLifecycle(_ event:String) {
    guard ProcessInfo.processInfo.arguments.contains("--giver-preview"),
          ProcessInfo.processInfo.arguments.contains("--giver-preview-jukebox-apple") else { return }
    Logger(subsystem:"ca.joingiver.app.synthetic",category:"JukeboxFocus")
        .notice("SYNTHETIC JUKEBOX LIFECYCLE \(ProcessInfo.processInfo.systemUptime,privacy:.public): \(event,privacy:.public)")
}
#endif

// UITextView exposes selection and marked text on iOS 17, where SwiftUI
// TextEditor does not yet expose a caret range.
struct MentionTextEditor: UIViewRepresentable {
    @Binding var text: String
    @Binding var selection: NSRange
    let label: String
    var enabled: Bool
    var showsDoneAccessory: Bool = false
    var onFocusChange: ((Bool)->Void)? = nil
    var dismissKeyboardRequest: UUID? = nil

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.backgroundColor = .clear
        view.keyboardType = .default
        view.font = .preferredFont(forTextStyle: .body)
        view.adjustsFontForContentSizeCategory = true
        view.textColor = .label
        view.accessibilityLabel = label
        view.text = text
        view.selectedRange = selection
        view.delegate = context.coordinator
        context.coordinator.editor = view
        if showsDoneAccessory {
            // Inline replies can sit below a pinned player. Give the user a
            // reliable way to dismiss only this draft keyboard without posting.
            let toolbar = UIToolbar()
            let done = UIBarButtonItem(title: "Done typing", style: .done,
                target: context.coordinator, action: #selector(Coordinator.dismissKeyboard))
            done.accessibilityIdentifier = "inline-reply-keyboard-done"
            toolbar.items = [UIBarButtonItem(barButtonSystemItem: .flexibleSpace, target: nil, action: nil), done]
            toolbar.sizeToFit()
            view.inputAccessoryView = toolbar
        }
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        // The Jukebox focus callback is present only for its explicit
        // scoped editor. Avoid touching UIKit's editing state on unchanged
        // SwiftUI refreshes; all other composers retain their existing path.
        if onFocusChange == nil || view.isEditable != enabled {
            #if DEBUG
            context.coordinator.traceFocus("editing enabled state changed",firstResponder:view.isFirstResponder)
            #endif
            view.isEditable = enabled
        }
        if let request=dismissKeyboardRequest, context.coordinator.lastDismissRequest != request {
            context.coordinator.lastDismissRequest=request
            let coordinator=context.coordinator
            // The explicit room control can dismiss only this focused draft.
            // Do not change text, submit, or dismiss any other responder.
            DispatchQueue.main.async { [weak view, weak coordinator] in
                guard let view,let coordinator, coordinator.editor === view,
                      coordinator.parent.dismissKeyboardRequest == request, view.isFirstResponder else{return}
                #if DEBUG
                coordinator.traceFocus("explicit room Done request",firstResponder:view.isFirstResponder)
                #endif
                view.resignFirstResponder()
            }
        }
        guard view.markedTextRange == nil else { return }
        context.coordinator.setting = true
        defer { context.coordinator.setting = false }
        if view.text != text {
            #if DEBUG
            // Event only; never log actual text or member content.
            context.coordinator.traceFocus("binding reconciliation",firstResponder:view.isFirstResponder)
            #endif
            view.text = text
            if NSMaxRange(selection) <= (text as NSString).length { view.selectedRange = selection }
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    static func dismantleUIView(_ view:UITextView,coordinator:Coordinator) {
        // Only an editor which actually requested a scoped layout may clear it.
        let end=coordinator.parent.onFocusChange
        #if DEBUG
        coordinator.traceFocus("editor dismantled",firstResponder:view.isFirstResponder)
        #endif
        if coordinator.reportedFocus {
            coordinator.reportedFocus=false
            DispatchQueue.main.async {end?(false)}
        }
    }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: MentionTextEditor
        weak var editor: UITextView?
        var setting = false
        var reportedFocus=false
        var lastDismissRequest:UUID?
        init(_ parent: MentionTextEditor) { self.parent = parent }
        #if DEBUG
        private let syntheticFocusID=UUID()
        func traceFocus(_ event:String,firstResponder:Bool) {
            guard parent.onFocusChange != nil else { return }
            traceSyntheticJukeboxLifecycle("editor=\(syntheticFocusID) event=\(event) firstResponder=\(firstResponder)")
        }
        #endif
        @MainActor @objc func dismissKeyboard() {
            #if DEBUG
            traceFocus("explicit accessory Done",firstResponder:editor?.isFirstResponder == true)
            #endif
            editor?.resignFirstResponder()
        }
        func textViewShouldBeginEditing(_ textView:UITextView)->Bool {
            guard parent.enabled else{return false}
            #if DEBUG
            traceFocus("should begin editing",firstResponder:textView.isFirstResponder)
            #endif
            // Give the actual keyboard-safe layout a head start, before the
            // responder/keyboard animation shrinks the available viewport.
            if parent.onFocusChange != nil {
                reportFocus(true)
                DispatchQueue.main.async { [weak self, weak textView] in
                    // A responder which never actually began cannot leave chrome hidden.
                    if textView?.isFirstResponder != true {self?.reportFocus(false)}
                }
            }
            return true
        }
        func textViewDidBeginEditing(_ textView:UITextView) {
            #if DEBUG
            traceFocus("did begin editing",firstResponder:textView.isFirstResponder)
            #endif
            reportFocus(true)
        }
        func textViewDidEndEditing(_ textView:UITextView) {
            #if DEBUG
            traceFocus("did end editing",firstResponder:textView.isFirstResponder)
            #endif
            reportFocus(false)
        }
        private func reportFocus(_ focused:Bool) {
            guard reportedFocus != focused,let callback=parent.onFocusChange else{return}
            reportedFocus=focused
            callback(focused)
        }
        func textViewDidChange(_ textView: UITextView) {
            guard !setting else { return }
            parent.text = textView.text ?? ""
            parent.selection = textView.markedTextRange == nil ? textView.selectedRange : NSRange(location: 0, length: 0)
        }
        func textViewDidChangeSelection(_ textView: UITextView) {
            guard !setting, textView.markedTextRange == nil else { return }
            parent.selection = textView.selectedRange
        }
    }
}

private struct MentionProfileTarget: Identifiable {
    let handle: String
    var id: String { handle }
}

struct MentionPostText: View {
    @ObservedObject var model: AppModel
    let value: String
    @State private var target: MentionProfileTarget?
    var body: some View {
        Text(linkified(value, mentions: true))
            .environment(\.openURL, OpenURLAction { url in
                if let handle = mentionProfileHandle(url) {
                    target = MentionProfileTarget(handle: handle)
                    return .handled
                }
                if ["https", "http"].contains(url.scheme?.lowercased() ?? "") { return .systemAction }
                return .discarded
            })
            .sheet(item: $target) { person in
                NavigationStack {
                    MentionProfileScreen(model: model, handle: person.handle)
                }
            }
    }
}

private struct MentionProfileScreen: View {
    @ObservedObject var model: AppModel
    let handle: String
    @Environment(\.dismiss) private var dismiss
    @State private var profileMember: Member?
    @State private var finished = false

    var body: some View {
        Group {
            if let profileMember { AnyView(ProfileScreen(model: model, member: profileMember)) }
            else if finished { Text("This profile is unavailable.").padding() }
            else { ProgressView("Opening profile…").padding() }
        }
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        .task(id: handle) {
            profileMember = nil; finished = false
            let viewer = model.member?.id
            defer { if !Task.isCancelled { finished = true } }
            do {
                let profile = try await model.api.profile(handle).profile
                guard !Task.isCancelled, viewer != nil, model.member?.id == viewer,
                      profile.canView, profile.handle == handle, let id = profile.id, UUID(uuidString: id) != nil else { return }
                profileMember = Member(id: id, handle: profile.handle, displayName: profile.displayName,
                    avatarColor: profile.avatarColor, avatarUrl: profile.avatarUrl, followStatus: profile.followStatus,
                    province: profile.province, replyPolicy: nil, dmPolicy: nil, warningNote: nil, role: nil,
                    isAdmin: nil, founderBadge: profile.founderBadge, agePolicy: nil)
            } catch {
                if (error as? APIError)?.status == 401 { model.present(error) }
            }
        }
    }
}
