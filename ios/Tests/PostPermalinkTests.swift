import Foundation
import XCTest
@testable import GiverCore

final class PostPermalinkTests: XCTestCase {
    private let postID = "00000000-0000-4000-8000-000000000001"
    private let replyID = "00000000-0000-4000-8000-000000000010"
    private func post(overrides: [String:Any] = [:], removing: [String] = []) throws -> Post {
        var fixture: [String:Any] = [
            "id":postID, "body":"https://example.invalid/video?privateToken=fictitious",
            "author":["id":"synthetic-member","displayName":"Synthetic","handle":"demo"],
            "likeCount":0,"replyCount":0,"hidden":false,"removed":false,"piiFlags":[String]()
        ]
        for (k,v) in overrides { fixture[k] = v }
        for k in removing { fixture.removeValue(forKey:k) }
        return try JSONDecoder().decode(Post.self,from:JSONSerialization.data(withJSONObject:fixture))
    }
    func testCanonicalPostAndReplyURLsContainOnlyOpaqueID() throws {
        let original = try post()
        XCTAssertEqual(original.canonicalPermalink,"https://joingiver.ca/p/" + postID)
        let reply = try post(overrides:["id":replyID,"replyToId":postID])
        XCTAssertEqual(reply.canonicalPermalink,"https://joingiver.ca/p/" + replyID)
        let url = try XCTUnwrap(URLComponents(string:XCTUnwrap(reply.canonicalPermalink)))
        XCTAssertEqual(url.scheme,"https"); XCTAssertEqual(url.host,"joingiver.ca")
        XCTAssertNil(url.query); XCTAssertNil(url.fragment); XCTAssertNil(url.user); XCTAssertNil(url.password)
    }
    func testMalformedIDAndRedactedOrUncertainPostFailClosed() throws {
        for id in ["../" + postID, postID + "?session=fictitious", "https://example.invalid/" + postID, "", "not-a-post-id"] {
            XCTAssertNil(try post(overrides:["id":id]).canonicalPermalink)
        }
        for key in ["hidden","removed"] {
            XCTAssertNil(try post(overrides:[key:true]).canonicalPermalink)
            XCTAssertNil(try post(removing:[key]).canonicalPermalink)
        }
        XCTAssertNil(try post(overrides:["piiFlags":["synthetic"]]).canonicalPermalink)
        XCTAssertNil(try post(removing:["piiFlags"]).canonicalPermalink)
        for state in ["pending","rejected","unknown"] {
            XCTAssertNil(try post(overrides:["mediaReviewStatus":state]).canonicalPermalink)
        }
    }
}
