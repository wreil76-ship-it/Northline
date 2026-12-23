import XCTest
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import GiverCore

final class YouthSafetyContractTests: XCTestCase {
    func testAgePolicyAndLegacyMemberDecoding() throws {
        let old = #"{"id":"member","handle":"sample","displayName":"Sample"}"#
        XCTAssertNil(try JSONDecoder().decode(Member.self, from: Data(old.utf8)).agePolicy)
        XCTAssertTrue(try JSONDecoder().decode(AgePolicyState.self, from: Data(#"{"enabled":true,"access":"teen","canRedeclare":false}"#.utf8)).restricted)
        XCTAssertTrue(try JSONDecoder().decode(AgePolicyState.self, from: Data(#"{"enabled":true,"access":"declare","canRedeclare":true}"#.utf8)).restricted)
        XCTAssertTrue(try JSONDecoder().decode(AgePolicyState.self, from: Data(#"{"enabled":true,"access":"ineligible","canRedeclare":false}"#.utf8)).restricted)
        XCTAssertTrue(try JSONDecoder().decode(AgePolicyState.self, from: Data(#"{"enabled":false,"access":"teen","canRedeclare":false}"#.utf8)).restricted)
        XCTAssertFalse(try JSONDecoder().decode(AgePolicyState.self, from: Data(#"{"enabled":false,"access":"normal","canRedeclare":false}"#.utf8)).restricted)
    }
    func testSignupBirthDateOnlyWhenProvided() throws {
        let old = SignupInput(handle:"sample", displayName:"Sample", email:"example@example.invalid", password:"synthetic123")
        let original = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(old)) as? [String:String])
        XCTAssertEqual(Set(original.keys), ["handle","displayName","email","password"])
        let gated = SignupInput(handle:"sample", displayName:"Sample", email:"example@example.invalid", password:"synthetic123", birthDate:"2011-06-15")
        let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(gated)) as? [String:String])
        XCTAssertEqual(payload["birthDate"], "2011-06-15")
    }
    @MainActor func testDeclarationAndTeenFeedUseOnlyDedicatedAPI() async throws {
        YouthProtocol.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [YouthProtocol.self]
        let api = GiverAPI(base: URL(string:"https://youth-preview.invalid")!, configuration:config)
        let available = try await api.agePolicyAvailable()
        XCTAssertTrue(available)
        let member = try await api.viewer()
        XCTAssertEqual(member?.agePolicy?.access, .declare)
        let restricted = try await api.declareAge(birthDate:"2011-06-15")
        XCTAssertEqual(restricted.agePolicy?.access, .teen)
        let feed = try await api.youthFeed()
        let reports = try await api.youthReports()
        XCTAssertEqual(feed.first?.body, "Reviewed synthetic post")
        XCTAssertEqual(reports.count, 0)
        try await api.youthAction(id:"00000000-0000-4000-8000-000000000001", action:"report", category:"spam")
        let paths = YouthProtocol.paths()
        XCTAssertEqual(paths, ["/api/age/policy","/api/me","/api/age/declaration","/api/me","/api/youth/feed","/api/youth/report","/api/youth/report"])
    }
}
private final class YouthProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var seen: [String] = []
    private static var declared = false
    static func reset() { lock.lock(); defer { lock.unlock() }; seen=[]; declared=false }
    static func paths() -> [String] { lock.lock(); defer { lock.unlock() }; return seen }
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "youth-preview.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url, let client else { return }
        Self.lock.lock(); Self.seen.append(url.path)
        var status = 200
        var response = ""
        func payload() -> [String:Any]? {
            if let data = request.httpBody { return (try? JSONSerialization.jsonObject(with:data)) as? [String:Any] }
            if let stream = request.httpBodyStream {
                stream.open(); defer { stream.close() }
                var data = Data(), buffer = [UInt8](repeating:0,count:1024)
                while stream.hasBytesAvailable {
                    let count = stream.read(&buffer,maxLength:1024); if count <= 0 { break }
                    data.append(contentsOf:buffer.prefix(count))
                }
                return (try? JSONSerialization.jsonObject(with:data)) as? [String:Any]
            }
            return nil
        }
        switch url.path {
        case "/api/age/policy": response = #"{"enabled":true}"#
        case "/api/me":
            response = Self.declared
                ? #"{"user":{"id":"member","handle":"demo","displayName":"Demo","agePolicy":{"enabled":true,"access":"teen","canRedeclare":false}},"csrf":"synthetic"}"#
                : #"{"user":{"id":"member","handle":"demo","displayName":"Demo","agePolicy":{"enabled":true,"access":"declare","canRedeclare":true}},"csrf":"synthetic"}"#
        case "/api/age/declaration":
            let body = payload()
            if request.httpMethod == "POST", request.value(forHTTPHeaderField:"x-csrf-token") == "synthetic",
               let body, Set(body.keys) == ["birthDate"], body["birthDate"] as? String == "2011-06-15" {
                Self.declared=true; response = #"{"agePolicy":{"enabled":true,"access":"teen","canRedeclare":false}}"#
            } else { status=400; response = #"{"error":"Wrong declaration request"}"# }
        case "/api/youth/feed":
            if Self.declared { response = #"{"posts":[{"id":"00000000-0000-4000-8000-000000000001","body":"Reviewed synthetic post","approvedAt":"2026-12-20"}]}"# }
            else { status=403; response = #"{"error":"Unavailable"}"# }
        case "/api/youth/report":
            if request.httpMethod == "GET" { response = #"{"reports":[]}"# }
            else if let body=payload(), Set(body.keys)==["id","action","category"],
               body["action"] as? String == "report", body["category"] as? String == "spam" {response = #"{"ok":true}"#}
            else {status=400;response = #"{"error":"Wrong report request"}"#}
        default: status=404; response = #"{"error":"Synthetic only"}"#
        }
        Self.lock.unlock()
        let result = HTTPURLResponse(url:url,statusCode:status,httpVersion:"HTTP/1.1",headerFields:["Content-Type":"application/json"])!
        client.urlProtocol(self,didReceive:result,cacheStoragePolicy:.notAllowed)
        client.urlProtocol(self,didLoad:Data(response.utf8)); client.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
