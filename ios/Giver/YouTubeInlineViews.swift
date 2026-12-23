import SwiftUI
import WebKit
import UIKit

/// Nothing is loaded from YouTube before a viewer explicitly taps the card.
/// The provider's controls, ad playback, captions, attribution and error
/// screens remain intact. Only one inline player is selected app-wide.
@MainActor struct YouTubeInlineCard: View {
    @ObservedObject var model: AppModel
    let video: YouTubeVideo
    @Environment(\.scenePhase) private var scenePhase
    @State private var token = UUID()
    @State private var approved = false
    @State private var loading = false
    @State private var errorText: String?
    @State private var approvalTask: Task<Void, Never>?
    private var selected: Bool { model.activeYouTubeCard == token }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("YouTube video", systemImage: "play.rectangle.fill")
                .font(.subheadline.bold()).foregroundStyle(GiverColors.ink)
            if selected && approved {
                GeometryReader { geometry in
                    if geometry.size.width >= 200 {
                        OfficialYouTubePlayer(video: video, failed: {
                            errorText = "This video couldn’t be loaded here. Open it on YouTube."
                            close()
                        })
                        .id(video.id)
                    } else {
                        Text("Open on YouTube to watch on this screen.").font(.caption)
                    }
                }.frame(height: 220)
                Button("Close player") { close() }.font(.caption).buttonStyle(.plain)
            } else {
                Text("Load the YouTube player only if you choose. YouTube receives your IP address, app identity and playback activity.")
                    .font(.caption).foregroundStyle(GiverColors.muted)
                Link("Google privacy policy", destination: URL(string: "https://policies.google.com/privacy")!)
                    .font(.caption)
                Button { requestPlayer() } label: {
                    Label(loading ? "Checking availability…" : "Load YouTube player", systemImage: "play.circle")
                        .font(.subheadline.bold()).padding(.vertical, 6)
                }.buttonStyle(.bordered).disabled(loading || !model.youtubeEmbedsAvailable)
            }
            if let errorText {
                Text(errorText).font(.caption).foregroundStyle(GiverColors.muted)
            }
            Link("Open on YouTube", destination: video.watchURL).font(.caption)
        }.padding(9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(GiverColors.line))
            .onDisappear { close() }
            .onChange(of: model.activeYouTubeCard) { _, value in
                if value != token { approvalTask?.cancel(); approvalTask = nil; approved = false; loading = false }
            }
            .onChange(of: scenePhase) { _, value in
                if value != .active { close() }
            }
    }

    private func requestPlayer() {
        guard model.youtubeEmbedsAvailable, !loading, let accountID = model.member?.id else { return }
        errorText = nil
        approved = false
        loading = true
        model.activeYouTubeCard = token
        approvalTask?.cancel()
        approvalTask = Task {
            defer {
                if selected { loading = false }
            }
            do {
                let eligible = try await model.api.youtubeEligibility(video)
                guard !Task.isCancelled, selected, model.member?.id == accountID else { return }
                if eligible { approved = true }
                else { errorText = "This video is unavailable for in-app playback. You can open it on YouTube."; close() }
            } catch {
                guard !Task.isCancelled, selected, model.member?.id == accountID else { return }
                errorText = "In-app playback isn’t available right now. Open on YouTube instead."
                close()
            }
        }
    }
    private func close() {
        approvalTask?.cancel(); approvalTask = nil
        approved = false; loading = false
        if selected { model.activeYouTubeCard = nil }
    }
}

@MainActor private struct OfficialYouTubePlayer: UIViewRepresentable {
    let video: YouTubeVideo
    let failed: () -> Void
    func makeCoordinator() -> Coordinator { Coordinator(video: video, failed: failed) }
    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // This is a separate temporary web session; the Giv'er URLSession and
        // persistent Safari/Google login cookies are never copied. Leave
        // provider-required transient playback cookies and native controls intact.
        configuration.websiteDataStore = .nonPersistent()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.allowsPictureInPictureMediaPlayback = false
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.scrollView.isScrollEnabled = false
        if let request = video.playerRequest(bundleID: Bundle.main.bundleIdentifier) {
            webView.load(request)
        } else {
            DispatchQueue.main.async { failed() }
        }
        return webView
    }
    func updateUIView(_ webView: WKWebView, context: Context) {
        context.coordinator.failed = failed
    }
    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.navigationDelegate = nil; webView.uiDelegate = nil
        webView.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        webView.stopLoading()
        // Destroy the media document; this also stops playback if the view
        // disappears during a feed change, logout, or application background.
        webView.loadHTMLString("", baseURL: nil)
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let video: YouTubeVideo
        var failed: () -> Void
        private var reportedFailure = false
        private var lastExternal: (URL, Date)?
        init(video: YouTubeVideo, failed: @escaping () -> Void) { self.video = video; self.failed = failed }
        private func showFailure() {
            guard !reportedFailure else { return }
            reportedFailure = true
            DispatchQueue.main.async { self.failed() }
        }
        private func routeClickedLink(_ action: WKNavigationAction) {
            guard action.navigationType == .linkActivated, let url = action.request.url,
                  YouTubeVideo.safeExternalHTTPS(url) else { return }
            if let lastExternal, lastExternal.0 == url, Date().timeIntervalSince(lastExternal.1) < 1 { return }
            lastExternal = (url, Date())
            // A normal HTTPS URL lets iOS open the YouTube universal link in
            // its official app when installed, otherwise the system browser.
            UIApplication.shared.open(url)
        }
        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
            if navigationAction.targetFrame == nil {
                routeClickedLink(navigationAction); decisionHandler(.cancel); return
            }
            if navigationAction.targetFrame?.isMainFrame == true {
                if video.allowsMainDocument(url) { decisionHandler(.allow) }
                else {
                    routeClickedLink(navigationAction)
                    decisionHandler(.cancel)
                    if navigationAction.navigationType != .linkActivated { showFailure() }
                }
                return
            }
            if navigationAction.navigationType == .linkActivated {
                routeClickedLink(navigationAction); decisionHandler(.cancel); return
            }
            // YouTube controls its own child frames and advertising resources.
            // Never let a child frame turn into an arbitrary main document.
            decisionHandler(YouTubeVideo.safeExternalHTTPS(url) || url.absoluteString == "about:blank" ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            if navigationResponse.isForMainFrame {
                guard let url = navigationResponse.response.url,
                      video.allowsMainDocument(url),
                      let response = navigationResponse.response as? HTTPURLResponse,
                      (200...299).contains(response.statusCode) else {
                    decisionHandler(.cancel); showFailure(); return
                }
            }
            decisionHandler(.allow)
        }
        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                     for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            routeClickedLink(navigationAction)
            return nil
        }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).code != NSURLErrorCancelled { showFailure() }
        }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            if (error as NSError).code != NSURLErrorCancelled { showFailure() }
        }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { showFailure() }
    }
}
