import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Canonical video identity only. Never forward the posted URL, query string,
/// author, post ID, credentials, or arbitrary HTML to the embedded player.
struct YouTubeVideo: Equatable, Hashable, Sendable {
    let id: String
    private static let longHosts: Set<String> = ["youtube.com", "www.youtube.com", "m.youtube.com"]
    private static let shortHost = "youtu.be"
    static let embedHost = "www.youtube-nocookie.com"
    static let appID = "ca.joingiver.app"

    static func validID(_ value: String) -> Bool {
        value.utf8.count == 11 && value.utf8.allSatisfy { byte in
            (65...90).contains(byte) || (97...122).contains(byte) ||
            (48...57).contains(byte) || byte == 45 || byte == 95
        }
    }
    init?(id: String) {
        guard Self.validID(id) else { return nil }
        self.id = id
    }
    init?(postedURL: URL) {
        guard let components = URLComponents(url: postedURL, resolvingAgainstBaseURL: false),
              components.scheme?.lowercased() == "https",
              components.user == nil, components.password == nil, components.port == nil,
              let host = components.host?.lowercased(),
              !(components.percentEncodedHost?.contains("%") ?? true)
        else { return nil }
        let path = components.percentEncodedPath
        let candidate: String
        if host == Self.shortHost {
            guard path.hasPrefix("/"), path.dropFirst().count == 11 else { return nil }
            candidate = String(path.dropFirst())
        } else if Self.longHosts.contains(host) {
            if path == "/watch" {
                let values = (components.queryItems ?? []).filter { $0.name == "v" }
                guard values.count == 1, let value = values[0].value else { return nil }
                candidate = value
            } else if path.hasPrefix("/shorts/"), path.dropFirst("/shorts/".count).count == 11 {
                candidate = String(path.dropFirst("/shorts/".count))
            } else { return nil }
        } else { return nil }
        self.init(id: candidate)
    }

