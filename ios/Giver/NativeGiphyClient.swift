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
private struct GiphyList: Decodable { let data: [GiphyItem] }
private final class GiphyNoRedirect: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) { completionHandler(nil) }
}
enum GiphyNativeError: LocalizedError {
    case unavailable, invalidResponse
    var errorDescription: String? {
        switch self {
        case .unavailable: return "GIFs are not configured for iPhone yet."
        case .invalidResponse: return "GIFs could not load. Please try again."
        }
    }
}
@MainActor final class NativeGiphyClient {
    static let shared = NativeGiphyClient()
    private typealias Listener = CheckedContinuation<GiphyItem?, Error>
    private var pending: [String: [String: [Listener]]] = [:]
    private var active: [String: [String: [Listener]]] = [:]
    private var batchScheduled = false
    // Separate ephemeral session; no Giv'er cookies, no shared cache or credentials.
    private let session: URLSession
    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 15
        session = URLSession(configuration: configuration, delegate: GiphyNoRedirect(), delegateQueue: nil)
    }
    deinit { session.invalidateAndCancel() }
    nonisolated static func requestURL(path: String, key: String, query: [URLQueryItem] = []) -> URL? {
        guard !key.isEmpty else { return nil }
        var components = URLComponents()
        components.scheme = "https"
        components.host = "api.giphy.com"
        components.path = path
        components.queryItems = [URLQueryItem(name: "api_key", value: key)] + query
        return components.url
    }
    func search(_ term: String, key: String) async throws -> [GiphyItem] {
        var query = [URLQueryItem(name: "rating", value: "pg-13"), URLQueryItem(name: "limit", value: "24")]
        if !term.isEmpty { query.append(URLQueryItem(name: "q", value: term)) }
        guard let url = Self.requestURL(path: term.isEmpty ? "/v1/gifs/trending" : "/v1/gifs/search", key: key, query: query) else { throw GiphyNativeError.unavailable }
        let result: GiphyList = try await read(url)
        // Preserve returned order; refuse unexpected content ratings and unsafe or missing URLs.
        return result.data.filter { $0.allowed && $0.thumbnail != nil }
    }
    func item(_ id: String, key: String) async throws -> GiphyItem? {
        guard GiphyItem.validID(id), !key.isEmpty else { return nil }
        // Coalesce requests reaching the same display window; never keep results.
        return try await withCheckedThrowingContinuation { (listener: Listener) in
            if active[key]?[id] != nil {
                active[key, default: [:]][id, default: []].append(listener)
                return
            }
            pending[key, default: [:]][id, default: []].append(listener)
            if !batchScheduled {
                batchScheduled = true
                Task {
                    try? await Task.sleep(for: .milliseconds(60))
                    await flush()
                }
            }
        }
    }
    private func flush() async {
        let requests = pending
        pending.removeAll()
        batchScheduled = false
        for (key, items) in requests {
            for (id, listeners) in items { active[key, default: [:]][id, default: []].append(contentsOf: listeners) }
        }
        for (key, items) in requests {
            let ids = Array(items.keys)
            for start in stride(from: 0, to: ids.count, by: 20) {
                let slice = Array(ids[start..<min(start + 20, ids.count)])
                do {
                    guard let url = Self.requestURL(path: "/v1/gifs", key: key, query: [.init(name: "ids", value: slice.joined(separator: ",")), .init(name: "rating", value: "pg-13")]) else { throw GiphyNativeError.unavailable }
                    let result: GiphyList = try await read(url)
                    var allowed: [String: GiphyItem] = [:]
                    for gif in result.data where gif.allowed && slice.contains(gif.id) { allowed[gif.id] = gif }
                    for id in slice {
                        for listener in takeListeners(key: key, id: id) { listener.resume(returning: allowed[id]) }
                    }
                } catch {
                    for id in slice {
                        for listener in takeListeners(key: key, id: id) { listener.resume(throwing: error) }
                    }
                }
            }
        }
    }
    private func takeListeners(key: String, id: String) -> [Listener] {
        let listeners = active[key]?.removeValue(forKey: id) ?? []
        if active[key]?.isEmpty == true { active.removeValue(forKey: key) }
        return listeners
    }
    func image(_ url: URL) async throws -> Data {
        guard GiphyItem.mediaURL(url.absoluteString) != nil else { throw GiphyNativeError.invalidResponse }
        let (data, response) = try await session.data(from: url)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.mimeType?.hasPrefix("image/") == true, !data.isEmpty,
              data.count <= 4 * 1024 * 1024 else { throw GiphyNativeError.invalidResponse }
        return data
    }
    private func read<T: Decodable>(_ url: URL) async throws -> T {
        let (data, response) = try await session.data(from: url)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              data.count <= 8 * 1024 * 1024 else { throw GiphyNativeError.invalidResponse }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
