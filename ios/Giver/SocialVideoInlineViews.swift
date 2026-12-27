import SwiftUI
import WebKit
import UIKit

/// Device-local, account-specific consent; no player or shortened-link
/// resolution is created until the member taps Load or opts into visibility.
@MainActor struct SocialVideoInlineCard: View {
    @ObservedObject var model: AppModel
    let video: SocialVideo
    let allowAutomatic: Bool
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var token = UUID()
    @State private var visible = false
    @State private var attempted = false
    @State private var automatic = false
    @State private var confirmPreference = false
    @State private var loading = false
    @State private var chosen: SocialVideo?
    @State private var reloadID = UUID()
    @State private var errorText: String?
    @State private var resolving: Task<Void, Never>?

    private var selected: Bool { model.activeSocialVideoCard == token }
    private var automaticAvailable: Bool {
        if #available(iOS 18.0, *) { return !reduceMotion && allowAutomatic }
        return false
    }
    private var consented: Bool { video.provider == .tiktok ? model.tikTokVideoConsent : model.socialVideoConsent }
    private var preferenceLabel: String { video.provider == .tiktok ? "Always show TikTok videos" : "Always show external videos" }
    private var wantsAutomatic: Bool { automaticAvailable && consented }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(video.label, systemImage: "play.rectangle.fill")
                .font(.subheadline.bold()).foregroundStyle(GiverColors.ink)
            Link("Open original", destination: video.url).font(.caption)
            if selected, let chosen {
                OfficialSocialPlayer(video: chosen, failed: {
                    errorText = "This player could not be loaded. Open the original if you want."
                    attempted = true; close()
                }).id(reloadID)
                    .frame(height: chosen.vertical ? 420 : 220)
                    .accessibilityIdentifier("social-video-player")
                Text("Blank or unavailable? The provider controls whether a post can display. Try reloading or open the original.")
                    .font(.caption).foregroundStyle(GiverColors.muted)
                Button("Reload player") { reloadID = UUID() }.font(.caption).buttonStyle(.bordered)
            } else if selected && loading {
                ProgressView("Checking the public link with " + video.provider.rawValue + "…").font(.caption)
            } else {
                Text(privacyText).font(.caption).foregroundStyle(GiverColors.muted)
                Button("Load " + video.label) { requestPlayer() }
                    .font(.subheadline.bold()).buttonStyle(.bordered)
                    .accessibilityIdentifier("social-video-load")
                if automaticAvailable && !consented {
                    Button(preferenceLabel) { confirmPreference = true }
                        .font(.caption).buttonStyle(.bordered)
                }
            }
            if selected {
                Button("Close player") { attempted = true; close() }.font(.caption).buttonStyle(.plain)
            }
            if let errorText { Text(errorText).font(.caption).foregroundStyle(GiverColors.muted) }
        }
        .padding(9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(GiverColors.line))
        .confirmationDialog(preferenceLabel + "?", isPresented: $confirmPreference, titleVisibility: .visible) {
            Button("Enable videos") {
                attempted = false
                if video.provider == .tiktok { model.setTikTokVideoConsent(true) }
                else { model.setSocialVideoConsent(true) }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("When supported cards scroll into view, " + (video.provider == .tiktok ? "TikTok" : "Meta") + " may receive your IP address and playback activity. Videos still require a tap to play. You can turn this off in Privacy & Security.")
        }
        .modifier(SocialVideoVisibility(changed: { value in
            let wasVisible = visible
            visible = value
            if value { considerAutomatic() }
            else if wasVisible { attempted = false; close() }
        }))
        .onDisappear { visible = false; attempted = false; close() }
        .onChange(of: wantsAutomatic) { _, enabled in
            if enabled { attempted = false; considerAutomatic() }
            else { if automatic { close() } }
        }
        .onChange(of: allowAutomatic) { _, enabled in
            if !enabled { attempted = true; close() }
        }
        .onChange(of: model.activeSocialVideoCard) { _, value in
            if value != token { resolving?.cancel(); resolving = nil; chosen = nil; loading = false; automatic = false }
            if value == nil { considerAutomatic() }
        }
        .onChange(of: model.activeYouTubeCard) { _, value in
            if value == nil { considerAutomatic() }
        }
        .onChange(of: scenePhase) { _, value in
            if value != .active { attempted = true; close() }
        }
    }

    private var privacyText: String {
        "Loading connects your device to " + video.provider.rawValue + ", which may receive your IP address, playback activity and its own cookies. " +
        (video.short ? "For this shortened link, Giv’er first checks the public link with " + video.provider.rawValue + ". " : "") +
        "Giv’er does not send your account details."
    }
    private func considerAutomatic() {
        guard SocialVideoLoadPolicy.canAutoLoad(consented: wantsAutomatic, visible: visible,
                active: scenePhase == .active,
                slotFree: model.activeSocialVideoCard == nil && model.activeYouTubeCard == nil,
                attempted: attempted, reduceMotion: reduceMotion) else { return }
        requestPlayer(automatic: true)
    }
    private func requestPlayer(automatic: Bool = false) {
        guard let accountID = model.member?.id, model.member?.agePolicy?.restricted != true,
              scenePhase == .active, allowAutomatic, !loading else { return }
        if automatic && (!wantsAutomatic || !visible || model.activeSocialVideoCard != nil || model.activeYouTubeCard != nil) { return }
        self.automatic = automatic; attempted = true
        errorText = nil; chosen = nil
        model.activeYouTubeCard = nil
        model.activeSocialVideoCard = token
        if !video.short { chosen = video; return }
        loading = true
        resolving?.cancel()
        resolving = Task {
            defer { if selected { loading = false } }
            do {
                let result = try await model.api.resolveSocialShare(video, memberID: accountID)
                guard !Task.isCancelled, selected, model.member?.id == accountID else { return }
                if automatic && (!wantsAutomatic || !visible || scenePhase != .active) { close(); return }
                if let result { chosen = result }
                else { errorText = video.provider.rawValue + " did not provide a public embed for this link. Use Open original."; close() }
            } catch {
                guard !Task.isCancelled, selected, model.member?.id == accountID else { return }
                errorText = video.provider.rawValue + " could not check the public link. Open the original or try again."
                close()
            }
        }
    }
    private func close() {
        resolving?.cancel(); resolving = nil
        chosen = nil; loading = false; automatic = false
        if selected { model.activeSocialVideoCard = nil }
    }
}

