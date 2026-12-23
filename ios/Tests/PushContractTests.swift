import Foundation
import XCTest
@testable import GiverCore

final class PushContractTests: XCTestCase {
    func testPushDisabledAndIndependentCategories() throws {
        let raw = #"{"available":false,"environment":null,"preferences":{"dm":false,"reply":false,"follower":false}}"#
        let state = try JSONDecoder().decode(PushStatus.self, from: Data(raw.utf8))
        XCTAssertFalse(state.available)
        XCTAssertNil(state.environment)
        XCTAssertFalse(state.preferences.enabled)
        XCTAssertEqual(state.preferences, .off)
        let enabled = PushPreferences(dm: true, reply: false, follower: false)
        XCTAssertTrue(enabled.enabled)
        XCTAssertFalse(enabled.reply)
    }
    func testRadarIndependentAndBackwardCompatible() throws {
        let old = try JSONDecoder().decode(PushPreferences.self, from: Data(#"{"dm":false,"reply":false,"follower":false}"#.utf8))
        XCTAssertFalse(old.enabled)
        XCTAssertNil(old.radar)
        let radar = PushPreferences(dm: false, reply: false, follower: false, radar: true)
        XCTAssertTrue(radar.enabled)
        let request = PushRegistration(memberId: "synthetic", environment: "sandbox", token: "synthetic-token", dm: false, reply: false, follower: false, radar: true)
        let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(request)) as? [String:Any])
        XCTAssertEqual(payload["radar"] as? Bool, true)
        XCTAssertEqual(payload["reply"] as? Bool, false)
    }
    func testProfilePinBackwardCompatibility() throws {
        let legacy = try JSONDecoder().decode(Profile.self, from: Data(#"{"displayName":"Member","handle":"member","bio":"","canView":true}"#.utf8))
        XCTAssertNil(legacy.pinning)
        XCTAssertNil(legacy.pinnedPostId)
        let profile = try JSONDecoder().decode(Profile.self, from: Data(#"{"displayName":"Member","handle":"member","bio":"","canView":true,"pinning":true,"pinnedPostId":"00000000-0000-4000-8000-000000000007"}"#.utf8))
        XCTAssertEqual(profile.pinning, true)
        XCTAssertEqual(profile.pinnedPostId, "00000000-0000-4000-8000-000000000007")
        let restricted = try JSONDecoder().decode(Profile.self, from: Data(#"{"displayName":"Member","handle":"member","bio":"","canView":false,"pinning":true,"pinnedPostId":null}"#.utf8))
        XCTAssertNil(restricted.pinnedPostId)
        XCTAssertFalse(restricted.canView)
    }
    func testSessionBoundRegistrationAndOptOutPayload() throws {
        let registration = PushRegistration(memberId: "synthetic-member", environment: "sandbox", token: "synthetic-token", dm: true, reply: false, follower: false)
        let encoded = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(registration)) as? [String: Any])
        XCTAssertEqual(Set(encoded.keys), ["memberId", "environment", "token", "dm", "reply", "follower"])
        XCTAssertEqual(encoded["dm"] as? Bool, true)
        XCTAssertEqual(encoded["reply"] as? Bool, false)
        XCTAssertEqual(encoded["environment"] as? String, "sandbox")
        let optOut = PushRegistration(memberId: "synthetic-member", environment: "sandbox", token: nil, dm: false, reply: false, follower: false)
        let off = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(optOut)) as? [String: Any])
        XCTAssertNil(off["token"])
        XCTAssertEqual(off["dm"] as? Bool, false)
    }
}
