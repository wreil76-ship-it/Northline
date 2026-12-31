import SwiftUI
import WebKit
import UIKit

/// The player loads only on an explicit tap or one-time autoplay consent and visibility.
/// The provider's controls, ad playback, captions, attribution and error
/// screens remain intact. Only one inline player is selected app-wide.
@MainActor struct YouTubeInlineCard: View {
    @ObservedObject var model: AppModel
    let video: YouTubeVideo
    var autoplayOnHome = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var token = UUID()
    @State private var approved = false
    @State private var automatic = false
    @State private var viewVisible = false
    @State private var attempted = false
    @State private var confirmAutoplay = false
    @State private var loading = false
    @State private var errorText: String?
    @State private var approvalTask: Task<Void, Never>?
    @State private var reservedPlayerSpace = false
    private var selected: Bool { model.activeYouTubeCard == token }
    private var automaticConsentAvailable: Bool {
        if #available(iOS 18.0, *) { return autoplayOnHome && model.youtubeEmbedsAvailable && !reduceMotion }
        return false
    }
    private var wantsAutomatic: Bool { automaticConsentAvailable && model.youtubeAutoplayConsent }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label("YouTube video", systemImage: "play.rectangle.fill")
                .font(.subheadline.bold()).foregroundStyle(GiverColors.ink)
            if !wantsAutomatic {
                Text("Load YouTube only if you choose. YouTube receives your IP address, app identity and playback activity.")
                    .font(.caption).foregroundStyle(GiverColors.muted)
                Link("Google privacy policy", destination: URL(string: "https://policies.google.com/privacy")!)
                    .font(.caption)
            }
            if wantsAutomatic || reservedPlayerSpace {
                if #available(iOS 18.0, *) {
                    playerSlot
                        .onScrollVisibilityChange(threshold: 0.65) { visible in
                            viewVisible = visible
                            if visible { considerAutoplay() }
                            else { attempted = false; if automatic { close() } }
                        }
                } else {
                    playerSlot
                }
            }
            ZStack(alignment: .leading) {
                // Keep the close/load row the same height regardless of slot state.
                manualLoad.hidden().accessibilityHidden(true).allowsHitTesting(false)
                if selected && approved {
                    Button("Close player") { attempted = true; close() }.font(.caption).buttonStyle(.plain)
                        .frame(minHeight:44)
                } else {
                    manualLoad.frame(minHeight:44)
                }
            }.frame(minHeight:44)
            if automaticConsentAvailable && !wantsAutomatic {
                Button("Autoplay videos as I scroll") { confirmAutoplay = true }
                    .font(.subheadline).buttonStyle(.bordered)
            }
            if wantsAutomatic || reservedPlayerSpace {
                ZStack(alignment: .topLeading) {
                    ForEach(["This video is unavailable for in-app playback. You can open it on YouTube.",
                             "In-app playback isn’t available right now. Open on YouTube instead.",
                             "This video couldn’t be loaded here. Open it on YouTube."], id: \.self) { message in
                        Text(message).hidden().accessibilityHidden(true)
                    }
                    if let errorText { Text(errorText) }
                }.font(.caption).foregroundStyle(GiverColors.muted)
            }
            Link("Open on YouTube", destination: video.watchURL).font(.caption)
        }.padding(9)
            .frame(maxWidth: .infinity, alignment: .leading)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(GiverColors.line))
            .confirmationDialog("Autoplay YouTube videos?", isPresented: $confirmAutoplay, titleVisibility: .visible) {
                Button("Autoplay silently") { model.setYouTubeAutoplayConsent(true); attempted = false }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("YouTube will receive your IP address, app identity and playback activity when eligible videos play in your Home feed. Sound starts muted. You can turn autoplay off in Privacy.")
            }
            .onAppear { if wantsAutomatic { reservedPlayerSpace = true } }
            .onDisappear { viewVisible = false; attempted = false; close() }
            .onChange(of: wantsAutomatic) { _, enabled in
                if enabled { reservedPlayerSpace = true; attempted = false }
                else { viewVisible = false; if automatic { close() } }
            }
            .onChange(of: model.activeYouTubeCard) { _, value in
                if value != token { approvalTask?.cancel(); approvalTask = nil; approved = false; loading = false; automatic = false }
                if value == nil { considerAutoplay() }
            }
            .onChange(of:model.activeAppleMusicCard) { _,value in if value == nil { considerAutoplay() } }
            .onChange(of: scenePhase) { _, value in
                if value != .active { attempted = true; close() }
            }
    }

    private var playerSlot: some View {
        GeometryReader { geometry in
            if selected && approved && geometry.size.width >= 200 {
                OfficialYouTubePlayer(video: video, automatic: automatic, failed: {
                    errorText = "This video couldn’t be loaded here. Open it on YouTube."
                    attempted = true; close()
                }).id(video.id)
            } else if geometry.size.width < 200 {
                Text("Open on YouTube to watch on this screen.").font(.caption)
            } else {
                VStack {
                    Image(systemName: "play.rectangle").font(.title)
                    Text(loading ? "Checking availability…" : "YouTube video").font(.caption)
                }.frame(maxWidth: .infinity, maxHeight: .infinity)
                    .foregroundStyle(GiverColors.muted).background(GiverColors.soft)
            }
        }.frame(height: 220)
    }
    private var manualLoad: some View {
        Button { requestPlayer() } label: {
            Label(loading ? "Checking availability…" : "Load YouTube player", systemImage: "play.circle")
                .font(.subheadline.bold()).padding(.vertical, 6)
        }.buttonStyle(.bordered).disabled(loading || !model.youtubeEmbedsAvailable)
    }
    private func considerAutoplay() {
        guard YouTubeAutoplayPolicy.canStart(consented: model.youtubeAutoplayConsent,
                permitted: model.youtubeEmbedsAvailable, onHome: automaticConsentAvailable,
                visible: viewVisible, active: scenePhase == .active,
                slotFree: model.activeYouTubeCard == nil && model.activeSocialVideoCard == nil && model.activeAppleMusicCard == nil, attempted: attempted, reduceMotion: reduceMotion) else { return }
        attempted = true
        requestPlayer(autoplay: true)
    }
    private func requestPlayer(autoplay: Bool = false) {
        guard model.youtubeEmbedsAvailable, !loading, scenePhase == .active,
              let accountID = model.member?.id else { return }
        if autoplay && (!wantsAutomatic || !viewVisible || model.activeYouTubeCard != nil || model.activeSocialVideoCard != nil || model.activeAppleMusicCard != nil) { return }
        reservedPlayerSpace = true
        automatic = autoplay; attempted = true
        errorText = nil
        approved = false
        loading = true
        model.activeSocialVideoCard = nil
        model.activeYouTubeCard = token
        model.activeAppleMusicCard = nil
        approvalTask?.cancel()
        approvalTask = Task {
            defer {
                if selected { loading = false }
            }
            do {
                let eligible = try await model.api.youtubeEligibility(video)
                guard !Task.isCancelled, selected, model.member?.id == accountID else { return }
                if autoplay && (!wantsAutomatic || !viewVisible || scenePhase != .active) { close(); return }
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
        approved = false; loading = false; automatic = false
        if selected { model.activeYouTubeCard = nil }
    }
}

@MainActor private struct OfficialYouTubePlayer: UIViewRepresentable {
    let video: YouTubeVideo
    let automatic: Bool
    let failed: () -> Void
    func makeCoordinator() -> Coordinator { Coordinator(video: video, automatic: automatic, failed: failed) }
    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        // This is a separate temporary web session; the Giv'er URLSession and
        // persistent Safari/Google login cookies are never copied. Leave
        // provider-required transient playback cookies and native controls intact.
        configuration.websiteDataStore = .nonPersistent()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = automatic ? [] : .all
        configuration.allowsPictureInPictureMediaPlayback = false
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let webView = WKWebView(frame: .zero, configuration: configuration)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.scrollView.isScrollEnabled = false
        if automatic, let html = video.autoplayHTML(bundleID: Bundle.main.bundleIdentifier),
           let baseURL = URL(string: "https://" + YouTubeVideo.appID + "/") {
            webView.loadHTMLString(html, baseURL: baseURL)
        } else if !automatic, let request = video.playerRequest(bundleID: Bundle.main.bundleIdentifier) {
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
        let automatic: Bool
        var failed: () -> Void
        private var reportedFailure = false
        private var lastExternal: (URL, Date)?
        init(video: YouTubeVideo, automatic: Bool, failed: @escaping () -> Void) { self.video = video; self.automatic = automatic; self.failed = failed }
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
                if automatic ? YouTubeVideo.allowsAutoplayWrapperDocument(url) : video.allowsMainDocument(url) { decisionHandler(.allow) }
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
                if automatic, let url = navigationResponse.response.url, YouTubeVideo.allowsAutoplayWrapperDocument(url) {
                    decisionHandler(.allow); return
                }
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
