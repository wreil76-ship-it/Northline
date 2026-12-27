import XCTest

final class ProfileEditorUITests: XCTestCase {
    @MainActor func testOwnProfileOpensEditorAndUpdatesName() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview"]
        app.launch()
        let ownProfile = app.buttons["Your profile"]
        XCTAssertTrue(ownProfile.waitForExistence(timeout:20))
        ownProfile.tap()
        let edit = app.buttons["editOwnProfile"]
        XCTAssertTrue(edit.waitForExistence(timeout:15))
        edit.tap()
        let choosePhoto = app.buttons["chooseProfilePhoto"]
        XCTAssertTrue(choosePhoto.waitForExistence(timeout:15))
        let name = app.textFields["profileDisplayName"]
        XCTAssertTrue(name.exists)
        XCTAssertEqual(name.value as? String, "Demo Member")
        XCTAssertTrue(app.textViews["profileBio"].exists)
        let location = app.textFields["profileLocation"]
        if !location.isHittable { app.swipeUp() }
        XCTAssertTrue(location.exists)
        XCTAssertEqual(location.value as? String,"Ontario")
        if !name.isHittable { app.swipeDown() }
        name.tap()
        name.typeText(String(repeating:XCUIKeyboardKey.delete.rawValue,count:11) + "Renamed Member")
        let save = app.buttons["saveProfileChanges"]
        XCTAssertTrue(save.isEnabled)
        save.tap()
        XCTAssertTrue(app.staticTexts["Renamed Member"].waitForExistence(timeout:20))
        XCTAssertTrue(edit.exists)
    }
    @MainActor func testCanonicalFacebookCardLoadsClosesAndKeepsFallback() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview", "--giver-preview-social-video"]
        app.launch()
        let load = app.buttons["social-video-load"]
        XCTAssertTrue(load.waitForExistence(timeout:20))
        XCTAssertTrue(app.staticTexts["Facebook video"].exists)
        XCTAssertFalse(app.buttons["Close player"].exists)
        load.tap()
        let reload = app.buttons["Reload player"]
        XCTAssertTrue(reload.waitForExistence(timeout:15))
        XCTAssertTrue(app.webViews.staticTexts["Synthetic provider embed (no remote video)"].waitForExistence(timeout:10))
        XCTAssertTrue(app.webViews.staticTexts["https://joingiver.ca"].waitForExistence(timeout:10), "Facebook synthetic shell must have an HTTPS origin")
        if !reload.isHittable { app.swipeUp() }
        XCTAssertTrue(app.buttons["Close player"].exists)
        XCTAssertTrue(app.staticTexts["Open original"].exists || app.buttons["Open original"].exists || app.links["Open original"].exists)
        reload.tap()
        let close = app.buttons["Close player"]
        if !close.isHittable { app.swipeUp() }
        close.tap()
        XCTAssertTrue(load.waitForExistence(timeout:15))
    }
    @MainActor func testTikTokRemainsOffWithMetaConsentAndCanLoadManually() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview", "--giver-preview-social-video", "--giver-preview-tiktok", "--giver-preview-meta-consent"]
        app.launch()
        let load = app.buttons["social-video-load"]
        XCTAssertTrue(load.waitForExistence(timeout:20))
        XCTAssertTrue(app.staticTexts["TikTok video"].exists)
        XCTAssertTrue(app.buttons["Always show TikTok videos"].exists)
        XCTAssertFalse(app.buttons["Close player"].exists)
        load.tap()
        XCTAssertTrue(app.webViews.staticTexts["Synthetic provider embed (no remote video)"].waitForExistence(timeout:15))
        XCTAssertTrue(app.buttons["Reload player"].exists)
        let close = app.buttons["Close player"]
        if !close.isHittable { app.swipeUp() }
        close.tap()
        XCTAssertTrue(load.waitForExistence(timeout:15))
    }
    @MainActor func testPrivateShareRequiresConsentAndReviewBeforePosting() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview", "--giver-preview-share-conversion"]
        app.launch()
        let composer = app.buttons["open-public-composer"]
        XCTAssertTrue(composer.waitForExistence(timeout:20))
        composer.tap()
        let convert = app.buttons["convert-private-share"]
        XCTAssertTrue(convert.waitForExistence(timeout:15))
        let publish = app.buttons["publish-public-draft"]
        XCTAssertTrue(publish.exists)
        XCTAssertFalse(publish.isEnabled)
        XCTAssertFalse(app.buttons["use-clean-share"].exists)
        if !convert.isHittable { app.swipeUp() }
        convert.tap()
        // iOS 26 exposes the action-sheet button as nested, duplicate
        // accessibility nodes. Scope to the displayed sheet and exact ID.
        let sheet = app.sheets["Convert this sharing link privately?"].firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout:10))
        let confirmMatches = sheet.buttons.matching(identifier:"confirm-private-share-conversion")
        XCTAssertTrue(confirmMatches.firstMatch.waitForExistence(timeout:10))
        let confirm = confirmMatches.allElementsBoundByIndex.first(where: { $0.isHittable }) ?? confirmMatches.firstMatch
        XCTAssertTrue(confirm.isHittable)
        XCTAssertFalse(app.buttons["use-clean-share"].exists)
        confirm.tap()
        let use = app.buttons.matching(identifier:"use-clean-share").firstMatch
        XCTAssertTrue(use.waitForExistence(timeout:15))
        XCTAssertTrue(app.staticTexts["verified-share-url"].exists)
        XCTAssertFalse(publish.isEnabled)
        if !use.isHittable { app.swipeUp() }
        use.tap()
        XCTAssertTrue(app.staticTexts["share-conversion-status"].waitForExistence(timeout:10))
        let editor = app.textViews["Post text"]
        if !editor.isHittable { app.swipeDown() }
        let body = editor.value as? String ?? ""
        XCTAssertTrue(body.contains("https://www.facebook.com/reel/123456789/"))
        XCTAssertFalse(body.contains("ComposerFixture123"))
        XCTAssertTrue(publish.exists)
        XCTAssertTrue(publish.isEnabled, "Conversion never auto-publishes")
    }

    @MainActor func testAuthorCanRepairHiddenLinkOnlyAfterConsentAndReview() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview","--giver-preview-author-repair"]
        app.launch()
        let repair = app.buttons["repair-old-share"]
        XCTAssertTrue(repair.waitForExistence(timeout:20))
        XCTAssertFalse(app.buttons["confirm-old-share-repair"].exists)
        repair.tap()
        let sheet = app.sheets["Repair your hidden link privately?"].firstMatch
        XCTAssertTrue(sheet.waitForExistence(timeout:10))
        let matches = sheet.buttons.matching(identifier:"confirm-old-share-preview")
        XCTAssertTrue(matches.firstMatch.waitForExistence(timeout:10))
        let action = matches.allElementsBoundByIndex.first(where:{$0.isHittable}) ?? matches.firstMatch
        XCTAssertTrue(action.isHittable)
        action.tap()
        let confirm = app.buttons["confirm-old-share-repair"].firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout:15))
        XCTAssertTrue(app.staticTexts["repair-verified-url"].exists)
        XCTAssertFalse(app.buttons["social-video-load"].exists)
        if !confirm.isHittable { app.swipeUp() }
        confirm.tap()
        XCTAssertTrue(app.buttons["social-video-load"].waitForExistence(timeout:15))
        XCTAssertFalse(repair.exists)
    }

    @MainActor func testOpaqueViewerNeverRendersPlayerEvenWithPriorConsent() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview", "--giver-preview-opaque-viewer", "--giver-preview-meta-consent"]
        app.launch()
        let notice = app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@", "Link hidden to protect personal information")).firstMatch
        if !notice.waitForExistence(timeout:12) { app.swipeUp() }
        XCTAssertTrue(notice.waitForExistence(timeout:10))
        XCTAssertFalse(app.buttons["social-video-load"].exists)
        XCTAssertFalse(app.buttons["repair-old-share"].exists)
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@", "PrivateViewerToken123")).firstMatch.exists)
    }
}
