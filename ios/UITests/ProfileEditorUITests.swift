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
    @MainActor func testShortFacebookCardLoadsClosesAndKeepsFallback() {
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
}
