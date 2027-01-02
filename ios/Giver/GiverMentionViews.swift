import SwiftUI
import UIKit

// UITextView exposes selection and marked text on iOS 17, where SwiftUI
// TextEditor does not yet expose a caret range.
struct MentionTextEditor: UIViewRepresentable {
    @Binding var text: String
    @Binding var selection: NSRange
    let label: String
    var enabled: Bool

    func makeUIView(context: Context) -> UITextView {
        let view = UITextView()
        view.backgroundColor = .clear
        view.keyboardType = .default
        view.font = .preferredFont(forTextStyle: .body)
        view.adjustsFontForContentSizeCategory = true
        view.textColor = .label
        view.accessibilityLabel = label
        view.text = text
        view.selectedRange = Self.safeSelection(selection, text: text)
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ view: UITextView, context: Context) {
        context.coordinator.parent = self
        // UIKit can synchronously call its delegate while the editor loses
        // focus or is disabled. Suppress those callbacks for the complete
        // programmatic update, not only for a text replacement.
        context.coordinator.setting = true
        defer { context.coordinator.setting = false }
        if !enabled && view.isFirstResponder { view.resignFirstResponder() }
        if view.isEditable != enabled { view.isEditable = enabled }
        guard view.markedTextRange == nil else { return }
        if view.text != text {
            view.text = text
            view.selectedRange = Self.safeSelection(selection, text: text)
        }
    }

    static func dismantleUIView(_ view: UITextView, coordinator: Coordinator) {
        // An inline reply is removed from the lazy feed immediately after
        // a successful write; never let its responder send a stale binding
        // update while SwiftUI tears the card down.
        coordinator.setting = true
        view.delegate = nil
        if view.isFirstResponder { view.resignFirstResponder() }
    }

    private static func safeSelection(_ selection: NSRange, text: String) -> NSRange {
        let count = (text as NSString).length
        guard selection.location != NSNotFound, selection.location >= 0,
              selection.location <= count, selection.length >= 0,
              selection.length <= count - selection.location else {
            return NSRange(location: count, length: 0)
        }
        return selection
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    final class Coordinator: NSObject, UITextViewDelegate {
        var parent: MentionTextEditor
        var setting = false
        init(_ parent: MentionTextEditor) { self.parent = parent }
        func textViewDidChange(_ textView: UITextView) {
            guard !setting else { return }
            let updatedText = textView.text ?? ""
            let updatedSelection = textView.markedTextRange == nil
                ? MentionTextEditor.safeSelection(textView.selectedRange, text: updatedText)
                : NSRange(location: 0, length: 0)
            if parent.text != updatedText { parent.text = updatedText }
            if parent.selection != updatedSelection { parent.selection = updatedSelection }
        }
        func textViewDidChangeSelection(_ textView: UITextView) {
            guard !setting, textView.markedTextRange == nil else { return }
            let updated = MentionTextEditor.safeSelection(textView.selectedRange, text: textView.text ?? "")
            if parent.selection != updated { parent.selection = updated }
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
                if let destination=NativeProviderHandoff.linkDestination(url) { return .systemAction(destination) }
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
