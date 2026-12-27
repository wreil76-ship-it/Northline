import SwiftUI
import WebKit
import UIKit

/// Device-local account-specific viewing consent applies only to verified
/// direct public links. Opaque sharer links are never resolved by viewers.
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
    @State private var reloadID = UUID()
    @State private var errorText: String?

    private var selected: Bool { model.activeSocialVideoCard == token }
    private var automaticAvailable: Bool {
        if #available(iOS 18.0, *) { return !reduceMotion && allowAutomatic }
        return false
    }
    private var consented: Bool { video.provider == .tiktok ? model.tikTokVideoConsent : model.socialVideoConsent }
    private var preferenceLabel: String { video.provider == .tiktok ? "Always show TikTok videos" : "Always show external videos" }
    private var wantsAutomatic: Bool { automaticAvailable && consented }

    var body: some View {
        if video.short { EmptyView() }
        else { content }
    }
    private var content: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(video.label, systemImage: "play.rectangle.fill")
                .font(.subheadline.bold()).foregroundStyle(GiverColors.ink)
            Link("Open original", destination: video.url).font(.caption)
            if selected {
                OfficialSocialPlayer(video: video, failed: {
                    errorText = "This player could not be loaded. Open the original if you want."
                    attempted = true; close()
                }).id(reloadID)
                    .frame(height: video.vertical ? 420 : 220)
                    .accessibilityIdentifier("social-video-player")
                Text("Blank or unavailable? The provider controls whether a post can display. Try reloading or open the original.")
                    .font(.caption).foregroundStyle(GiverColors.muted)
                Button("Reload player") { reloadID = UUID() }.font(.caption).buttonStyle(.bordered)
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
            if value != token { automatic = false }
            if value == nil { considerAutomatic() }
        }
        .onChange(of: model.activeYouTubeCard) { _, value in
            if value == nil { considerAutomatic() }
        }
        .onChange(of:model.activeAppleMusicCard) { _,value in if value == nil { considerAutomatic() } }
        .onChange(of: scenePhase) { _, value in
            if value != .active { attempted = true; close() }
        }
    }

    private var privacyText: String {
        "Loading connects your device to " + video.provider.rawValue + ", which may receive your IP address, playback activity and its own cookies. Giv’er does not send your account details."
    }
    private func considerAutomatic() {
        guard SocialVideoLoadPolicy.canAutoLoad(consented: wantsAutomatic, visible: visible,
                active: scenePhase == .active,
                slotFree: model.activeSocialVideoCard == nil && model.activeYouTubeCard == nil && model.activeAppleMusicCard == nil,
                attempted: attempted, reduceMotion: reduceMotion) else { return }
        requestPlayer(automatic: true)
    }
    private func requestPlayer(automatic: Bool = false) {
        guard !video.short, model.member != nil, model.member?.agePolicy?.restricted != true,
              scenePhase == .active, allowAutomatic else { return }
        if automatic && (!wantsAutomatic || !visible || model.activeSocialVideoCard != nil || model.activeYouTubeCard != nil || model.activeAppleMusicCard != nil) { return }
        self.automatic = automatic; attempted = true
        errorText = nil
        model.activeYouTubeCard = nil
        model.activeSocialVideoCard = token
        model.activeAppleMusicCard = nil
    }
    private func close() {
        automatic = false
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
        let html: String?
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-social-video") {
            // Synthetic shell verifies the actual WebKit origin without external resources.
            html = "<html><body>Synthetic provider embed (no remote video)<p id='origin'></p><script>document.getElementById('origin').textContent=location.origin</script></body></html>"
        } else { html = video.playerHTML }
        #else
        html = video.playerHTML
        #endif
        if let html {
            // WebKit supplies this response locally; there is no Giv'er request,
            // session cookie or first-party bridge. Facebook gets a normal HTTPS
            // document origin instead of the opaque about:blank ancestor.
            if video.provider == .facebook {
                context.coordinator.shellNavigation = webView.loadSimulatedRequest(URLRequest(url: video.localShellURL), responseHTML: html)
            } else {
                context.coordinator.shellNavigation = webView.loadHTMLString(html, baseURL: nil)
            }
        } else { DispatchQueue.main.async { failed() } }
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
        var shellNavigation: WKNavigation?
        private var shellActionAllowed = false
        private var shellCommitted = false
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
                let permitted = !shellActionAllowed && !shellCommitted && url == video.localShellURL
                if permitted { shellActionAllowed = true }
                decisionHandler(permitted ? .allow : .cancel)
                return
            }
            // Only verified official player child documents are permitted,
            // but it cannot open another app, popups or the top-level document.
            decisionHandler(video.allowsChildNavigation(url) ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            guard let url = navigationResponse.response.url else { decisionHandler(.cancel); return }
            let allowed = navigationResponse.isForMainFrame ? (!shellCommitted && url == video.localShellURL) : video.allowsChildNavigation(url)
            decisionHandler(allowed ? .allow : .cancel)
        }
        func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { shellCommitted = true }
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


