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
struct GiphyItem: Decodable, Identifiable {
    let id: String
    let title: String?
    let rating: String?
    let images: GiphyImages?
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
private struct GiphySingle: Decodable { let data: GiphyItem }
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
final class NativeGiphyClient {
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
    static func requestURL(path: String, key: String, query: [URLQueryItem] = []) -> URL? {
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
        guard GiphyItem.validID(id), let url = Self.requestURL(path: "/v1/gifs/" + id, key: key, query: [.init(name: "rating", value: "pg-13")]) else { return nil }
        let result: GiphySingle = try await read(url)
        return result.data.id == id && result.data.allowed ? result.data : nil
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
