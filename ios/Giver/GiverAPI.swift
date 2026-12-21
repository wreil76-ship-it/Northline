import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

struct Member: Decodable { let id, handle, displayName: String }
struct Viewer: Decodable { let user: Member?; let csrf: String }
struct Profile: Decodable {
    let displayName, handle, bio: String
    let canView: Bool
    let followers, following: Int?
}
struct ProfileResponse: Decodable { let profile: Profile; let posts: [Post] }
struct Feed: Decodable { let posts: [Post] }
struct Post: Decodable, Identifiable {
    let id, body: String
    let author: Member
    let giphyId, mediaId, boostedBy: String?
    let likeCount, replyCount: Int
}
struct Reports: Decodable { let reports: [SafetyReport] }
struct SafetyReport: Decodable, Identifiable {
    let id, category, status: String
    let target_type: String
    let target_handle, outcome, moderator_note: String?
}
struct Reply: Decodable { let ok: Bool? }
struct ReportInput: Encodable {
    let targetType, category, details: String
    let postId, handle: String?
}
enum ReportCategory: String, CaseIterable, Identifiable {
    case doxxing, harassment, threats, impersonation, spam
    var id: String { rawValue }
}
enum FeedTab: String, CaseIterable, Identifiable {
    case latest, following
    var id: String { rawValue }
}
struct APIError: LocalizedError {
    let status: Int
    let message: String
    var errorDescription: String? { message }
}
private struct ServerError: Decodable { let error: String }
private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor final class GiverAPI {
    nonisolated static let production = URL(string: "https://northline.fly.dev")!
    private let base: URL
    private let session: URLSession
    private var csrf: String?
    init(base: URL = GiverAPI.production, configuration: URLSessionConfiguration = .default) {
        self.base = base
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 25
        configuration.timeoutIntervalForResource = 45
        session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }

    func viewer() async throws -> Member? {
        let result: Viewer = try await read("/api/me")
        csrf = result.csrf
        return result.user
    }
    func signIn(login: String, password: String) async throws -> Member {
        let _: Reply = try await write("/api/auth/login", ["login": login, "password": password], protected: false)
        guard let member = try await viewer() else {
            throw APIError(status: 401, message: "Sign in could not be completed.")
        }
        return member
    }
    func signOut() async throws {
        let _: Reply = try await write("/api/auth/logout", [String: String]())
        csrf = nil
    }
    func deleteAccount(confirmation: String) async throws {
        let _: Reply = try await write("/api/account", ["confirm": confirmation], method: "DELETE")
        csrf = nil
    }
    func profile(_ handle: String) async throws -> ProfileResponse {
        try validateHandle(handle)
        return try await read("/api/users/\(handle)")
    }
    func feed(_ tab: FeedTab) async throws -> [Post] {
        let result: Feed = try await read("/api/feed", query: [URLQueryItem(name: "tab", value: tab.rawValue)])
        return result.posts
    }
    func publish(_ body: String) async throws {
        let _: Reply = try await write("/api/posts", ["body": body])
    }
    func reports() async throws -> [SafetyReport] {
        let result: Reports = try await read("/api/reports")
        return result.reports
    }
    func report(_ input: ReportInput) async throws {
        let _: Reply = try await write("/api/reports", input)
    }
    func block(_ handle: String) async throws {
        try validateHandle(handle)
        let _: Reply = try await write("/api/users/\(handle)/relate", ["action": "block"])
    }
    private func validateHandle(_ handle: String) throws {
        guard handle.range(of: "^[a-z0-9._]{3,20}$", options: .regularExpression) != nil else {
            throw APIError(status: 400, message: "Invalid account handle.")
        }
    }
    private func read<T: Decodable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
        try await send(path, query: query)
    }
    private func write<T: Decodable, Payload: Encodable>(_ path: String, _ payload: Payload, protected: Bool = true, method: String = "POST") async throws -> T {
        if protected && csrf == nil { _ = try await viewer() }
        return try await send(path, body: JSONEncoder().encode(payload), protected: protected, method: method)
    }
    private func send<T: Decodable>(_ path: String, query: [URLQueryItem] = [], body: Data? = nil,
                                     protected: Bool = false, method: String = "GET") async throws -> T {
        guard var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else { throw URLError(.badURL) }
        parts.path = path
        parts.queryItems = query.isEmpty ? nil : query
        guard let url = parts.url else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.httpMethod = method
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(base.absoluteString, forHTTPHeaderField: "Origin")
            if protected {
                guard let csrf else { throw APIError(status: 401, message: "Sign in to continue.") }
                request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
            }
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 401 { csrf = nil }
            let message = (try? JSONDecoder().decode(ServerError.self, from: data))?.error
            throw APIError(status: http.statusCode, message: message ?? "Giv’er couldn’t complete this request. Try again.")
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
