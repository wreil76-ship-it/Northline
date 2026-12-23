import Foundation
import XCTest
@testable import GiverCore

private final class SafetyControlsContractProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "safety.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        var status = 200
        let data: String
        var body = request.httpBody
        if body == nil, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var bytes = [UInt8](repeating: 0, count: 1024)
            var read = Data()
            while stream.hasBytesAvailable {
                let n = stream.read(&bytes, maxLength: bytes.count)
                if n <= 0 { break }
                read.append(contentsOf: bytes.prefix(n))
            }
            body = read
        }
        if request.httpMethod == "GET" && url.path == "/api/me" {
            data = #"{"user":{"id":"member1","handle":"tester","displayName":"Test Member"},"csrf":"synthetic-csrf"}"#
        } else if request.httpMethod == "GET" && url.path == "/api/moderation" &&
            URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems == [.init(name:"status",value:"active"),.init(name:"category",value:"hate"),.init(name:"page",value:"2")] {
            data = #"{"reports":[{"id":"report1","category":"hate","status":"open","details":"Synthetic","reporter_handle":"tester","target_type":"message","created_at":"2026-12-23T00:00:00Z","pii_flags":["phone"]}],"counts":{"open":2,"reviewing":1,"closed":3,"urgent":1},"hasMore":false,"page":2}"#
        } else if request.value(forHTTPHeaderField:"X-CSRF-Token") != "synthetic-csrf" ||
                    request.value(forHTTPHeaderField:"Origin") != "https://safety.example.invalid" {
            status = 403; data = #"{"error":"Missing protected write headers"}"#
        } else if request.httpMethod == "DELETE" && url.path == "/api/posts/00000000-0000-4000-8000-000000000001" {
            data = #"{"ok":true}"#
        } else if request.httpMethod == "POST" && url.path == "/api/users/peer/relate",
                  let body, let decoded = try? JSONDecoder().decode([String:String].self,from:body), let action = decoded["action"], decoded.count == 1,
                  ["mute","unmute"].contains(action) {
            data = action == "mute" ? #"{"muted":true}"# : #"{"muted":false}"#
        } else {
            status = 404; data = #"{"error":"Post not found."}"#
        }
        let response = HTTPURLResponse(url:url,statusCode:status,httpVersion:nil,headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:Data(data.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class SafetyControlsContractTests: XCTestCase {
    @MainActor func testQueueAndProtectedSafetyWrites() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [SafetyControlsContractProtocol.self]
        let api = GiverAPI(base:URL(string:"https://safety.example.invalid")!,configuration:config)
        _ = try await api.viewer()
        let queue = try await api.moderationQueue(status:"active",category:"hate",page:2)
        XCTAssertEqual(queue.counts?.open,2)
        XCTAssertEqual(queue.counts?.urgent,1)
        XCTAssertEqual(queue.reports.first?.target_type,"message")
        XCTAssertEqual(queue.reports.first?.pii_flags,["phone"])
        XCTAssertEqual(queue.hasMore,false)
        XCTAssertEqual(queue.page,2)
        try await api.deleteOwnPost("00000000-0000-4000-8000-000000000001")
        do {
            try await api.deleteOwnPost("00000000-0000-4000-8000-000000000002")
            XCTFail("Deletion must respect server authorization")
        } catch let error as APIError { XCTAssertEqual(error.status,404) }
        do {
            try await api.deleteOwnPost("../bad")
            XCTFail("Invalid references must not become URLs")
        } catch let error as APIError { XCTAssertEqual(error.status,400) }
        let muted = try await api.setMute("peer",muted:true)
        let unmuted = try await api.setMute("peer",muted:false)
        XCTAssertTrue(muted)
        XCTAssertFalse(unmuted)
        do {
            _ = try await api.setMute("../bad",muted:true)
            XCTFail("Invalid handles must not become URLs")
        } catch let error as APIError { XCTAssertEqual(error.status,400) }
    }

    func testReportCategoryNames() throws {
        XCTAssertEqual(ReportCategory.nonconsensualIntimateImagery.rawValue,"nonconsensual_intimate_imagery")
        XCTAssertTrue(ReportCategory.nonconsensualIntimateImagery.priorityReview)
        XCTAssertTrue(ReportCategory.graphicViolence.priorityReview)
        XCTAssertEqual(ReportCategory.sexualContent.title,"Explicit Sexual Content")
        XCTAssertFalse(ReportCategory.spam.priorityReview)
        let profile = try JSONDecoder().decode(Profile.self, from: Data(#"{"displayName":"Peer","handle":"peer","bio":"","canView":true,"muted":true}"#.utf8))
        XCTAssertEqual(profile.muted,true)
    }
}
