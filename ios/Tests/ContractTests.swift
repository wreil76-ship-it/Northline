import Foundation
import XCTest
@testable import GiverCore

final class ContractTests: XCTestCase {
    func testFeedDecodesWebPayload() throws {
        let data = Data("""
        {"posts":[{"id":"post1","body":"Hi","author":{"id":"one","handle":"tester","displayName":"Test"},
        "giphyId":null,"mediaId":null,"boostedBy":null,"likeCount":2,"replyCount":1}]}
        """.utf8)
        let feed = try JSONDecoder().decode(Feed.self, from: data)
        XCTAssertEqual(feed.posts.first?.author.handle, "tester")
        XCTAssertEqual(feed.posts.first?.replyCount, 1)
    }

    func testReportTargetsAndCategoryValues() throws {
        let input = ReportInput(targetType: "profile", category: ReportCategory.doxxing.rawValue,
                                details: "Test note", postId: nil, handle: "tester")
        let decoded = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: String])
        XCTAssertEqual(decoded, ["targetType": "profile", "category": "doxxing", "details": "Test note", "handle": "tester"])
        XCTAssertEqual(Set(ReportCategory.allCases.map(\.rawValue)), ["doxxing", "harassment", "threats", "impersonation", "spam"])
    }

    func testReportStatusAndModeratorNote() throws {
        let data = Data("""
        {"reports":[{"id":"r1","category":"threats","status":"resolved","target_type":"post",
        "target_handle":"tester","outcome":"removed","moderator_note":"Thanks for the report."}]}
        """.utf8)
        let report = try XCTUnwrap(JSONDecoder().decode(Reports.self, from: data).reports.first)
        XCTAssertEqual(report.status, "resolved")
        XCTAssertEqual(report.outcome, "removed")
        XCTAssertNotNil(report.moderator_note)
    }

    func testSignedOutViewerDecodes() throws {
        let data = Data(#"{"user":null,"csrf":"test-csrf"}"#.utf8)
        XCTAssertNil(try JSONDecoder().decode(Viewer.self, from: data).user)
    }
}
