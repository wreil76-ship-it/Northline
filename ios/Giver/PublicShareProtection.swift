import Foundation

/// Local-only public draft protection. The server remains authoritative, but
/// the native app never intentionally submits an opaque sharer/access token.
/// Detection, sanitizing and replacement never contact a third party.
struct PublicShareIssue: Equatable {
    let raw: String
    let range: NSRange
    let candidate: SocialVideo?

    func replacing(in draft: String, with url: URL) -> (text: String, caret: NSRange)? {
        guard let candidate, let canonical = PublicShareProtection.verifiedCanonical(url.absoluteString, provider: candidate.provider),
              let range = Range(self.range, in: draft), String(draft[range]) == raw else { return nil }
        var result = draft
        result.replaceSubrange(range, with: canonical.absoluteString)
        return (result, NSRange(location: self.range.location + canonical.absoluteString.utf16.count, length: 0))
    }
}

struct PublicShareProtection {
    let text: String
    let issue: PublicShareIssue?
    var blocked: Bool { issue != nil }

    static let warning = "This sharing link may reveal your social profile or private access details. Use the direct public video, Reel or page address instead. Giv’er removes known tracking, but cannot hide the original creator or personal information in external media."
    static let placeholder = "[Link hidden to protect personal information. Ask for a direct public link.]"
    static let consent = "Giv’er will send the shortened URL to its provider to check the public destination (not your Giv’er credentials or post). Only the verified direct URL can replace it. The original creator or information inside the media may still be visible."
    static let failure = "This link could not be verified as public. Use the direct public video, Reel or page address instead."
    private static let linkPattern = #"(?:https?://|(?<![\p{L}\p{N}\p{M}_@./:+%=-])(?://|www\.|(?:[a-z0-9-]+\.)+[a-z]{2,63}(?=[/?#%])))[^\s<>"'“”‘’\\]+"#
    private static let opaquePattern = #"(?:^|[^a-z0-9._-])(?:https?://|//)?(?:(?:[a-z0-9-]+\.)*(?:facebook\.com|fb\.com)\.?(?::\d+)?/share(?:/|\.php|[?#]|$)|(?:[a-z0-9-]+\.)*fb\.watch\.?(?::\d+)?/|(?:[a-z0-9-]+\.)*(?:instagram\.com|instagr\.am)\.?(?::\d+)?/(?:share|s)(?:/|\.php|[?#]|$)|(?:[a-z0-9-]+\.)*ig\.me\.?(?::\d+)?/|(?:vm|vt)\.tiktok\.com\.?(?::\d+)?/|(?:[a-z0-9-]+\.)*tiktok\.com\.?(?::\d+)?/(?:t|share)(?:/|\.php|[?#]|$))"#
    private static let precedingPattern = #"[\p{L}\p{N}\p{M}_@./:+%=-]$"#
    private static let globalTracking: Set<String> = ["fbclid","gclid","dclid","msclkid","mc_cid","mc_eid","yclid"]
    private static let facebookTracking: Set<String> = ["mibextid","rdid","share_url","sfnsn","fs","ref","refsrc","referrer","refid","_rdr","__cft__","__tn__","acontext","eav","paipv","wtsid","extid","hc_ref","fref"]
    private static let instagramTracking: Set<String> = ["igsh","igshid","igsi","stkn","avpt"]
    private static let tikTokTracking: Set<String> = ["_t","_r","tt_from","sender_device","sender_web_id","share_iid","share_app_id","is_from_webapp","social_share_type","checksum","enable_checksum","u_code"]
    private static let sensitive: Set<String> = ["access_token","id_token","refresh_token","session_token","auth_token","api_key","apikey","x-amz-signature","x-amz-credential","x-goog-signature","x-goog-credential","email","e-mail","email_address","phone","phone_number","first_name","last_name","full_name","street_address","ssn","sin"]
    private static let signed: Set<String> = ["sig","signature","token","auth","key"]

