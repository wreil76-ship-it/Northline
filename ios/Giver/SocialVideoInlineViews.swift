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
    @State private var alternateFacebook=false
    @State private var connection:SocialPlayerConnection = .connecting
    @State private var restrictedFrame=false
    // Once a player slot is presented, retain its geometry until the row is removed.
    @State private var reservedPlayerSpace = false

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
            // Both control states occupy the same envelope while a player slot
            // is reserved. Provider callbacks cannot change the feed's row height.
            if wantsAutomatic || reservedPlayerSpace {
                ZStack(alignment: .topLeading) {
                    inactiveControls.hidden().accessibilityHidden(true).allowsHitTesting(false)
                    activeControls.hidden().accessibilityHidden(true).allowsHitTesting(false)
                    if selected { activeControls } else { inactiveControls }
                }
                playerSlot
                    .modifier(SocialVideoVisibility(changed: visibilityChanged))
            } else {
                inactiveControls
            }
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
        .onAppear { if wantsAutomatic { reservedPlayerSpace = true } }
        .onDisappear { visible = false; attempted = false; close() }
        .onChange(of: wantsAutomatic) { _, enabled in
            if enabled { reservedPlayerSpace = true; attempted = false; considerAutomatic() }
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
        .task(id:selected ? reloadID:nil) {
            guard selected else{return}
            let id=reloadID
            do{try await Task.sleep(for:.seconds(12))}catch{return}
            guard selected,id==reloadID,connection == .connecting else{return}
            connection = .timedOut
        }
    }

    private var inactiveControls: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(privacyText).font(.caption).foregroundStyle(GiverColors.muted)
            Button("Load " + video.label) { requestPlayer() }
                .font(.subheadline.bold()).buttonStyle(.bordered)
                .accessibilityIdentifier("social-video-load")
            if automaticAvailable && !consented {
                Button(preferenceLabel) { confirmPreference = true }
                    .font(.caption).buttonStyle(.bordered)
            }
        }
    }
    private var activeControls: some View {
        VStack(alignment: .leading, spacing: 8) {
            // Reserve the longest localized status at the current Dynamic Type
            // size rather than guessing a point height or clipping warnings.
            ZStack(alignment: .topLeading) {
                ForEach(SocialPlayerConnection.allCases, id: \.self) { status in
                    Text(status.message(provider:video.provider)).hidden().accessibilityHidden(true)
                }
                Text(connection.message(provider:video.provider))
                    .accessibilityIdentifier("social-player-status")
            }.font(.caption).foregroundStyle(GiverColors.muted)
            if video.provider == .tiktok {
                Text("If TikTok asks you to watch in its app, use Open original. Giv’er does not open provider app redirects automatically.")
                    .font(.caption).foregroundStyle(GiverColors.muted)
                    .accessibilityIdentifier("social-player-tiktok-original")
            }
            Text("A provider frame was blocked by Giv’er’s privacy guard. Playback may be limited.")
                .font(.caption).foregroundStyle(GiverColors.muted)
                .opacity(restrictedFrame ? 1 : 0)
                .accessibilityHidden(!restrictedFrame)
                .accessibilityIdentifier("social-player-restricted-frame")
            HStack(spacing:8) {
                Button("Reload player"){retryPlayer(alternate:alternateFacebook)}
                    .font(.caption).buttonStyle(.bordered)
                Button("Close player"){attempted=true;close()}
                    .font(.caption).buttonStyle(.bordered)
            }
            if video.alternateFacebookFrame != nil {
                Button { retryPlayer(alternate:!alternateFacebook) } label: {
                    ZStack(alignment: .leading) {
                        Text("Try alternate Facebook player").hidden().accessibilityHidden(true)
                        Text("Try original Facebook player").hidden().accessibilityHidden(true)
                        Text(alternateFacebook ? "Try original Facebook player":"Try alternate Facebook player")
                    }
                }.font(.caption.bold()).buttonStyle(.bordered)
                    .accessibilityIdentifier("social-video-alternate")
                Text("Alternate official Facebook player. Same privacy settings; Facebook controls availability.")
                    .font(.caption2).foregroundStyle(GiverColors.muted)
                    .opacity(alternateFacebook ? 1 : 0).accessibilityHidden(!alternateFacebook)
            }
        }
    }
    private var playerSlot: some View {
        ZStack {
            if selected && connection != .failed {
                let id = reloadID
                OfficialSocialPlayer(video:video,alternateFacebook:alternateFacebook,event:{event in
                    guard selected,reloadID==id else{return}
                    receive(event)
                }).id(id).accessibilityIdentifier("social-video-player")
            } else {
                VStack {
                    Image(systemName: "play.rectangle").font(.title)
                    Text(selected ? "Player unavailable" : "Player unloaded").font(.caption)
                }.foregroundStyle(GiverColors.muted)
                 .frame(maxWidth: .infinity, maxHeight: .infinity)
                 .background(GiverColors.soft)
            }
        }.frame(height:video.vertical ? 420:220)
    }
    private func visibilityChanged(_ value: Bool) {
        let wasVisible = visible
        visible = value
        if value { considerAutomatic() }
        else if wasVisible {
            // The slot no longer collapses on close, so its own visibility
            // cannot immediately reverse due to a player becoming unloaded.
            attempted = false; close()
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
        reservedPlayerSpace = true
        self.automatic=automatic;attempted=true
        retryPlayer(alternate:false)
        model.activeYouTubeCard = nil
        model.activeSocialVideoCard = token
        model.activeAppleMusicCard = nil
    }
    private func retryPlayer(alternate:Bool) {
        guard model.member != nil,model.member?.agePolicy?.restricted != true,scenePhase == .active,allowAutomatic,
              !alternate || video.alternateFacebookFrame != nil else{return}
        alternateFacebook=alternate;connection = .connecting;restrictedFrame=false;reloadID=UUID()
    }
    private func receive(_ event:SocialPlayerEvent) {
        switch event {
        case .connected: if connection == .connecting || connection == .timedOut {connection = .connected}
        case .failed: connection = .failed
        case .providerError: if connection != .failed {connection = .providerError}
        case .restrictedFrame: restrictedFrame=true
        }
    }
    private func close() {
        automatic = false
        if selected { model.activeSocialVideoCard = nil }
    }
}
private enum SocialPlayerEvent {case connected,failed,providerError,restrictedFrame}
private enum SocialPlayerConnection:CaseIterable, Hashable {
    case connecting,connected,failed,providerError,timedOut
    func message(provider:SocialVideo.Provider)->String {
        switch self {
        case .connecting:return "Connecting to " + provider.rawValue + "…"
        case .connected:return "Player connected. If it is blank or playback fails, retry or open the original."
        case .failed:return "This player could not be loaded. Retry or open the original."
        case .providerError:return "The provider returned an unavailable player response. Retry or open the original."
        case .timedOut:return "Still waiting for the provider. If the player stays blank, retry or open the original."
        }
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
    let video:SocialVideo
    let alternateFacebook:Bool
    let event:(SocialPlayerEvent)->Void
    func makeCoordinator()->Coordinator{Coordinator(video:video,alternateFacebook:alternateFacebook,event:event)}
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
        if video.provider == .facebook {webView.scrollView.isScrollEnabled=false}
        let html: String?
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-social-video") {
            // Synthetic shell verifies the actual WebKit origin without external resources.
            let title=alternateFacebook ? "Synthetic alternate Facebook embed (no remote video)":"Synthetic provider embed (no remote video)"
            if ProcessInfo.processInfo.arguments.contains("--giver-preview-feed-stability") {
                // Generated one-second colour clip; no audio, network or provider.
                html = """
                <html><head><meta name="viewport" content="width=device-width,initial-scale=1">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; media-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
                </head><body><p>\(title)</p><button id="play">Play synthetic video</button>
                <p id="status" role="status">Synthetic video idle</p>
                <video id="clip" playsinline muted loop width="96" height="64" src="data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAN1bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAqB0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAGAAAABAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAQAAABAAAAAAIYbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAAAoAAAAKABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABw21pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAYNzdGJsAAAAv3N0c2QAAAAAAAAAAQAAAK9hdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAGAAQABIAAAASAAAAAAAAAABFUxhdmM2MS4xOS4xMDEgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAANWF2Y0MBZAAK/+EAGGdkAAqs2UYmwEQAAAMABAAAAwAoPEiWWAEABmjr48siwP34+AAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAAYsAAAAAAAAAAYc3R0cwAAAAAAAAABAAAABQAACAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAADhjdHRzAAAAAAAAAAUAAAABAAAQAAAAAAEAACgAAAAAAQAAEAAAAAABAAAAAAAAAAEAAAgAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAAFAAAAAQAAAChzdHN6AAAAAAAAAAAAAAAFAAAC4gAAAA8AAAANAAAADAAAAAwAAAAUc3RjbwAAAAAAAAABAAADpQAAAGF1ZHRhAAAAWW1ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAG1kaXJhcHBsAAAAAAAAAAAAAAAALGlsc3QAAAAkqXRvbwAAABxkYXRhAAAAAQAAAABMYXZmNjEuNy4xMDMAAAAIZnJlZQAAAx5tZGF0AAACrQYF//+p3EXpvebZSLeWLNgg2SPu73gyNjQgLSBjb3JlIDE2NCByMzEwOCAzMWUxOWY5IC0gSC4yNjQvTVBFRy00IEFWQyBjb2RlYyAtIENvcHlsZWZ0IDIwMDMtMjAyMyAtIGh0dHA6Ly93d3cudmlkZW9sYW4ub3JnL3gyNjQuaHRtbCAtIG9wdGlvbnM6IGNhYmFjPTEgcmVmPTMgZGVibG9jaz0xOjA6MCBhbmFseXNlPTB4MzoweDExMyBtZT1oZXggc3VibWU9NyBwc3k9MSBwc3lfcmQ9MS4wMDowLjAwIG1peGVkX3JlZj0xIG1lX3JhbmdlPTE2IGNocm9tYV9tZT0xIHRyZWxsaXM9MSA4eDhkY3Q9MSBjcW09MCBkZWFkem9uZT0yMSwxMSBmYXN0X3Bza2lwPTEgY2hyb21hX3FwX29mZnNldD0tMiB0aHJlYWRzPTIgbG9va2FoZWFkX3RocmVhZHM9MSBzbGljZWRfdGhyZWFkcz0wIG5yPTAgZGVjaW1hdGU9MSBpbnRlcmxhY2VkPTAgYmx1cmF5X2NvbXBhdD0wIGNvbnN0cmFpbmVkX2ludHJhPTAgYmZyYW1lcz0zIGJfcHlyYW1pZD0yIGJfYWRhcHQ9MSBiX2JpYXM9MCBkaXJlY3Q9MSB3ZWlnaHRiPTEgb3Blbl9nb3A9MCB3ZWlnaHRwPTIga2V5aW50PTI1MCBrZXlpbnRfbWluPTUgc2NlbmVjdXQ9NDAgaW50cmFfcmVmcmVzaD0wIHJjX2xvb2thaGVhZD00MCByYz1jcmYgbWJ0cmVlPTEgY3JmPTIzLjAgcWNvbXA9MC42MCBxcG1pbj0wIHFwbWF4PTY5IHFwc3RlcD00IGlwX3JhdGlvPTEuNDAgYXE9MToxLjAwAIAAAAAtZYiEABL//ujJ/MsteeZ1GomWWg+VpxzCPR0w6vTwWHN/14OzeA2GZj5e3TJBAAAAC0GaJGxD//6pllpAAAAACUGeQniCHwDkgQAAAAgBnmF0Q/8BrQAAAAgBnmNqQ/8BrQ=="></video>
                <script>const v=document.getElementById('clip'),s=document.getElementById('status');document.getElementById('play').onclick=()=>v.play().catch(()=>s.textContent='Synthetic playback failed');v.addEventListener('playing',()=>s.textContent='Synthetic video playing');</script></body></html>
                """
            } else {
                html="<html><body><p id='fixture-title'>"+title+"</p><p id='origin'></p><script>document.getElementById('origin').textContent=location.origin</script></body></html>"
            }
        } else {html=video.playerHTML(alternateFacebook:alternateFacebook)}
        #else
        html=video.playerHTML(alternateFacebook:alternateFacebook)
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
        }else{DispatchQueue.main.async{event(.failed)}}
        return webView
    }
    func updateUIView(_ webView:WKWebView,context:Context){context.coordinator.event=event}
    static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
        webView.navigationDelegate = nil; webView.uiDelegate = nil
        webView.setAllMediaPlaybackSuspended(true, completionHandler: nil)
        webView.stopLoading()
        webView.loadHTMLString("", baseURL: nil)
    }

    @MainActor final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let video:SocialVideo
        let alternateFacebook:Bool
        var event:(SocialPlayerEvent)->Void
        private var reportedFailure=false
        var shellNavigation:WKNavigation?
        private var shellActionAllowed=false
        private var shellCommitted=false
        init(video:SocialVideo,alternateFacebook:Bool,event:@escaping(SocialPlayerEvent)->Void){
            self.video=video;self.alternateFacebook=alternateFacebook;self.event=event
        }
        private func emit(_ signal:SocialPlayerEvent){DispatchQueue.main.async{self.event(signal)}}
        private func showFailure(){
            guard !reportedFailure else{return}
            reportedFailure=true;emit(.failed)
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
            let allowed=video.allowsChildNavigation(url,alternateFacebook:alternateFacebook)
            if !allowed{emit(.restrictedFrame)}
            decisionHandler(allowed ? .allow:.cancel)
        }
        func webView(_ webView:WKWebView,decidePolicyFor navigationResponse:WKNavigationResponse,
                     decisionHandler:@escaping(WKNavigationResponsePolicy)->Void){
            guard let url=navigationResponse.response.url else{decisionHandler(.cancel);return}
            let allowed=navigationResponse.isForMainFrame ? (!shellCommitted && url==video.localShellURL):video.allowsChildNavigation(url,alternateFacebook:alternateFacebook)
            if !navigationResponse.isForMainFrame {
                if !allowed{emit(.restrictedFrame)}
                else if let response=navigationResponse.response as? HTTPURLResponse {
                    switch SocialVideoFrameHTTP.from(response.statusCode) {
                    case .connected:emit(.connected)
                    case .providerError:emit(.providerError)
                    case .ignored:break
                    }
                }
            }
            decisionHandler(allowed ? .allow:.cancel)
        }
        func webView(_ webView:WKWebView,didCommit navigation:WKNavigation!){shellCommitted=true}
        func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){
            #if DEBUG
            if ProcessInfo.processInfo.arguments.contains("--giver-preview-social-video"),
               (!ProcessInfo.processInfo.arguments.contains("--giver-preview-social-timeout") || alternateFacebook) {
                emit(.connected)
                if ProcessInfo.processInfo.arguments.contains("--giver-preview-feed-stability") {
                    // Synthetic callback churn while users scroll past local video.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in self?.emit(.restrictedFrame) }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in self?.emit(.providerError) }
                }
            }
            #endif
            // Production main-shell completion never asserts player playback.
        }
        func webView(_ webView:WKWebView,createWebViewWith configuration:WKWebViewConfiguration,
                     for navigationAction:WKNavigationAction,windowFeatures:WKWindowFeatures)->WKWebView?{nil}
        func webView(_ webView:WKWebView,requestMediaCapturePermissionFor origin:WKSecurityOrigin,
                     initiatedByFrame frame:WKFrameInfo,type:WKMediaCaptureType,
                     decisionHandler:@escaping(WKPermissionDecision)->Void){decisionHandler(.deny)}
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
    var doneTyping:(()->Void)? = nil
    @State private var reloadID=UUID()
    @State private var failed=false
    var body:some View {
        VStack(alignment:.leading,spacing:5) {
            HStack(spacing:8) {
                Text("Apple Music · " + title).font(.subheadline.bold()).lineLimit(1)
                Spacer(minLength:0)
                if let doneTyping {
                    Button(action:doneTyping) {
                        Image(systemName:"keyboard.chevron.compact.down").frame(minWidth:44,minHeight:44)
                            .contentShape(Rectangle())
                    }.buttonStyle(.plain).accessibilityIdentifier("jukebox-done-typing")
                        .accessibilityLabel("Done typing").accessibilityHint("Dismisses this reply keyboard without posting")
                }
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
            // Private synthetic CI marker proves the same WKWebView document
            // survived keyboard layout; it is not a real Apple audio stream.
            let instance=UUID().uuidString
            html="<html><body>Synthetic Apple Music player (no remote audio)<p>Synthetic player instance \(instance)</p></body></html>"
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
