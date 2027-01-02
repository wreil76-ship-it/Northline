import XCTest
import UIKit

/// Actual native iPad simulator coverage. Every launch uses the established
/// local fixture protocol; provider players use synthetic HTML, never media.
final class IPadLayoutUITests: XCTestCase {
    @MainActor private func launch(_ arguments: [String] = [], orientation: UIDeviceOrientation = .portrait) -> XCUIApplication {
        XCUIDevice.shared.orientation = orientation
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview"] + arguments
        app.launch()
        return app
    }

    @MainActor private func capture(_ name: String) {
        let attachment = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    // Capture native product UI, not a rotated or resized exported image.
    // Wait for the real portrait app geometry and an on-screen destination
    // after each explicit device rotation before taking an attachment.
    @MainActor private func capturePortrait(_ name:String, app:XCUIApplication, anchor:XCUIElement) {
        let ready=NSPredicate { _,_ in
            app.frame.height > app.frame.width && anchor.exists && anchor.isHittable
        }
        guard XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:ready,object:nil)],timeout:15) == .completed else {
            XCTFail("The requested portrait UI was not actually visible: " + name); return
        }
        capture(name)
    }

    @MainActor private func takeVisible(_ item: XCUIElement, in app: XCUIApplication) {
        XCTAssertTrue(item.waitForExistence(timeout: 20))
        for _ in 0..<3 where !item.isHittable { app.swipeUp() }
        XCTAssertTrue(item.isHittable)
        item.tap()
    }

    @MainActor func testFullSizeTabletNavigationAndRotationPreserveDestination() {
        let app = launch()
        let sidebar = app.staticTexts["tablet-navigation-heading"]
        XCTAssertTrue(sidebar.waitForExistence(timeout: 20))
        XCTAssertGreaterThan(app.frame.height, app.frame.width)
        let composer = app.buttons["open-public-composer"].firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout: 20))
        let feed=app.scrollViews["giver-home-feed-scroll"].firstMatch
        XCTAssertTrue(feed.waitForExistence(timeout:20))
        // Preserve the actual original tablet reading-column width assertion;
        // the new floating control itself is a 52-point button, not a row.
        XCTAssertGreaterThan(feed.frame.width, 500)
        XCTAssertLessThanOrEqual(feed.frame.width, 864)
        XCTAssertGreaterThanOrEqual(composer.frame.width,44)
        XCTAssertLessThanOrEqual(composer.frame.width,64)
        XCTAssertTrue(feed.frame.contains(composer.frame))
        capturePortrait("Giver-iPad-13-Home-Portrait",app:app,anchor:composer)
        let cabins = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Cabins")).firstMatch
        takeVisible(cabins, in: app)
        let room = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "The Jukebox")).firstMatch
        XCTAssertTrue(room.waitForExistence(timeout: 15))
        XCUIDevice.shared.orientation = .landscapeLeft
        XCTAssertTrue(room.waitForExistence(timeout: 15))
        XCTAssertGreaterThan(app.frame.width, app.frame.height)
        XCTAssertTrue(sidebar.exists)
        XCTAssertTrue(room.isHittable, "Rotation must not reset the selected navigation destination.")
        XCUIDevice.shared.orientation = .portrait
        capturePortrait("Giver-iPad-13-Cabins-Portrait",app:app,anchor:room)
        XCUIDevice.shared.orientation = .landscapeLeft
        let landscapeReady=NSPredicate { _,_ in app.frame.width > app.frame.height && room.exists && room.isHittable }
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:landscapeReady,object:nil)],timeout:15),.completed)
        app.buttons["Search"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Search"].waitForExistence(timeout: 15))
        XCUIDevice.shared.orientation = .portrait
        XCTAssertTrue(app.navigationBars["Search"].waitForExistence(timeout: 15))
        XCTAssertTrue(sidebar.exists)
        app.buttons["Home"].firstMatch.tap()
        XCTAssertTrue(composer.waitForExistence(timeout: 15))
    }

    @MainActor func testFullScreenGalleryRetainsSelectedPhotoAcrossRotation() {
        let app = launch(["--giver-preview-photo-gallery"], orientation: .landscapeLeft)
        let second = app.buttons["gallery-thumbnail-2"].firstMatch
        takeVisible(second, in: app)
        let count = app.staticTexts["gallery-page-count"].firstMatch
        XCTAssertTrue(count.waitForExistence(timeout: 15))
        XCTAssertEqual(count.label, "Photo 2 of 4")
        let area = app.descendants(matching: .any).matching(identifier: "gallery-image-area").firstMatch
        XCTAssertTrue(area.waitForExistence(timeout: 10))
        XCTAssertGreaterThan(area.frame.width, 800)
        area.swipeLeft()
        XCTAssertEqual(count.label, "Photo 3 of 4")
        XCUIDevice.shared.orientation = .portrait
        XCTAssertTrue(count.waitForExistence(timeout: 10))
        XCTAssertEqual(count.label, "Photo 3 of 4")
        capturePortrait("Giver-iPad-13-Gallery-Portrait",app:app,anchor:count)
        app.buttons["gallery-previous"].firstMatch.tap()
        XCTAssertEqual(count.label, "Photo 2 of 4")
        app.buttons["gallery-close"].firstMatch.tap()
        XCTAssertTrue(count.waitForNonExistence(timeout: 10))
        XCTAssertTrue(second.waitForExistence(timeout: 15))
        XCTAssertTrue(second.isHittable)
    }

    @MainActor func testTabletComposerPrivacyAndProfileSheet() {
        let app = launch(["--giver-preview-share-conversion"])
        takeVisible(app.buttons["open-public-composer"].firstMatch, in: app)
        let convert = app.buttons["convert-private-share"].firstMatch
        let publish = app.buttons["publish-public-draft"].firstMatch
        XCTAssertTrue(publish.waitForExistence(timeout: 15))
        XCTAssertFalse(publish.isEnabled)
        takeVisible(convert, in: app)
        // iPad may use an anchored confirmation popover rather than an iPhone action sheet.
        let confirmation = app.buttons.matching(identifier: "confirm-private-share-conversion")
        XCTAssertTrue(confirmation.firstMatch.waitForExistence(timeout: 15))
        XCTAssertFalse(app.buttons["use-clean-share"].exists)
        let confirm = confirmation.allElementsBoundByIndex.first(where: { $0.isHittable }) ?? confirmation.firstMatch
        XCTAssertTrue(confirm.isHittable)
        confirm.tap()
        let use = app.buttons["use-clean-share"].firstMatch
        XCTAssertTrue(use.waitForExistence(timeout: 15))
        XCTAssertFalse(publish.isEnabled)
        takeVisible(use, in: app)
        let editor = app.textViews["Post text"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout: 10))
        XCTAssertTrue((editor.value as? String ?? "").contains("https://www.facebook.com/reel/123456789/"))
        XCTAssertFalse((editor.value as? String ?? "").contains("ComposerFixture123"))
        XCTAssertTrue(publish.isEnabled, "Conversion never auto-publishes.")
        capturePortrait("Giver-iPad-13-Composer-Portrait",app:app,anchor:editor)
        app.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(app.buttons["account-menu"].waitForExistence(timeout: 15))
        app.buttons["account-menu"].tap()
        let profileOption=app.buttons["account-menu-profile"].firstMatch
        XCTAssertTrue(profileOption.waitForExistence(timeout:15)); profileOption.tap()
        let edit = app.buttons["editOwnProfile"].firstMatch
        XCTAssertTrue(edit.waitForExistence(timeout: 15))
        edit.tap()
        XCTAssertTrue(app.textFields["profileDisplayName"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["chooseProfilePhoto"].exists)
    }

    @MainActor func testTabletJukeboxAndManualSocialPlayerIsolation() {
        let app = launch(["--giver-preview-jukebox-apple"], orientation: .landscapeLeft)
        guard app.wait(for:.runningForeground,timeout:60) else { XCTFail("The fresh iPad app did not reach the foreground."); return }
        takeVisible(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Cabins")).firstMatch, in: app)
        takeVisible(app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "The Jukebox")).firstMatch, in: app)
        // Establish the actual route before looking for its controls. A single
        // XCTest AX query can itself stall beyond a nominal wait timeout;
        // fail the gate rather than replay any navigation or Load action.
        let route=app.navigationBars["🎵 The Jukebox"].firstMatch
        guard route.waitForExistence(timeout:30) else { XCTFail("The iPad Jukebox route did not become ready."); return }
        let presence=app.staticTexts["jukebox-presence-count"].firstMatch
        guard presence.waitForExistence(timeout:30) else { XCTFail("The actual Jukebox presence control did not become ready."); return }
        XCTAssertEqual(presence.label, "Approximately 3 active in Jukebox")
        let music = app.buttons["native-provider-handoff-Apple Music"].firstMatch
        XCTAssertTrue(music.waitForExistence(timeout:30))
        XCTAssertFalse(app.webViews.firstMatch.exists)
        XCTAssertFalse(app.staticTexts["native-provider-fixture-opened"].exists)
        takeVisible(music,in:app)
        let destination=app.staticTexts["native-provider-fixture-opened"].firstMatch
        XCTAssertTrue(destination.waitForExistence(timeout:15))
        XCTAssertEqual(destination.label,"https://music.apple.com/ca/song/synthetic-fixture/12345")
        takeVisible(app.buttons["discuss-jukebox-song"].firstMatch,in:app)
        XCTAssertTrue(app.staticTexts["jukebox-discussion-title"].waitForExistence(timeout:15))
        XCTAssertFalse(app.webViews.firstMatch.exists)
        XCUIDevice.shared.orientation = .portrait
        XCTAssertTrue(route.waitForExistence(timeout:15))
        capturePortrait("Giver-iPad-13-Jukebox-Portrait",app:app,anchor:app.staticTexts["jukebox-discussion-title"].firstMatch)
        app.terminate()

        let videos=launch(["--giver-preview-social-video"],orientation:.portrait)
        let open=videos.buttons["native-provider-handoff-Facebook"].firstMatch
        XCTAssertTrue(open.waitForExistence(timeout:75))
        XCTAssertFalse(videos.webViews.firstMatch.exists)
        XCTAssertFalse(videos.staticTexts["native-provider-fixture-opened"].exists)
        takeVisible(open,in:videos)
        let selected=videos.staticTexts["native-provider-fixture-opened"].firstMatch
        XCTAssertTrue(selected.waitForExistence(timeout:15))
        XCTAssertEqual(selected.label,"https://www.facebook.com/reel/123456789/")
        XCTAssertFalse(videos.webViews.firstMatch.exists)
    }

    @MainActor func testAccessibilityTextRetainsCompactNavigation() {
        let app = launch(["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXXXL"])
        // Intel simulator cold starts can take longer to establish an AX
        // snapshot. Wait for actual foreground and compact navigation before
        // looking for the scrollable composer; keep every layout assertion.
        XCTAssertTrue(app.wait(for:.runningForeground,timeout:60))
        let home=app.buttons["primary-tab-home"].firstMatch
        XCTAssertTrue(home.waitForExistence(timeout:75))
        XCTAssertTrue(app.buttons["account-menu"].waitForExistence(timeout:45))
        let composer = app.buttons["open-public-composer"].firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout:60))
        XCTAssertFalse(app.staticTexts["tablet-navigation-heading"].exists)
        XCTAssertTrue(home.exists)
        XCTAssertTrue(app.buttons["account-menu"].exists)
        let search=app.buttons["primary-tab-search"].firstMatch
        let bottom=app.scrollViews["giver-phone-bottom-chrome"].firstMatch
        for _ in 0..<4 where !search.isHittable { bottom.swipeLeft() }
        takeVisible(search,in:app)
        XCTAssertTrue(app.navigationBars["Search"].waitForExistence(timeout:30))
    }
}
