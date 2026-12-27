import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Recognizes the same public post candidates as the website. Parsing itself
/// never contacts Meta, and only canonical provider URLs leave the app.
struct SocialVideo: Equatable, Hashable, Sendable {
    enum Provider: String, Sendable { case facebook = "Facebook", instagram = "Instagram", tiktok = "TikTok" }
    let provider: Provider
    let url: URL
    let frame: URL?
    let vertical: Bool
    var short: Bool { frame == nil }
    var label: String { provider.rawValue + (provider == .instagram ? " post" : " video") }
    private static let facebookHosts: Set<String> = ["facebook.com", "www.facebook.com", "m.facebook.com"]
    private static let instagramHosts: Set<String> = ["instagram.com", "www.instagram.com"]
    private static let tiktokHosts: Set<String> = ["tiktok.com", "www.tiktok.com"]

    private static func captures(_ text: String, _ pattern: String) -> [String]? {
        guard let expression = try? NSRegularExpression(pattern: pattern),
              let match = expression.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
              match.range.length == (text as NSString).length else { return nil }
        return (1..<match.numberOfRanges).map { index in
            guard let range = Range(match.range(at: index), in: text) else { return "" }
            return String(text[range])
        }
    }
    private static func numeric(_ id: String) -> Bool {
        (1...24).contains(id.utf8.count) && id.utf8.allSatisfy { (48...57).contains($0) }
    }
    private static func https(_ host: String, _ path: String, _ query: [URLQueryItem] = []) -> URL {
        var parts = URLComponents()
        parts.scheme = "https"; parts.host = host; parts.path = path
        parts.queryItems = query.isEmpty ? nil : query
        return parts.url!
    }
    private static func frame(_ path: String, href: URL, items: [URLQueryItem]) -> URL {
        // Match the website's URLSearchParams escaping for the nested public URL.
        let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        var parts = URLComponents(url: https("www.facebook.com", path), resolvingAgainstBaseURL: false)!
        parts.percentEncodedQuery = ([URLQueryItem(name: "href", value: href.absoluteString)] + items).map {
            let key = $0.name.addingPercentEncoding(withAllowedCharacters: safe)!
            let value = ($0.value ?? "").addingPercentEncoding(withAllowedCharacters: safe)!
            return key + "=" + value
        }.joined(separator: "&")
        return parts.url!
    }
    init?(postedURL: URL) {
        guard let parts = URLComponents(url: postedURL, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "https",
              parts.user == nil, parts.password == nil, parts.port == nil,
              let host = parts.host?.lowercased(),
              !(parts.percentEncodedHost?.contains("%") ?? true) else { return nil }
        let path = parts.percentEncodedPath
        let query = parts.queryItems ?? []
        if host == "fb.watch", let match = Self.captures(path, #"^/([A-Za-z0-9_-]{4,80})/?$"#) {
            provider = .facebook; url = Self.https("fb.watch", "/" + match[0] + "/"); frame = nil; vertical = false
            return
        }
        if Self.facebookHosts.contains(host) {
            provider = .facebook
            if let match = Self.captures(path, #"^/share/(v|r)/([A-Za-z0-9_-]{4,80})/?$"#) {
                url = Self.https("www.facebook.com", "/share/" + match[0] + "/" + match[1] + "/")
                frame = nil; vertical = match[0] == "r"; return
            }
            if path == "/story.php" {
                let stories = query.filter { $0.name == "story_fbid" }, owners = query.filter { $0.name == "id" }
                guard stories.count == 1, owners.count == 1, let story = stories[0].value,
                      let owner = owners[0].value, Self.numeric(story), Self.numeric(owner) else { return nil }
                url = Self.https("www.facebook.com", "/story.php", [.init(name: "story_fbid", value: story), .init(name: "id", value: owner)])
                frame = Self.frame("/plugins/post.php", href: url, items: [.init(name: "width", value: "500"), .init(name: "height", value: "500")])
                vertical = true; return
            }
            let reel = Self.captures(path, #"^/reel/([0-9]{1,24})/?$"#)?.first
            let direct = Self.captures(path, #"^/(?:[A-Za-z0-9._-]{1,100}/)?videos/([0-9]{1,24})/?$"#)?.first
            let watch = query.filter { $0.name == "v" }
            var id = reel ?? direct
            if id == nil, ["/watch", "/watch/", "/video.php"].contains(path),
               watch.count == 1, let candidate = watch[0].value, Self.numeric(candidate) { id = candidate }
            guard let id, Self.numeric(id) else { return nil }
            vertical = reel != nil
            url = vertical ? Self.https("www.facebook.com", "/reel/" + id + "/") :
                Self.https("www.facebook.com", "/video.php", [.init(name: "v", value: id)])
            // Require a tap to play even on automatically loaded cards. Meta
            // does not guarantee silent autoplay in every native web view.
            frame = Self.frame("/plugins/video.php", href: url, items: [
                .init(name: "show_text", value: "false"), .init(name: "autoplay", value: "false"),
                .init(name: "allowfullscreen", value: "true")
            ])
            return
        }
        if ["vm.tiktok.com", "vt.tiktok.com"].contains(host),
           let match = Self.captures(path, #"^/([A-Za-z0-9_-]{4,80})/?$"#) {
            provider = .tiktok; url = Self.https(host, "/" + match[0] + "/"); frame = nil; vertical = true
            return
        }
        if Self.tiktokHosts.contains(host) {
            provider = .tiktok; vertical = true
            if let match = Self.captures(path, #"^/t/([A-Za-z0-9_-]{4,80})/?$"#) {
                url = Self.https("www.tiktok.com", "/t/" + match[0] + "/"); frame = nil; return
            }
            guard let match = Self.captures(path, #"^/@([A-Za-z0-9._]{1,24})/video/([0-9]{1,24})/?$"#),
                  Self.numeric(match[1]) else { return nil }
            url = Self.https("www.tiktok.com", "/@" + match[0] + "/video/" + match[1])
            frame = Self.https("www.tiktok.com", "/player/v1/" + match[1], [.init(name: "autoplay", value: "0"), .init(name: "controls", value: "1"), .init(name: "description", value: "1"), .init(name: "music_info", value: "1")])
            return
        }
        if Self.instagramHosts.contains(host), let match = Self.captures(path, #"^/(p|reel)/([A-Za-z0-9_-]{3,40})/?$"#) {
            let path = "/" + match[0] + "/" + match[1] + "/"
            provider = .instagram; url = Self.https("www.instagram.com", path)
            frame = Self.https("www.instagram.com", path + "embed/"); vertical = true
            return
        }
        return nil
    }
    static func first(in text: String) -> Self? {
        guard !text.isEmpty, text.utf8.count <= 32_768,
              let expression = try? NSRegularExpression(pattern: #"(?i)(?<![\p{L}\p{N}\p{M}_@./:+%=-])https://[^\s<>"'“”‘’\\]{1,2048}(?=$|[\s<>"'“”‘’\\])"#)
        else { return nil }
        for result in expression.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            var raw = (text as NSString).substring(with: result.range)
            while let last = raw.last, ".,!?;:…])}".contains(last) { raw.removeLast() }
            if let url = URL(string: raw), let video = Self(postedURL: url) { return video }
        }
        return nil
    }

    static func resolved(_ value: String?, provider: Provider) -> Self? {
        guard let value, let url = URL(string: value), let parsed = Self(postedURL: url),
              parsed.provider == provider, !parsed.short else { return nil }
        return parsed
    }
    static func resolvedFacebook(_ value: String?) -> Self? { resolved(value, provider: .facebook) }

    // Meta documents an alternative official Graph embed_html iframe at
    // www.facebook.com/video/embed?video_id=<numeric ID>. Only a canonical
    // direct video/reel supplies that ID; a story/post ID or opaque share token
    // is never guessed to be a video. This fallback is explicitly selected.
    private var facebookVideoID:String? {
        guard provider == .facebook,!short else{return nil}
        if let reel=Self.captures(url.path,#"^/reel/([0-9]{1,24})/?$"#)?.first,Self.numeric(reel){return reel}
        if url.path == "/video.php",
           let id=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.first(where:{$0.name=="v"})?.value,
           Self.numeric(id){return id}
        return nil
    }
    var alternateFacebookFrame:URL? {
        guard let id=facebookVideoID else{return nil}
        return Self.https("www.facebook.com","/video/embed",[.init(name:"video_id",value:id)])
    }
    /// A fixed shell embeds only the generated provider URL. No remote scripts
    /// run in the shell; a sandbox prevents popups and top-level navigation.
    var localShellURL: URL { provider == .facebook ? URL(string: "https://joingiver.ca/native-player")! : URL(string: "about:blank")! }
    var playerHTML:String? {playerHTML(alternateFacebook:false)}
    func playerHTML(alternateFacebook:Bool)->String? {
        guard let frame=alternateFacebook ? alternateFacebookFrame:self.frame else{return nil}
        let source=frame.absoluteString.replacingOccurrences(of:"&",with:"&amp;")
        let domain:String
        switch provider {
        case .facebook:
            let plugins="https://www.facebook.com/plugins/video.php https://www.facebook.com/plugins/post.php https://m.facebook.com/plugins/video.php https://m.facebook.com/plugins/post.php"
            domain=alternateFacebook ? "https://www.facebook.com/video/embed " + plugins:plugins
        case .instagram:
            domain = "https://www.instagram.com/p/ https://www.instagram.com/reel/"
        case .tiktok:
            domain = "https://www.tiktok.com/player/v1/"
        }
        return """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="referrer" content="no-referrer">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src \(domain); style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
        <style>html,body{margin:0;width:100%;height:100%;background:#17191d}iframe{width:100%;height:100%;border:0;display:block}</style>
        </head><body><iframe title="\(label)" src="\(source)" referrerpolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-presentation" allow="fullscreen" allowfullscreen></iframe></body></html>
        """
    }

    func allowsChildNavigation(_ url:URL,alternateFacebook:Bool=false)->Bool {
        if alternateFacebook,alternateFacebookFrame==nil{return false}
        if url.absoluteString == "about:blank" { return true }
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme == "https", parts.user == nil, parts.password == nil, parts.port == nil,
              let host = parts.host?.lowercased(),
              !(parts.percentEncodedHost?.contains("%") ?? true) else { return false }
        // Mobile Safari/WebKit can redirect Meta's official post plugin to
        // m.facebook.com/plugins/video.php with a canonical public reel href.
        // Allow only those exact official plugin documents, not arbitrary Meta
        // pages, login prompts, app schemes or Giv'er. Subresources remain
        // controlled by the provider inside the isolated sandbox.
        if provider == .facebook {
            if alternateFacebook,host=="www.facebook.com",parts.percentEncodedPath=="/video/embed" {
                // No extra parameters, tracking, fragment, or other video ID.
                let query=parts.queryItems ?? []
                return parts.fragment == nil && query.count==1 && query[0].name=="video_id" && query[0].value==facebookVideoID
            }
            guard ["www.facebook.com","m.facebook.com"].contains(host),
                  ["/plugins/video.php","/plugins/post.php"].contains(parts.percentEncodedPath) else{return false}
            let href=(parts.queryItems ?? []).filter{$0.name=="href"}
            guard href.count==1,let raw=href[0].value,let resolved=Self.resolvedFacebook(raw) else{return false}
            if alternateFacebook {
                // A provider may redirect its official alternate to the
                // approved plugin; only the originally selected numeric ID
                // is accepted, never a different post or URL.
                return resolved.facebookVideoID != nil && resolved.facebookVideoID==facebookVideoID
            }
            return true
        }
        if provider == .tiktok {
            guard host == "www.tiktok.com", let frame else { return false }
            return parts.percentEncodedPath == URLComponents(url: frame, resolvingAgainstBaseURL: false)?.percentEncodedPath &&
                   (parts.queryItems ?? []).filter { $0.name == "autoplay" }.allSatisfy { $0.value == "0" }
        }
        return host == "www.instagram.com" &&
            Self.captures(parts.percentEncodedPath, #"^/(p|reel)/([A-Za-z0-9_-]{3,40})/embed/?$"#) != nil
    }
}

enum SocialVideoFrameHTTP:Equatable {
    case connected,providerError,ignored
    static func from(_ status:Int)->Self {
        if (200...299).contains(status){return .connected}
        if (400...599).contains(status){return .providerError}
        return .ignored
    }
}

struct SocialShareResolution: Decodable, Sendable { let url: String? }

enum SocialVideoLoadPolicy {
    static func canAutoLoad(consented: Bool, visible: Bool, active: Bool, slotFree: Bool, attempted: Bool, reduceMotion: Bool) -> Bool {
        consented && visible && active && slotFree && !attempted && !reduceMotion
    }
}
