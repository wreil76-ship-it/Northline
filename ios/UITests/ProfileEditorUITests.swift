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
}
