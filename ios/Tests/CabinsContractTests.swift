import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import GiverCore

private final class CabinsFixtureProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "cabins.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        let method = request.httpMethod ?? "GET"
        let cabin = #"{"id":"hockey","name":"Hockey","description":"Talk hockey","icon":"🏒","joined":true}"#
        let post = #"{"id":"post","body":"Hello Cabin","author":{"id":"viewer","handle":"viewer","displayName":"Viewer"},"likeCount":0,"replyCount":0,"cabinId":"hockey","cabinName":"Hockey"}"#
        var status = 200
        var payload: String
        if url.path == "/api/me" {
            payload = #"{"csrf":"fixture-only","user":{"id":"viewer","handle":"viewer","displayName":"Viewer"}}"#
        } else if url.path == "/api/cabins" && method == "GET" {
            payload = #"{"cabins":["# + cabin + #"]}"#
        } else if url.path == "/api/cabins/hockey" && method == "GET" {
            payload = #"{"cabin":"# + cabin + #","posts":["# + post + #"]}"#
        } else if url.path == "/api/cabins/hockey" && ["POST","DELETE"].contains(method),
                  request.value(forHTTPHeaderField:"X-CSRF-Token") == "fixture-only" {
            payload = #"{"cabin":"# + (method == "DELETE" ? cabin.replacingOccurrences(of:"true",with:"false") : cabin) + "}"
        } else if url.path == "/api/cabins/hockey/posts" && method == "POST",
                  request.value(forHTTPHeaderField:"X-CSRF-Token") == "fixture-only" {
            var body = request.httpBody
            if body == nil, let stream = request.httpBodyStream {
                stream.open(); defer { stream.close() }
                var data = Data(), bytes = [UInt8](repeating: 0,count:1024)
                while stream.hasBytesAvailable {
                    let n = stream.read(&bytes,maxLength:bytes.count)
                    if n <= 0 { break }
                    data.append(contentsOf:bytes.prefix(n))
                }
                body = data
            }
            let fields = body.flatMap { try? JSONSerialization.jsonObject(with:$0) as? [String:Any] } ?? [:]
            if fields["body"] as? String == "Hello Cabin", fields["replyToId"] == nil { status = 201; payload = #"{"post":"# + post + "}" }
            else { status = 400; payload = #"{"error":"Wrong post destination"}"# }
        } else {
            status = 404; payload = #"{"error":"No such endpoint"}"#
        }
        let response = HTTPURLResponse(url:url,statusCode:status,httpVersion:nil,headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:Data(payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class CabinsContractTests: XCTestCase {
    @MainActor func testCabinsJoinLeaveAndDedicatedPublication() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [CabinsFixtureProtocol.self]
        let api = GiverAPI(base:URL(string:"https://cabins.example.invalid")!,configuration:config)
        let list = try await api.cabins()
        XCTAssertEqual(list.map(\.id),["hockey"])
        let feed = try await api.cabinFeed("hockey")
        XCTAssertEqual(feed.cabin.id,"hockey")
        XCTAssertEqual(feed.posts.first?.cabinId,"hockey")
        let joined = try await api.setCabinMembership("hockey",joined:true)
        XCTAssertTrue(joined.joined)
        try await api.publish("Hello Cabin", cabinId:"hockey")
        let left = try await api.setCabinMembership("hockey",joined:false)
        XCTAssertFalse(left.joined)
        do { try await api.publish("Hello Cabin",cabinId:"old-server"); XCTFail("Never fall back to the regular post endpoint") }
        catch let error as APIError { XCTAssertEqual(error.status,404) }
        do { _ = try await api.cabinFeed("../posts"); XCTFail("Invalid path") }
        catch let error as APIError { XCTAssertEqual(error.status,400) }
        do { try await api.publish("Invalid reply",replyToId:"post",cabinId:"hockey"); XCTFail("Cannot redirect a reply") }
        catch let error as APIError { XCTAssertEqual(error.status,400) }
        let legacy = #"{"id":"post","body":"Old post","author":{"id":"viewer","handle":"viewer","displayName":"Viewer"},"likeCount":0,"replyCount":0}"#
        XCTAssertNil(try JSONDecoder().decode(Post.self,from:Data(legacy.utf8)).cabinId)
    }
}