private struct SocialVideoVisibility: ViewModifier {
    let changed: (Bool) -> Void
    @ViewBuilder func body(content: Content) -> some View {
        if #available(iOS 18.0, *) {
            content.onScrollVisibilityChange(threshold: 0.15) { changed($0) }
        } else { content }
    }
}

@MainActor private struct OfficialSocialPlayer: UIViewRepresentable {
    let video: SocialVideo
    let failed: () -> Void
    func makeCoordinator() -> Coordinator { Coordinator(video: video, failed: failed) }
    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // Never share Giv'er API cookies, persistent Safari sessions or provider logins.
        configuration.websiteDataStore = .nonPersistent()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.allowsPictureInPictureMediaPlayback = false
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-social-video") {
            // Never contact the real provider while exercising synthetic UI.
            webView.loadHTMLString("<html><body>Synthetic provider embed (no remote video)</body></html>", baseURL: nil)
            return webView
        }
        #endif
        if let html = video.playerHTML { webView.loadHTMLString(html, baseURL: nil) }
        else { DispatchQueue.main.async { failed() } }
        return webView
    }
    func updateUIView(_ webView: WKWebView, context: Context) { context.coordinator.failed = failed }
    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.navigationDelegate = nil; webView.uiDelegate = nil
        webView.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        webView.stopLoading()
        webView.loadHTMLString("", baseURL: nil)
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let video: SocialVideo
        var failed: () -> Void
        private var reportedFailure = false
        init(video: SocialVideo, failed: @escaping () -> Void) { self.video = video; self.failed = failed }
        private func showFailure() {
            guard !reportedFailure else { return }
            reportedFailure = true
            DispatchQueue.main.async { self.failed() }
        }
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url, let target = navigationAction.targetFrame else {
                decisionHandler(.cancel); return
            }
            if target.isMainFrame {
                // The main document is only the app-created local shell.
                decisionHandler(url.absoluteString == "about:blank" ? .allow : .cancel)
                return
            }
            // Only verified official player child documents are permitted,
            // but it cannot open another app, popups or the top-level document.
            decisionHandler(video.allowsChildNavigation(url) ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            guard let url = navigationResponse.response.url else { decisionHandler(.cancel); return }
            let allowed = navigationResponse.isForMainFrame ? url.absoluteString == "about:blank" : video.allowsChildNavigation(url)
            decisionHandler(allowed ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).code != NSURLErrorCancelled { showFailure() }
        }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).code != NSURLErrorCancelled { showFailure() }
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { showFailure() }
    }
}