    // Scan only HTTPS URLs beginning outside another URL token. Never attempt
    // network discovery, oEmbed scraping, redirect resolution, or metadata loads.
    static func first(in text: String) -> Self? {
        guard !text.isEmpty, text.utf8.count <= 32_768,
              let regex = try? NSRegularExpression(pattern: #"(?i)(?<![A-Za-z0-9_])https://[^\s<>"'`]{1,2048}(?=$|[\s<>"'`])"#)
        else { return nil }
        let nsText = text as NSString
        for result in regex.matches(in: text, range: NSRange(location: 0, length: nsText.length)) {
            var candidate = nsText.substring(with: result.range)
            while let last = candidate.last, ".,!?;:)]}".contains(last) { candidate.removeLast() }
            if let url = URL(string: candidate), let video = Self(postedURL: url) { return video }
        }
        return nil
    }

    var watchURL: URL {
        var c = URLComponents()
        c.scheme = "https"; c.host = "www.youtube.com"; c.path = "/watch"
        c.queryItems = [.init(name: "v", value: id)]
        return c.url! // Fixed components and validated ASCII ID.
    }
    var embedURL: URL {
        var c = URLComponents()
        c.scheme = "https"; c.host = Self.embedHost; c.path = "/embed/" + id
        c.queryItems = [.init(name: "playsinline", value: "1"), .init(name: "autoplay", value: "0"), .init(name: "controls", value: "1")]
        return c.url!
    }

    /// A separate, fixed-origin wrapper uses the documented IFrame API's
    /// mute() then playVideo(). Never use an undocumented URL mute parameter.
    /// The caller must first verify eligibility and one-time autoplay consent.
    func autoplayHTML(bundleID: String?) -> String? {
        guard bundleID?.lowercased() == Self.appID else { return nil }
        var c = URLComponents(url: embedURL, resolvingAgainstBaseURL: false)!
        c.queryItems = (c.queryItems ?? []) + [
            .init(name: "enablejsapi", value: "1"),
            .init(name: "origin", value: "https://" + Self.appID)
        ]
        let src = c.url!.absoluteString.replacingOccurrences(of: "&", with: "&amp;")
        return """
        <!doctype html><html><head>
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <meta name="referrer" content="strict-origin-when-cross-origin">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'nonce-giver-player' https://www.youtube.com https://s.ytimg.com https://www.youtube-nocookie.com; style-src 'unsafe-inline'; frame-src https://www.youtube-nocookie.com https://www.youtube.com; connect-src https://www.youtube.com https://www.youtube-nocookie.com">
        <style>html,body,#player{width:100%;height:100%;margin:0;border:0;background:#000}body{overflow:hidden}</style>
        </head><body>
        <iframe id="player" title="YouTube video player" src="\(src)" allow="autoplay; encrypted-media; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
        <script nonce="giver-player">
        function onYouTubeIframeAPIReady() {
          new YT.Player('player', {events: {
            onReady: function(event) {event.target.mute(); event.target.playVideo();}
          }});
        }
        </script><script src="https://www.youtube.com/iframe_api"></script>
        </body></html>
        """
    }

    static func allowsAutoplayWrapperDocument(_ url: URL) -> Bool {
        url.absoluteString == "about:blank" || url.absoluteString == "https://" + appID + "/"
            || url.absoluteString == "https://" + appID
    }

    /// YouTube's official mobile client identity mandate uses the exact
    /// registered reverse-DNS app identifier as the HTTPS Referer. No member ID.
    func playerRequest(bundleID: String?) -> URLRequest? {
        guard bundleID?.lowercased() == Self.appID else { return nil }
        var request = URLRequest(url: embedURL, cachePolicy: .reloadIgnoringLocalCacheData)
        request.setValue("https://" + Self.appID, forHTTPHeaderField: "Referer")
        return request
    }

    /// Permit only the exact canonical embedded video as the main document.
    /// Provider-controlled resource/subframe traffic remains inside the OS
    /// web view; clicked links are routed to the system externally.
    func allowsMainDocument(_ url: URL) -> Bool {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false),
              c.scheme?.lowercased() == "https", c.host?.lowercased() == Self.embedHost,
              c.user == nil, c.password == nil, c.port == nil, c.fragment == nil,
              c.percentEncodedPath == "/embed/" + id
        else { return false }
        let expected = URLComponents(url: embedURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let actual = c.queryItems ?? []
        return actual.count == expected.count && expected.allSatisfy { actual.contains($0) }
    }

    static func safeExternalHTTPS(_ url: URL) -> Bool {
        guard let c = URLComponents(url: url, resolvingAgainstBaseURL: false),
              c.scheme?.lowercased() == "https", let host = c.host, !host.isEmpty,
              c.user == nil, c.password == nil, c.port == nil else { return false }
        return true
    }
}

struct YouTubeEmbedConfig: Decodable, Sendable { let enabled: Bool }
/// This decision must come from Giv'er's own authenticated status endpoint
/// which queries YouTube's official videos.list for the exact ID. Nil,
/// kid-directed, age-restricted, unembeddable, disabled or mismatched all fail closed.
struct YouTubeEmbedEligibility: Decodable, Sendable {
    let id: String
    let permitted: Bool
    let madeForKids: Bool?
    let embeddable: Bool?
    let ageRestricted: Bool?
    func permits(_ video: YouTubeVideo) -> Bool {
        id == video.id && permitted && madeForKids == false &&
        embeddable == true && ageRestricted == false
    }
}


enum YouTubeAutoplayPolicy {
    static func canStart(consented: Bool, permitted: Bool, onHome: Bool, visible: Bool,
                         active: Bool, slotFree: Bool, attempted: Bool, reduceMotion: Bool) -> Bool {
        consented && permitted && onHome && visible && active && slotFree && !attempted && !reduceMotion
    }
}
