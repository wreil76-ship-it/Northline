import XCTest
import UIKit

final class CommunityPickerUITests:XCTestCase {
    override func setUpWithError() throws { continueAfterFailure=false }
    private let gif="00000000-0000-4000-8000-000000000401"
    private let meme="00000000-0000-4000-8000-000000000402"
    private let parent="00000000-0000-4000-8000-000000000001"
    @MainActor private func reveal(_ item:XCUIElement,in app:XCUIApplication,up:Bool=true)->Bool {
        for _ in 0..<10 {
            if item.exists,item.isHittable,app.frame.insetBy(dx:0,dy:65).contains(CGPoint(x:item.frame.midX,y:item.frame.midY)) { return true }
            let a=app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:up ? 0.75 : 0.25))
            let b=app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:up ? 0.25 : 0.75))
            a.press(forDuration:0.05,thenDragTo:b)
        };return false
    }
    @MainActor private func openPicker(_ app:XCUIApplication) {
        let add=app.buttons["composer-add-gif"]
        XCTAssertTrue(reveal(add,in:app,up:false) || reveal(add,in:app))
        add.tap()
        let community=app.buttons["Community GIFs and memes"]
        XCTAssertTrue(community.waitForExistence(timeout:10));community.tap()
        XCTAssertTrue(app.textFields["community-picker-query"].waitForExistence(timeout:10))
    }
    @MainActor func testSearchAttachApprovedGIFWithoutUploadAndPublish() {
        let app=XCUIApplication();app.launchArguments=["--giver-preview","--giver-preview-community-picker","--giver-preview-community-reduced-motion"];app.launch()
        let compose=app.buttons["open-public-composer"]
        XCTAssertTrue(compose.waitForExistence(timeout:15));compose.tap();openPicker(app)
        let initial=app.buttons["attach-community-"+gif];XCTAssertTrue(initial.waitForExistence(timeout:10))
        XCTAssertFalse(app.buttons["attach-community-00000000-0000-4000-8000-000000000498"].exists)
        let term=app.textFields["community-picker-query"];term.tap();term.typeText("red")
        app.buttons["community-picker-search"].tap()
        let media=app.images["community-asset-"+gif]
        XCTAssertTrue(media.waitForExistence(timeout:15))
        XCTAssertTrue((media.value as? String)?.hasPrefix("Still frame") == true)
        XCTAssertTrue(reveal(initial,in:app));initial.tap()
        XCTAssertTrue(app.descendants(matching:.any).matching(identifier:"composer-community-attachment").firstMatch.waitForExistence(timeout:10))
        XCTAssertFalse(app.buttons["composer-gif-rights"].exists)
        let publish=app.buttons["publish-public-draft"]
        XCTAssertTrue(reveal(publish,in:app));XCTAssertTrue(publish.isEnabled);publish.tap()
        XCTAssertTrue(app.staticTexts["Approved community GIF published"].waitForExistence(timeout:15))
    }
    @MainActor func testApprovedMemeInlineReplyCanRemoveThenReattach() {
        let app=XCUIApplication();app.launchArguments=["--giver-preview","--giver-preview-community-picker"];app.launch()
        let reply=app.buttons["reply-to-"+parent];XCTAssertTrue(reveal(reply,in:app));reply.tap()
        openPicker(app)
        let memes=app.buttons["Memes"];XCTAssertTrue(memes.waitForExistence(timeout:10));memes.tap()
        let attach=app.buttons["attach-community-"+meme];XCTAssertTrue(attach.waitForExistence(timeout:10))
        XCTAssertTrue(reveal(attach,in:app));attach.tap()
        let remove=app.buttons["Remove attachment"];XCTAssertTrue(reveal(remove,in:app,up:false)||reveal(remove,in:app));remove.tap()
        openPicker(app);let memesAgain=app.buttons["Memes"];XCTAssertTrue(memesAgain.waitForExistence(timeout:10));memesAgain.tap()
        XCTAssertTrue(attach.waitForExistence(timeout:10));XCTAssertTrue(reveal(attach,in:app));attach.tap()
        let publish=app.buttons["publish-public-draft"];XCTAssertTrue(reveal(publish,in:app));publish.tap()
        expectation(for:NSPredicate {_,_ in !publish.exists},evaluatedWith:publish);waitForExpectations(timeout:15)
        let thread=app.buttons["open-post-"+parent];XCTAssertTrue(reveal(thread,in:app,up:false)||reveal(thread,in:app));thread.tap()
        XCTAssertTrue(app.staticTexts["Approved community meme reply published"].waitForExistence(timeout:15))
    }
}
