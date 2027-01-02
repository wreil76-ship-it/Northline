import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct GiphyNativeConfig: Decodable {
    let pickerKey: String?
    let feedKey: String?
}
struct GiphyRendition: Decodable {
    let url: String?
    let mp4: String?
}
struct GiphyImages: Decodable {
    let fixed_width_small_still: GiphyRendition?
    let fixed_width_still: GiphyRendition?
    let original_still: GiphyRendition?
    let fixed_width: GiphyRendition?
    let original_mp4: GiphyRendition?
}
struct GiphyUser: Decodable {
    let username: String?
    let display_name: String?
}
struct GiphyItem: Decodable, Identifiable {
    let id: String
    let title: String?
    let rating: String?
    let images: GiphyImages?
    let username: String?
    let user: GiphyUser?
    let source: String?
    let source_post_url: String?
    let source_tld: String?
    let alt_text: String?

    private static func nonempty(_ value: String?) -> String? {
        guard let candidate = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !candidate.isEmpty, !candidate.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) })
        else { return nil }
        return candidate
    }
    var creator: String? {
        if let name = Self.nonempty(user?.username) ?? Self.nonempty(username) { return name.hasPrefix("@") ? name : "@" + name }
        return Self.nonempty(user?.display_name)
    }
    var sourceHost: String? {
        for value in [source_post_url, source] {
            if let value, let url = URL(string: value),
               url.scheme == "https" || url.scheme == "http", url.user == nil, url.password == nil,
               let host = url.host, !host.isEmpty {
                return host
            }
        }
        guard let domain = Self.nonempty(source_tld),
              domain.range(of: "^[A-Za-z0-9][A-Za-z0-9.-]+\\.[A-Za-z0-9]+$", options: .regularExpression) != nil
        else { return nil }
        return domain
    }
    var attribution: String? {
        let parts = [creator.map { "GIPHY: " + $0 }, sourceHost.map { "Source: " + $0 }].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
    var accessibleDescription: String { Self.nonempty(alt_text) ?? Self.nonempty(title) ?? "GIF" }

    var allowed: Bool {
        Self.validID(id) && ["g", "pg", "pg-13", "y"].contains(rating?.lowercased() ?? "")
    }
    static func validID(_ value: String) -> Bool {
        value.range(of: "^[A-Za-z0-9]{4,32}$", options: .regularExpression) != nil
    }
    static func mediaURL(_ value: String?) -> URL? {
        guard let value, let url = URL(string: value), url.scheme == "https",
              url.user == nil, url.password == nil, url.port == nil,
              let host = url.host, host.range(of: "^(i|media[0-9]?)\\.giphy\\.com$", options: .regularExpression) != nil
        else { return nil }
        return url
    }
    var thumbnail: URL? {
        Self.mediaURL(images?.fixed_width_small_still?.url) ?? still
    }
    var still: URL? {
        Self.mediaURL(images?.fixed_width_still?.url) ?? Self.mediaURL(images?.original_still?.url)
    }
    var clip: URL? {
        Self.mediaURL(images?.fixed_width?.mp4) ?? Self.mediaURL(images?.original_mp4?.mp4)
    }
}
// Legacy provider data is decode-only. There is no native GIPHY transport,
 // session, search, media fetch, or key-to-request conversion in this build.
