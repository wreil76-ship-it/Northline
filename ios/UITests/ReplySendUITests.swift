import XCTest
import UIKit

/// Real native controls against an isolated synthetic server. The test must
/// actually type, send, observe the posted reply and remain foregrounded.
final class ReplySendUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }
    private let rootID = "00000000-0000-4000-8000-000000000001"

    @MainActor private func reveal(_ element: XCUIElement, in app: XCUIApplication, upward: Bool = true) -> Bool {
        for _ in 0..<12 {
            if element.exists, !element.frame.isEmpty, app.frame.intersects(element.frame), element.isHittable { return true }
            let x: CGFloat = 0.07
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: upward ? 0.65 : 0.35))
            let finish = app.coordinate(withNormalizedOffset: CGVector(dx: x, dy: upward ? 0.35 : 0.65))
            start.press(forDuration: 0.08, thenDragTo: finish)
        }
        return false
    }

    @MainActor private func send(_ body: String, in app: XCUIApplication) throws {
        let reply = app.buttons["reply-to-" + rootID].firstMatch
        guard reply.waitForExistence(timeout: 30) else { XCTFail("The native feed is unavailable"); return }
        guard reveal(reply, in: app) else { XCTFail("Reply control is not reachable"); return }
        reply.tap()
        let editor = app.textViews["Reply text"].firstMatch
        guard editor.waitForExistence(timeout: 15), reveal(editor, in: app) else { XCTFail("Actual reply editor unavailable"); return }
        editor.tap()
        guard app.keyboards.firstMatch.waitForExistence(timeout: 15) else { XCTFail("Actual reply keyboard did not appear"); return }
        editor.typeText(body)
        let exact = NSPredicate { _,_ in editor.exists && (editor.value as? String) == body }
        guard XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: exact, object: nil)], timeout: 20) == .completed else {
            XCTFail("Actual typed reply was not exact"); return
        }
        let publish = app.buttons["publish-public-draft"].firstMatch
        // Use the same native accessibility tap used in the passing Jukebox
        // test, allowing XCTest to scroll the real control into view. The old
        // fixed-coordinate swipe began within the software keyboard.
        guard publish.waitForExistence(timeout: 20), publish.isEnabled else { XCTFail("Real reply Send control unavailable"); return }
        XCTAssertTrue(app.keyboards.firstMatch.exists, "Submit must start with the actual reply keyboard active")
        print("SYNTHETIC reply send frame=\(publish.frame) keyboard=\(app.keyboards.firstMatch.frame)")
        publish.tap()
    }

    @MainActor func testReplyCompactAttachmentMenuAndNoIdleExplanations() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview", "--giver-preview-text-reply"]
        app.launch()
        let reply = app.buttons["reply-to-" + rootID].firstMatch
        guard reply.waitForExistence(timeout: 30), reveal(reply, in: app) else {
            XCTFail("The reply control is not available"); return
        }
        reply.tap()
        let editor = app.textViews["Reply text"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 15))
        let media = app.buttons["composer-add-media"].firstMatch
        let gif = app.buttons["composer-add-gif"].firstMatch
        guard media.waitForExistence(timeout: 20), reveal(media, in: app) else {
            XCTFail("Combined photo/video control is not accessible"); return
        }
        XCTAssertTrue(media.isEnabled)
        XCTAssertTrue(gif.exists && gif.isEnabled)
        XCTAssertEqual(media.frame.midY, gif.frame.midY, accuracy: 3, "Both media controls must share a compact row")
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "Up to four photos,")).firstMatch.exists)
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "If a post may contain personal information,")).firstMatch.exists)
        XCTAssertFalse(app.buttons["composer-add-photos"].exists)
        XCTAssertFalse(app.buttons["composer-add-video"].exists)
        let publish = app.buttons["publish-public-draft"].firstMatch
        XCTAssertTrue(publish.exists && !publish.isEnabled, "The empty reply still cannot publish")
        media.tap()
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@", "composer-add-photos", "Photos")).firstMatch.waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@", "composer-add-video", "Video")).firstMatch.exists)
        XCTAssertEqual(app.state, .runningForeground)
    }

    @MainActor func testHomeAndThreadTextRepliesRemainForegrounded() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview", "--giver-preview-text-reply"]
        app.launch()
        try send("Synthetic Home text reply", in: app)
        let sent = app.staticTexts["Reply posted"].firstMatch
        XCTAssertTrue(sent.waitForExistence(timeout: 25), "Home must acknowledge the accepted reply")
        XCTAssertEqual(app.state, .runningForeground)
        let root = app.buttons["open-post-" + rootID].firstMatch
        guard reveal(root, in: app, upward: false) else { XCTFail("Original post not reachable after reply closes"); return }
        root.tap()
        XCTAssertTrue(app.navigationBars["Conversation"].waitForExistence(timeout: 20))
        let accepted = app.staticTexts["Synthetic Home text reply"].firstMatch
        XCTAssertTrue(accepted.waitForExistence(timeout: 20), "Server must contain the complete submitted reply")
        try send("Synthetic Thread text reply", in: app)
        let threadReply = app.staticTexts["Synthetic Thread text reply"].firstMatch
        XCTAssertTrue(threadReply.waitForExistence(timeout: 25))
        XCTAssertEqual(app.staticTexts.matching(identifier: "Synthetic Thread text reply").count, 1)
        XCTAssertEqual(app.state, .runningForeground)
    }

    @MainActor func testRejectedTextReplyPreservesDraftAndCanRetry() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview", "--giver-preview-text-reply"]
        app.launch()
        try send("Synthetic retry text reply", in: app)
        let error = app.staticTexts["Synthetic reply rejected once; try again."].firstMatch
        XCTAssertTrue(error.waitForExistence(timeout: 20))
        let editor = app.textViews["Reply text"].firstMatch
        XCTAssertEqual(editor.value as? String, "Synthetic retry text reply")
        XCTAssertEqual(app.state, .runningForeground)
        let publish = app.buttons["publish-public-draft"].firstMatch
        guard publish.waitForExistence(timeout: 20), publish.isEnabled else { XCTFail("Retry not available"); return }
        publish.tap()
        XCTAssertTrue(app.staticTexts["Reply posted"].firstMatch.waitForExistence(timeout: 25))
        XCTAssertEqual(app.state, .runningForeground)
        let root = app.buttons["open-post-" + rootID].firstMatch
        guard reveal(root, in: app, upward: false) else { XCTFail("Original post not reachable"); return }
        root.tap()
        XCTAssertTrue(app.navigationBars["Conversation"].waitForExistence(timeout: 20))
        let exact = app.staticTexts["Synthetic retry text reply"].firstMatch
        XCTAssertTrue(exact.waitForExistence(timeout: 25))
        XCTAssertEqual(app.staticTexts.matching(identifier: "Synthetic retry text reply").count, 1)
        XCTAssertEqual(app.state, .runningForeground)
    }
}