/// The explicitly selected individual Apple Music player stays visible in
/// Jukebox; the queue clock does not start, switch, seek or synchronize it.
@MainActor struct AppleMusicPinnedView:View {
    let embed:AppleMusicEmbed
    let title:String
    let height:CGFloat
    let close:()->Void
    @State private var reloadID=UUID()
    @State private var failed=false
    var body:some View {
        VStack(alignment:.leading,spacing:5) {
            HStack(spacing:8) {
                Text("Apple Music · " + title).font(.subheadline.bold()).lineLimit(1)
                Spacer(minLength:0)
                Link("Open ↗",destination:embed.source).font(.caption.bold()).frame(minHeight:44)
                    .accessibilityLabel("Listen on Apple Music")
                Button("Retry") { failed=false;reloadID=UUID() }.font(.caption).frame(minHeight:44)
                    .accessibilityIdentifier("apple-music-retry")
                Button("Close",action:close).font(.caption.bold()).frame(minHeight:44)
                    .accessibilityIdentifier("apple-music-close")
                    .accessibilityLabel("Close Apple Music player")
            }
            if failed {
                Text("Apple’s player could not load. Use Open Apple Music instead.").font(.caption).foregroundStyle(GiverColors.muted)
            } else {
                OfficialAppleMusicPlayer(embed:embed,failed:{failed=true})
                    .id(reloadID).frame(height:height)
                    .accessibilityIdentifier("apple-music-embedded-player")
            }
        }.padding(8).background(GiverColors.panel)
            .accessibilityIdentifier("pinned-apple-music-player")
    }
}

@MainActor private struct OfficialAppleMusicPlayer:UIViewRepresentable {
    let embed:AppleMusicEmbed
    let failed:()->Void
    func makeCoordinator()->Coordinator {Coordinator(embed:embed,failed:failed)}
    func makeUIView(context:Context)->WKWebView {
        let configuration=WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.allowsInlineMediaPlayback=true
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        configuration.allowsPictureInPictureMediaPlayback=false
        configuration.preferences.javaScriptCanOpenWindowsAutomatically=false
        let webView=WKWebView(frame:.zero,configuration:configuration)
        webView.navigationDelegate=context.coordinator;webView.uiDelegate=context.coordinator
        webView.scrollView.isScrollEnabled=false
        let html:String
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-jukebox-apple") {
            html="<html><body>Synthetic Apple Music player (no remote audio)</body></html>"
        } else {html=embed.playerHTML}
        #else
        html=embed.playerHTML
        #endif
        // WebKit locally supplies the shell response; no Giv'er cookie/session
        // or request is attached to the provider iframe.
        webView.loadSimulatedRequest(URLRequest(url:AppleMusicEmbed.shellURL),responseHTML:html)
        return webView
    }
    func updateUIView(_ webView:WKWebView,context:Context) {context.coordinator.failed=failed}
    static func dismantleUIView(_ webView:WKWebView,coordinator:Coordinator) {
        webView.navigationDelegate=nil;webView.uiDelegate=nil
        webView.setAllMediaPlaybackSuspended(true,completionHandler:nil)
        webView.stopLoading();webView.loadHTMLString("",baseURL:nil)
    }
    @MainActor final class Coordinator:NSObject,WKNavigationDelegate,WKUIDelegate {
        let embed:AppleMusicEmbed
        var failed:()->Void
        private var shellAction=false
        private var shellCommitted=false
        private var reported=false
        init(embed:AppleMusicEmbed,failed:@escaping()->Void){self.embed=embed;self.failed=failed}
        func webView(_ webView:WKWebView,decidePolicyFor navigationAction:WKNavigationAction,
                     decisionHandler:@escaping(WKNavigationActionPolicy)->Void){
            guard let frame=navigationAction.targetFrame,let url=navigationAction.request.url else{decisionHandler(.cancel);return}
            if frame.isMainFrame {
                let allowed = !shellAction && !shellCommitted && url == AppleMusicEmbed.shellURL
                if allowed {shellAction=true}
                decisionHandler(allowed ? .allow : .cancel)
            } else {decisionHandler(embed.allowsChildNavigation(url) ? .allow : .cancel)}
        }
        func webView(_ webView:WKWebView,decidePolicyFor navigationResponse:WKNavigationResponse,
                     decisionHandler:@escaping(WKNavigationResponsePolicy)->Void){
            guard let url=navigationResponse.response.url else{decisionHandler(.cancel);return}
            let allowed=navigationResponse.isForMainFrame ? (!shellCommitted && url == AppleMusicEmbed.shellURL) : embed.allowsChildNavigation(url)
            decisionHandler(allowed ? .allow : .cancel)
        }
        func webView(_ webView:WKWebView,didCommit navigation:WKNavigation!){shellCommitted=true}
        func webView(_ webView:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,
                     for navigationAction:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView?{nil}
        func webView(_ webView:WKWebView,requestMediaCapturePermissionFor origin:WKSecurityOrigin,
                     initiatedByFrame frame:WKFrameInfo,type:WKMediaCaptureType,
                     decisionHandler:@escaping(WKPermissionDecision)->Void){decisionHandler(.deny)}
        private func showFailure(_ error:Error?=nil){
            if let error,(error as NSError).code == NSURLErrorCancelled{return}
            guard !reported else{return};reported=true
            DispatchQueue.main.async{self.failed()}
        }
        func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error){showFailure(error)}
        func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error){showFailure(error)}
        func webViewWebContentProcessDidTerminate(_ webView:WKWebView){showFailure()}
    }
}
