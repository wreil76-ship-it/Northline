import Foundation
import XCTest
@testable import GiverCore

final class FollowerAlertContractTests: XCTestCase {
    func testAlertTimestampUsesWholeMinutes() {
        let now = Date(timeIntervalSince1970: 2_000_000)
        XCTAssertEqual(alertTimestampLabel(now.addingTimeInterval(10), now: now), "Just now")
        XCTAssertEqual(alertTimestampLabel(now.addingTimeInterval(-59), now: now), "Just now")
        XCTAssertEqual(alertTimestampLabel(now.addingTimeInterval(-60), now: now), "1m ago")
        XCTAssertEqual(alertTimestampLabel(now.addingTimeInterval(-179), now: now), "2m ago")
        XCTAssertEqual(alertTimestampLabel(now.addingTimeInterval(-180), now: now), "3m ago")
        XCTAssertEqual(alertTimestampLabel(now.addingTimeInterval(-3599), now: now), "59m ago")
        XCTAssertEqual(alertTimestampLabel(now.addingTimeInterval(-3600), now: now), "1h ago")
        XCTAssertEqual(alertTimestampLabel(now.addingTimeInterval(-86400), now: now), "1d ago")
    }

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

    func testNotificationFollowRequiresAuthorizedActorAndServerCapability() throws {
        let raw = #"{"id":"opaque","kind":"follower","postId":null,"handle":"visibleactor","displayName":"Actor","createdAt":"now","actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor","displayName":"Actor","followStatus":null}}"#
        let decoder = JSONDecoder()
        let open = try decoder.decode(AlertEntry.self, from: Data(raw.utf8))
        XCTAssertEqual(open.followActor?.handle, "visibleactor")
        XCTAssertNil(open.followActor?.followStatus)
        for status in ["accepted", "pending"] {
            let updated = raw.replacingOccurrences(of: #""followStatus":null"#, with: "\"followStatus\":\"\(status)\"")
            XCTAssertEqual(try decoder.decode(AlertEntry.self, from: Data(updated.utf8)).followActor?.followStatus, status)
        }
        let old = raw.replacingOccurrences(of: #", "followStatus":null"#.replacingOccurrences(of: " ", with: ""), with: "")
        XCTAssertNil(try decoder.decode(AlertEntry.self, from: Data(old.utf8)).followActor)
        let mismatch = raw.replacingOccurrences(of: #""handle":"visibleactor","displayName":"Actor","followStatus"#, with: #""handle":"otheractor","displayName":"Actor","followStatus"#)
        XCTAssertNil(try decoder.decode(AlertEntry.self, from: Data(mismatch.utf8)).followActor)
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

extension FollowerAlertContractTests {
    func testPostEditingRequiresAuthorAndUnexpiredServerDeadline() throws {
        let raw = #"{"id":"00000000-0000-4000-8000-000000000007","body":"Corrected","author":{"id":"owner","handle":"owner","displayName":"Owner"},"createdAt":"2026-12-24T12:00:00.000Z","editUntil":"2026-12-24T12:05:00.000Z","editedAt":"2026-12-24T12:01:00.000Z","hidden":false,"removed":false,"likeCount":1,"replyCount":2}"#
        let decoder=JSONDecoder()
        let post=try decoder.decode(Post.self,from:Data(raw.utf8))
        let deadline=try XCTUnwrap(parsePostDate(post.editUntil))
        XCTAssertTrue(post.canEdit(viewerID:"owner",now:deadline.addingTimeInterval(-1)))
        XCTAssertFalse(post.canEdit(viewerID:"owner",now:deadline))
        XCTAssertFalse(post.canEdit(viewerID:"reader",now:deadline.addingTimeInterval(-1)))
        XCTAssertNotNil(post.editedAt)
        let hidden=raw.replacingOccurrences(of:#""hidden":false"#,with:#""hidden":true"#)
        XCTAssertFalse(try decoder.decode(Post.self,from:Data(hidden.utf8)).canEdit(viewerID:"owner",now:deadline.addingTimeInterval(-1)))
        let legacy=raw.replacingOccurrences(of:#","editUntil":"2026-12-24T12:05:00.000Z""#,with:"")
        XCTAssertFalse(try decoder.decode(Post.self,from:Data(legacy.utf8)).canEdit(viewerID:"owner",now:deadline.addingTimeInterval(-1)))
    }
}
