import XCTest
import UIKit

final class NotificationReceiptUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    @MainActor private func assertBadge(_ badge: XCUIElement, _ value: String) {
        let predicate = NSPredicate { _, _ in badge.exists && (badge.value as? String ?? "") == value }
        expectation(for:predicate,evaluatedWith:badge)
        waitForExpectations(timeout:15)
    }

    @MainActor private func reveal(_ element: XCUIElement, in app: XCUIApplication) -> Bool {
        for _ in 0..<12 {
            if element.exists, element.isHittable,
               app.frame.insetBy(dx:0,dy:65).contains(CGPoint(x:element.frame.midX,y:element.frame.midY)) { return true }
            let a=app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.78))
            let b=app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.28))
            a.press(forDuration:0.05,thenDragTo:b)
        }
        return false
    }

    @MainActor private func returnFrom(_ screen: String, in app: XCUIApplication) {
        let bar = app.navigationBars[screen]
        XCTAssertTrue(bar.waitForExistence(timeout:15))
        let back = bar.buttons.firstMatch
        XCTAssertTrue(back.exists && back.isHittable)
        back.tap()
    }

    @MainActor func testOpeningSelectedAlertAndModerationLinksOnlyReadsTheirOwnRows() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview","--giver-preview-alerts","--giver-preview-notification-receipts"]
        app.launch()
        let badge = app.buttons["header-alerts"]
        XCTAssertTrue(badge.waitForExistence(timeout:15))
        let opened = app.buttons["Open conversation: replied to your post"]
        XCTAssertTrue(opened.waitForExistence(timeout:15))
        // A GET of the Alerts inbox must not consume any notification.
        assertBadge(badge,"4 unread")
        opened.tap()
        returnFrom("Conversation",in:app)
        assertBadge(badge,"3 unread")

        let approval = app.buttons["Your GIF was approved"]
        XCTAssertTrue(reveal(approval,in:app))
        approval.tap()
        let route = app.staticTexts["fixture-moderation-destination"]
        XCTAssertTrue(route.waitForExistence(timeout:15))
        XCTAssertEqual(route.label,"Synthetic moderation destination: /community-gifs?kind=gif&mine=1")
        returnFrom("Review destination",in:app)
        assertBadge(badge,"2 unread")

        let pending = app.buttons["A meme needs review"]
        XCTAssertTrue(reveal(pending,in:app))
        pending.tap()
        XCTAssertTrue(route.waitForExistence(timeout:15))
        XCTAssertEqual(route.label,"Synthetic moderation destination: /moderation/community-gifs?kind=meme")
        returnFrom("Review destination",in:app)
        assertBadge(badge,"1 unread")

        XCTAssertTrue(app.buttons["Open conversation: mentioned you"].exists)
        let markAll = app.buttons["alerts-mark-all"]
        for _ in 0..<8 {
            if markAll.exists && markAll.isHittable { break }
            app.swipeDown()
        }
        XCTAssertTrue(markAll.exists && markAll.isEnabled && markAll.isHittable)
        markAll.tap()
        assertBadge(badge,"")
    }
}