    private static func decoded(_ value: String) -> String {
        var value = value
        for _ in 0..<2 { guard let next = value.removingPercentEncoding, next != value else { break }; value = next }
        return value
    }
    private static func containsOpaque(_ value: String) -> Bool {
        decoded(value).range(of: opaquePattern, options: [.regularExpression,.caseInsensitive]) != nil
    }
    private static func belongs(_ host: String, _ root: String) -> Bool { host == root || host.hasSuffix("." + root) }
    private static func opaquePath(_ host: String, _ path: String) -> Bool {
        if belongs(host,"fb.watch") || belongs(host,"ig.me") || ["vm.tiktok.com","vt.tiktok.com"].contains(host) { return true }
        let value = decoded(path).lowercased()
        if belongs(host,"facebook.com") || belongs(host,"fb.com") { return value.range(of: #"^/share(?:/|\.php|$)"#, options: .regularExpression) != nil }
        if belongs(host,"instagram.com") || belongs(host,"instagr.am") { return value.range(of: #"^/(?:share|s)(?:/|\.php|$)"#, options: .regularExpression) != nil }
        if belongs(host,"tiktok.com") { return value.range(of: #"^/(?:t|share)(?:/|\.php|$)"#, options: .regularExpression) != nil }
        return false
    }
    private static func tracking(_ key: String, host: String) -> Bool {
        let key = key.lowercased()
        if key.range(of: #"^utm_[a-z0-9_]+$"#, options: .regularExpression) != nil || globalTracking.contains(key) { return true }
        if (belongs(host,"facebook.com") || belongs(host,"fb.com")) && facebookTracking.contains(key) { return true }
        if (belongs(host,"instagram.com") || belongs(host,"instagr.am")) && instagramTracking.contains(key) { return true }
        if belongs(host,"tiktok.com") && tikTokTracking.contains(key) { return true }
        return key == "si" && ["youtube.com","youtu.be","spotify.com"].contains { belongs(host,$0) }
    }
    private static func trimmed(_ token: String) -> String {
        var value = token
        let pair: [Character:Character] = [")":"(","]":"[","}":"{"]
        while let last = value.last {
            if let opening = pair[last] {
                let balance = value.reduce(0) { $0 + ($1 == opening ? 1 : $1 == last ? -1 : 0) }
                if balance >= 0 { break }
            } else if !".,!?;:…".contains(last) { break }
            value.removeLast()
        }
        return value
    }
    private static func components(_ raw: String) -> URLComponents? {
        let normalized = raw.range(of: #"^https?://"#, options: [.regularExpression,.caseInsensitive]) != nil ? raw :
            (raw.hasPrefix("//") ? "https:" + raw : "https://" + raw)
        return URLComponents(string: normalized)
    }
    private static func inspect(_ raw: String, range: NSRange, standalone: Bool) -> (String, PublicShareIssue?) {
        func hidden(_ candidate: SocialVideo? = nil) -> (String, PublicShareIssue?) {
            (placeholder, .init(raw: raw, range: range, candidate: candidate))
        }
        guard var parts = components(raw), let originalHost = parts.host?.lowercased(), !originalHost.isEmpty else {
            return containsOpaque(raw) ? hidden() : (raw,nil)
        }
        let host = originalHost.hasSuffix(".") ? String(originalHost.dropLast()) : originalHost
        let entries = parts.queryItems ?? []
        if parts.user != nil || parts.password != nil { return hidden() }
        if entries.contains(where: { sensitive.contains($0.name.lowercased()) && !($0.value ?? "").isEmpty }) { return hidden() }
        let hasSignature = entries.contains { signed.contains($0.name.lowercased()) && !($0.value ?? "").isEmpty }
        if opaquePath(host, parts.percentEncodedPath) {
            // Only the exact supported HTTPS short form may be converted, and
            // never with signed/credential/private query parameters or nesting.
            let candidate: SocialVideo?
            if standalone, !hasSignature, raw.utf8.count <= 2048, raw.lowercased().hasPrefix("https://"),
               let url = URL(string: raw), let video = SocialVideo(postedURL: url), video.short,
               video.provider == .facebook || video.provider == .tiktok {
                candidate = video
            } else { candidate = nil }
            return hidden(candidate)
        }
        let tracked = entries.contains { tracking($0.name, host: host) }
        if hasSignature { return tracked || containsOpaque(raw) ? hidden() : (raw,nil) }

        // Known direct public social URLs carry a public content identifier.
        // Canonicalize locally and preserve creator/content identity, as server does.
        if parts.port == nil, ["facebook.com","www.facebook.com","m.facebook.com","instagram.com","www.instagram.com","tiktok.com","www.tiktok.com"].contains(host) {
            var clean = parts; clean.scheme = "https"; clean.host = host
            if let url = clean.url, let video = SocialVideo(postedURL: url), !video.short {
                return (video.url.absoluteString,nil)
            }
        }
        if tracked { parts.queryItems = entries.filter { !tracking($0.name,host:host) }; if parts.queryItems?.isEmpty == true { parts.queryItems = nil } }
        if containsOpaque(parts.url?.absoluteString ?? raw) { return hidden() }
        return (tracked ? (parts.url?.absoluteString ?? raw) : raw,nil)
    }
    static func inspect(_ draft: String) -> Self {
        guard draft.utf8.count <= 32_768 else {
            return .init(text: placeholder, issue: .init(raw: "", range: NSRange(location:0,length:0), candidate:nil))
        }
        guard let pattern = try? NSRegularExpression(pattern: linkPattern, options: .caseInsensitive) else {
            return .init(text: placeholder, issue: .init(raw:"",range:NSRange(location:0,length:0),candidate:nil))
        }
        let original = draft as NSString
        let range = NSRange(location:0,length:original.length)
        var edits: [(NSRange,String)] = []
        var first: PublicShareIssue? = nil
        for match in pattern.matches(in:draft,range:range) {
            let token = original.substring(with:match.range)
            let raw = trimmed(token)
            guard !raw.isEmpty else { continue }
            let rawRange = NSRange(location:match.range.location,length:raw.utf16.count)
            let previous = original.substring(to:rawRange.location).last.map(String.init) ?? ""
            let standalone = previous.range(of: precedingPattern,options:.regularExpression) == nil
            let (replacement,issue) = inspect(raw,range:rawRange,standalone:standalone)
            if first == nil { first = issue }
            if replacement != raw { edits.append((rawRange,replacement)) }
        }
        let protected = NSMutableString(string:draft)
        for (range,replacement) in edits.reversed() { protected.replaceCharacters(in:range,with:replacement) }
        return .init(text:protected as String,issue:first)
    }
    static func verifiedCanonical(_ raw: String?, provider: SocialVideo.Provider) -> URL? {
        guard provider == .facebook || provider == .tiktok, let raw, raw.utf8.count <= 2048,
              let url = URL(string:raw), let parsed = SocialVideo(postedURL:url),
              !parsed.short, parsed.provider == provider, parsed.url.absoluteString == raw else { return nil }
        return parsed.url
    }
}

// Canonical provider handoff. These values never start a network request on
// their own; only an explicit system OpenURL action leaves the app.
struct NativeProviderHandoff: Equatable, Sendable {
    let service: String
    let url: URL

    private static let roots = ["facebook.com", "fb.com", "fb.watch", "instagram.com", "instagr.am", "ig.me", "tiktok.com", "youtube.com", "youtu.be", "youtube-nocookie.com", "music.apple.com", "giphy.com"]
    private static func known(_ host:String) -> Bool {
        roots.contains { host == $0 || host.hasSuffix("." + $0) }
    }
    static func canonical(_ raw:URL) -> Self? {
        guard let parts=URLComponents(url:raw,resolvingAgainstBaseURL:false),
              parts.scheme?.lowercased() == "https", parts.user == nil, parts.password == nil, parts.port == nil,
              let host=parts.host?.lowercased(), !(parts.percentEncodedHost?.contains("%") ?? true),
              !PublicShareProtection.inspect(raw.absoluteString).blocked else{return nil}
        if let video=SocialVideo(postedURL:raw), !video.short {
            return .init(service:video.provider.rawValue,url:video.url)
        }
        if let video=YouTubeVideo(postedURL:raw) {
            return .init(service:"YouTube",url:video.watchURL)
        }
        if host == "music.apple.com", let music=AppleMusicEmbed(PublicShareProtection.inspect(raw.absoluteString).text) {
            return .init(service:"Apple Music",url:music.source)
        }
        return nil
    }
    static func linkDestination(_ raw:URL) -> URL? {
        guard let parts=URLComponents(url:raw,resolvingAgainstBaseURL:false),
              ["http","https"].contains(parts.scheme?.lowercased() ?? ""), parts.user == nil, parts.password == nil,
              let host=parts.host?.lowercased(), !host.isEmpty, !(parts.percentEncodedHost?.contains("%") ?? true),
              !PublicShareProtection.inspect(raw.absoluteString).blocked else{return nil}
        let normalizedHost=host.hasSuffix(".") ? String(host.dropLast()) : host
        if known(normalizedHost) { return canonical(raw)?.url }
        let clean=PublicShareProtection.inspect(raw.absoluteString).text
        return URL(string:clean)
    }
    static func first(in text:String) -> Self? {
        guard let expression=try? NSRegularExpression(pattern:#"(?i)(?<![A-Za-z0-9_])https://[^\s<>"'“”‘’\\]{1,2048}"#),
              text.utf8.count <= 32_768 else{return nil}
        for match in expression.matches(in:text,range:NSRange(text.startIndex...,in:text)) {
            var raw=(text as NSString).substring(with:match.range)
            while let last=raw.last, ".,!?;:…])}".contains(last) { raw.removeLast() }
            if let url=URL(string:raw),let destination=canonical(url) {return destination}
        }
        return nil
    }
}
