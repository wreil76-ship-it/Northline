import Foundation
import XCTest
@testable import GiverCore

final class FollowerAlertContractTests: XCTestCase {
    func testFollowAlertTargetsOnlyAuthorizedProfile() throws {
        let decoder = JSONDecoder()
        let raw = #"{"id":"00000000-0000-4000-8000-000000000009","kind":"follower","postId":null,"handle":"visibleactor","displayName":"Actor","createdAt":"now","unread":true,"actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor","displayName":"Actor"}}"#
        let alert = try decoder.decode(AlertEntry.self, from: Data(raw.utf8))
        XCTAssertNil(alert.conversationID)
        XCTAssertEqual(alert.followerDestination?.handle, "visibleactor")
        XCTAssertEqual(alert.action, "followed you")
        let unexpectedPost = raw.replacingOccurrences(of: #""postId":null"#, with: #""postId":"00000000-0000-4000-8000-000000000007""#)
        XCTAssertNil(try decoder.decode(AlertEntry.self, from: Data(unexpectedPost.utf8)).conversationID)
        let redacted = #"{"id":"opaque","kind":"follower","postId":null,"createdAt":"now","actorProfile":null,"unread":true}"#
        let anon = try decoder.decode(AlertEntry.self, from: Data(redacted.utf8))
        XCTAssertEqual(anon.displayName, "A member")
        XCTAssertNil(anon.conversationID)
        XCTAssertNil(anon.followerDestination)
        let mismatch = raw.replacingOccurrences(of: #""actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor""#,
            with: #""actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"otheractor""#)
        XCTAssertNil(try decoder.decode(AlertEntry.self, from: Data(mismatch.utf8)).followerDestination)
        let post = raw.replacingOccurrences(of: #""kind":"follower""#, with: #""kind":"mention""#)
            .replacingOccurrences(of: #""postId":null"#, with: #""postId":"00000000-0000-4000-8000-000000000007""#)
        let old = try decoder.decode(AlertEntry.self, from: Data(post.utf8))
        XCTAssertEqual(old.conversationID, "00000000-0000-4000-8000-000000000007")
        XCTAssertNil(old.followerDestination)
    }

    func testReactionAlertExposesSeparateAuthorizedProfileAndPostDestinations() throws {
        let raw = #"{"id":"reaction:opaque","kind":"reaction","reaction":"like","postId":"00000000-0000-4000-8000-000000000007","handle":"visibleactor","displayName":"Actor","createdAt":"now","unread":true,"actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor","displayName":"Actor"}}"#
        let decoder = JSONDecoder()
        let alert = try decoder.decode(AlertEntry.self, from: Data(raw.utf8))
        XCTAssertEqual(alert.authorizedActor?.handle, "visibleactor")
        XCTAssertEqual(alert.conversationID, "00000000-0000-4000-8000-000000000007")
        XCTAssertNil(alert.followerDestination)
        XCTAssertEqual(alert.action, "liked your post")
        let unavailable = raw.replacingOccurrences(of: #""actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor","displayName":"Actor"}"#, with: #""actorProfile":null"#)
        let hidden = try decoder.decode(AlertEntry.self, from: Data(unavailable.utf8))
        XCTAssertNil(hidden.authorizedActor)
        XCTAssertEqual(hidden.conversationID, alert.conversationID)
    }
}
