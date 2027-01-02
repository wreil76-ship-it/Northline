import XCTest
import UIKit

final class CommunityAssetUITests:XCTestCase {
    override func setUpWithError() throws { continueAfterFailure=false }
    private let gif="00000000-0000-4000-8000-000000000401"
    private let meme="00000000-0000-4000-8000-000000000402"
    private let post="00000000-0000-4000-8000-000000000001"
    @MainActor private func reveal(_ element:XCUIElement,in app:XCUIApplication,up:Bool=true)->Bool {
        for _ in 0..<10 {
            if element.exists && !element.frame.isEmpty && app.frame.intersects(element.frame) && element.isHittable { return true }
            let start=app.coordinate(withNormalizedOffset:CGVector(dx:0.08,dy:up ? 0.7:0.3))
            let end=app.coordinate(withNormalizedOffset:CGVector(dx:0.08,dy:up ? 0.3:0.7))
            start.press(forDuration:0.05,thenDragTo:end)
        }
        return false
    }
    @MainActor private func frame(_ element:XCUIElement,value:String,timeout:TimeInterval=12)->Bool {
        let predicate=NSPredicate { _,_ in element.exists && element.value as? String == value }
        return XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:predicate,object:nil)],timeout:timeout) == .completed
    }
    @MainActor func testCommunityGifAnimatesInHomeAndConversationAndMemeDisplays() throws {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-community-media"]
        app.launch()
        let first=app.images["community-asset-"+gif].firstMatch
        XCTAssertTrue(first.waitForExistence(timeout:30),"Actual animated WebP must render in Home")
        XCTAssertTrue(frame(first,value:"Playing frame 0"))
        XCTAssertTrue(frame(first,value:"Playing frame 1"),"A second decoded frame must actually display")
        let toggle=app.buttons["community-toggle-"+gif].firstMatch
        XCTAssertTrue(reveal(toggle,in:app))
        toggle.tap()
        XCTAssertTrue(frame(first,value:"Still frame 0"))
        toggle.tap()
        XCTAssertTrue(frame(first,value:"Playing frame 1"))
        let image=app.images["community-asset-"+meme].firstMatch
        // Scroll to the next real feed card, which is fetched only when visible.
        for _ in 0..<8 where !image.exists { app.swipeUp() }
        XCTAssertTrue(image.waitForExistence(timeout:15),"Community meme must use the static asset route")
        XCTAssertTrue(frame(image,value:"Still frame 0"))
        let open=app.buttons["open-post-"+post].firstMatch
        XCTAssertTrue(reveal(open,in:app,up:false))
        open.tap()
        XCTAssertTrue(app.navigationBars["Conversation"].waitForExistence(timeout:20))
        XCTAssertTrue(first.waitForExistence(timeout:20))
        XCTAssertTrue(frame(first,value:"Playing frame 1"),"Conversation must render the same scoped animation")
        XCTAssertEqual(app.state,.runningForeground)
    }
    @MainActor func testCommunityGifReducedMotionShowsStillWithoutAnimation() throws {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-community-media","--giver-preview-community-reduced-motion"]
        app.launch()
        let image=app.images["community-asset-"+gif].firstMatch
        XCTAssertTrue(image.waitForExistence(timeout:30))
        XCTAssertTrue(frame(image,value:"Still frame 0"))
        let moving=NSPredicate { _,_ in image.exists && (image.value as? String)?.hasPrefix("Playing") == true }
        let expectation=XCTNSPredicateExpectation(predicate:moving,object:nil)
        expectation.isInverted=true
        XCTAssertEqual(XCTWaiter.wait(for:[expectation],timeout:2),.completed)
        XCTAssertEqual(app.state,.runningForeground)
    }
}
