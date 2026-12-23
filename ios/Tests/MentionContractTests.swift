import Foundation
import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import GiverCore

final class MentionContractTests: XCTestCase {
    func testCaretPreservesDraftAndUTF16() throws {
        let original = "🍁 Hi @tarxyz there"
        let location = ("🍁 Hi @tar" as NSString).length
        let draft = try XCTUnwrap(MentionDraft.current(in: original, selection: NSRange(location: location, length: 0)))
        XCTAssertEqual(draft.query, "tar")
        let result = try XCTUnwrap(draft.completing(original, with: "targetpublic"))
        XCTAssertEqual(result.body, "🍁 Hi @targetpublic there")
        XCTAssertEqual(result.caret.location, ("🍁 Hi @targetpublic" as NSString).length)
        XCTAssertNil(draft.completing(original, with: "../profile"))
        XCTAssertNil(MentionDraft.current(in: original, selection: NSRange(location: location, length: 1)))
        let email = "name@target"
        XCTAssertNil(MentionDraft.current(in: email, selection: NSRange(location: (email as NSString).length,length: 0)))
        let link = "https://example.com/?q=@tar"
        XCTAssertNil(MentionDraft.current(in: link, selection: NSRange(location: (link as NSString).length,length: 0)))
    }

    func testExplicitTagsAndSafeRoutes() throws {
        let text = "Hi @targetpublic @TARGETFOLLOWS; email@targetprivate https://example.com/?q=@targethidden"
        XCTAssertEqual(nativeMentionRanges(text).map(\.handle), ["targetpublic","targetfollows"])
        XCTAssertEqual(mentionProfileHandle(try XCTUnwrap(URL(string:"giver-mention://profile/targetpublic"))), "targetpublic")
        XCTAssertNil(mentionProfileHandle(try XCTUnwrap(URL(string:"https://other.invalid/profile/targetpublic"))))
        XCTAssertNil(mentionProfileHandle(try XCTUnwrap(URL(string:"giver-mention://profile/x/targetpublic"))))
        XCTAssertNil(mentionProfileHandle(try XCTUnwrap(URL(string:"giver-mention://profile/targetpublic?x=1"))))
    }

    @MainActor func testAutocompleteDedicatedAPIAndUntrustedResponse() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [MentionTestProtocol.self]
        let api = GiverAPI(base: URL(string: "https://mention-test.invalid")!, configuration: config)
        let suggestions = try await api.mentionSuggestions("TAR")
        XCTAssertEqual(suggestions.map(\.handle), ["targetpublic"])
        let invalid = try await api.mentionSuggestions("../test")
        XCTAssertTrue(invalid.isEmpty)
    }
}

private final class MentionTestProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "mention-test.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
        let valid = request.httpMethod == "GET" && url.path == "/api/mentions" &&
            query == [URLQueryItem(name: "q", value: "tar")]
        let json = valid ? #"{"people":[{"handle":"targetpublic","displayName":"Target Public"},{"handle":"../bad","displayName":"Bad"}]}"# : #"{"error":"Unexpected path"}"#
        let response = HTTPURLResponse(url:url,statusCode:valid ? 200 : 400,httpVersion:"HTTP/1.1",
            headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:Data(json.utf8)); client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
