import Foundation
import XCTest
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import GiverCore

final class MentionContractTests: XCTestCase {
    func testPostLengthWarningPreservesEmojiAndLongDraft() {
        XCTAssertNil(PostBodyLength.problem(String(repeating: "a", count: 2000)))
        XCTAssertNil(PostBodyLength.problem(String(repeating: "a", count: 1996) + "🇨🇦"))
        XCTAssertEqual(PostBodyLength.problem(String(repeating: "a", count: 1997) + "🇨🇦"), "Post is 1 character too long. Maximum 2000. Shorten it before sending.")
        XCTAssertEqual(PostBodyLength.problem(String(repeating: "a", count: 2146)), "Post is 146 characters too long. Maximum 2000. Shorten it before sending.")
    }

    @MainActor func testOverlongGIFPostRejectedBeforeNetwork() async {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [QuoteEmojiTestProtocol.self]
        let api = GiverAPI(base: URL(string: "https://quote-emoji-test.invalid")!, configuration: config)
        do {
            try await api.publish(String(repeating: "a", count: 2146), giphyId: "validGif123")
            XCTFail("Oversized GIF draft must not be sent")
        } catch let error as APIError {
            XCTAssertEqual(error.status, 400)
            XCTAssertEqual(error.localizedDescription, "Post is 146 characters too long. Maximum 2000. Shorten it before sending.")
        } catch { XCTFail("Unexpected error: \(error)") }
    }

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

    func testComposerEmojiInsertionAndUTF16Limit() throws {
        let original = "🍁 Hello world"
        let caret = NSRange(location: "🍁 Hello".utf16.count, length: 0)
        let result = try XCTUnwrap(ComposerEmoji.inserting("👍🏽", into: original, selection: caret))
        XCTAssertEqual(result.body, "🍁 Hello👍🏽 world")
        XCTAssertEqual(result.caret.location, "🍁 Hello👍🏽".utf16.count)
        let replaced = try XCTUnwrap(ComposerEmoji.inserting("🇨🇦", into: "Hi 😀", selection: NSRange(location: 3, length: 2)))
        XCTAssertEqual(replaced.body, "Hi 🇨🇦")
        let family = try XCTUnwrap(ComposerEmoji.inserting("👨‍👩‍👧‍👦", into: "", selection: NSRange(location: 0, length: 0)))
        XCTAssertEqual(family.body, "👨‍👩‍👧‍👦")
        XCTAssertEqual(family.caret.location, family.body.utf16.count)
        let fallback = try XCTUnwrap(ComposerEmoji.inserting("❤️", into: "🍁", selection: NSRange(location: 1, length: 0)))
        XCTAssertEqual(fallback.body, "🍁❤️")
        XCTAssertNil(ComposerEmoji.inserting("🇨🇦", into: String(repeating: "a", count: 1997),
                                             selection: NSRange(location: 1997, length: 0)))
    }

    @MainActor func testQuotePublishPreservesEmoji() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [QuoteEmojiTestProtocol.self]
        let api = GiverAPI(base: URL(string: "https://quote-emoji-test.invalid")!, configuration: config)
        try await api.publish("😂 👍🏽 🇨🇦 👨‍👩‍👧‍👦", quoteOfId: "00000000-0000-4000-8000-000000000001")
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

private final class QuoteEmojiTestProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "quote-emoji-test.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        var ok = false
        var json = #"{"error":"Wrong quote payload"}"#
        if url.path == "/api/me", request.httpMethod == "GET" {
            ok = true; json = #"{"user":null,"csrf":"fixture"}"#
        } else if url.path == "/api/posts", request.httpMethod == "POST" {
            var data = request.httpBody ?? Data()
            if data.isEmpty, let stream = request.httpBodyStream {
                stream.open(); defer { stream.close() }
                var buf = [UInt8](repeating: 0, count: 4096)
                while true {
                    let n = stream.read(&buf, maxLength: 4096)
                    if n <= 0 { break }
                    data.append(contentsOf: buf.prefix(n))
                }
            }
            if let payload = try? JSONSerialization.jsonObject(with: data) as? [String: String] {
                ok = payload["body"] == "😂 👍🏽 🇨🇦 👨‍👩‍👧‍👦" &&
                     payload["quoteOfId"] == "00000000-0000-4000-8000-000000000001" &&
                     request.value(forHTTPHeaderField: "X-CSRF-Token") == "fixture"
                if ok { json = #"{"ok":true}"# }
            }
        }
        let response = HTTPURLResponse(url: url, statusCode: ok ? 200 : 400, httpVersion: "HTTP/1.1",
                                      headerFields: ["Content-Type": "application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(json.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
