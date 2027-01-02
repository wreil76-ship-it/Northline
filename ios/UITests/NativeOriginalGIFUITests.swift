import XCTest
import UIKit

final class NativeOriginalGIFUITests: XCTestCase {
    override func setUpWithError() throws { continueAfterFailure = false }

    @MainActor private func reveal(_ element: XCUIElement, in app: XCUIApplication, up: Bool=true, requireHittable:Bool=true) -> Bool {
        for _ in 0..<10 {
            if element.exists, (!requireHittable || element.isHittable), app.frame.insetBy(dx:0,dy:65).contains(CGPoint(x:element.frame.midX,y:element.frame.midY)) { return true }
            let a=app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:up ? 0.75 : 0.25))
            let b=app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:up ? 0.25 : 0.75))
            a.press(forDuration:0.05,thenDragTo:b)
        }
        return false
    }
    @MainActor private func selectSyntheticAndConsent(_ app: XCUIApplication) {
        // This assertion covers composer state and exact upload wire bytes;
        // the iOS system Photos picker is a separate seeded-simulator check.
        let choose=app.buttons["fixture-select-original-gif"]
        XCTAssertTrue(reveal(choose,in:app))
        choose.tap()
        let rights=app.buttons["composer-gif-rights"]
        XCTAssertTrue(reveal(rights,in:app,up:false) || reveal(rights,in:app))
        XCTAssertEqual(rights.value as? String,"Not granted")
        let publish=app.buttons["publish-public-draft"]
        XCTAssertTrue(reveal(publish,in:app,requireHittable:false))
        XCTAssertFalse(publish.isEnabled)
        XCTAssertTrue(reveal(rights,in:app,up:false))
        // Real center touch of the consent row, not an accessibility-state
        // injection or coordinate aimed specifically at a small glyph.
        rights.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.5)).tap()
        expectation(for:NSPredicate { _,_ in rights.exists && (rights.value as? String) == "Granted" },evaluatedWith:rights)
        waitForExpectations(timeout:10)
        XCTAssertEqual(rights.value as? String,"Granted")
        XCTAssertTrue(reveal(publish,in:app))
        XCTAssertTrue(publish.isEnabled)
    }

    @MainActor func testPrivateOriginalGIFUploadAfterPermissionAndHomePublish() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-ordinary-gif"]
        app.launch()
        let composer=app.buttons["open-public-composer"]
        XCTAssertTrue(composer.waitForExistence(timeout:15))
        composer.tap()
        selectSyntheticAndConsent(app)
        app.buttons["publish-public-draft"].tap()
        // The debug server rejects altered GIF bytes, incorrect rights/listing
        // fields, duplicate upload, or non-community attachment IDs.
        XCTAssertTrue(app.staticTexts["Synthetic original GIF posted"].waitForExistence(timeout:15))
    }

    @MainActor func testPrivateOriginalGIFReplyWithoutPhotoOrExternalProvider() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-ordinary-gif"]
        app.launch()
        let id="00000000-0000-4000-8000-000000000001"
        let reply=app.buttons["reply-to-"+id]
        XCTAssertTrue(reveal(reply,in:app))
        reply.tap()
        selectSyntheticAndConsent(app)
        let publish=app.buttons["publish-public-draft"]
        publish.tap()
        expectation(for:NSPredicate { _,_ in !publish.exists },evaluatedWith:publish)
        waitForExpectations(timeout:15)
        let open=app.buttons["open-post-"+id]
        XCTAssertTrue(reveal(open,in:app,up:false) || reveal(open,in:app))
        open.tap()
        XCTAssertTrue(app.staticTexts["Synthetic original GIF reply posted"].waitForExistence(timeout:15))
    }
}
