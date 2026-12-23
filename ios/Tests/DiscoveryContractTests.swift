import Foundation
import XCTest
@testable import GiverCore

private final class DiscoveryContractProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "discovery.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        var status = 200
        let payload: String
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        if request.httpMethod != "GET" || url.path != "/api/discovery" {
            status = 400; payload = #"{"error":"Bad request"}"#
        } else if query.isEmpty {
            payload = #"{"tags":[{"tag":"québec"}],"people":[{"id":"fixture","handle":"maple","displayName":"Maple"}]}"#
        } else if query == [URLQueryItem(name: "topic", value: "québec")] {
            payload = #"{"posts":[{"id":"p","body":"Bonjour #québec","author":{"id":"fixture","handle":"maple","displayName":"Maple"},"likeCount":0,"replyCount":0}]}"#
        } else {
            status = 404; payload = #"{"error":"Missing topic"}"#
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: ["Content-Type":"application/json","Cache-Control":"private, no-store"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class DiscoveryContractTests: XCTestCase {
    @MainActor func testCanadianDiscoveryAndExactTopicUseDedicatedEndpoint() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [DiscoveryContractProtocol.self]
        let api = GiverAPI(base: URL(string: "https://discovery.example.invalid")!, configuration: config)
        let discovery = try await api.canadianDiscovery()
        XCTAssertEqual(discovery.tags.map(\.tag), ["québec"])
        XCTAssertEqual(discovery.people.map(\.handle), ["maple"])
        let posts = try await api.canadianTopic("québec")
        XCTAssertEqual(posts.first?.body, "Bonjour #québec")
        let empty = try JSONDecoder().decode(CanadianDiscoveryResponse.self, from: Data(#"{"tags":[],"people":[]}"#.utf8))
        XCTAssertTrue(empty.tags.isEmpty && empty.people.isEmpty)
    }
}
