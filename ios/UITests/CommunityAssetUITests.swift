import XCTest
import UIKit

final class CommunityAssetUITests:XCTestCase {
    override func setUpWithError() throws { continueAfterFailure=false }
    private let gif="00000000-0000-4000-8000-000000000401"
    private let meme="00000000-0000-4000-8000-000000000402"
    private let post="00000000-0000-4000-8000-000000000001"
    private enum Pixel:String,Hashable { case red, blue, green, other }
    @MainActor private func reveal(_ element:XCUIElement,in app:XCUIApplication,up:Bool=true,requireHittable:Bool=true)->Bool {
        for _ in 0..<10 {
            if element.exists {
                let frame=element.frame, window=app.frame
                let center=CGPoint(x:frame.midX,y:frame.midY)
                // A passive image need not be tappable. Its center must be
                // genuinely visible inside the current screen before capture.
                if !frame.isEmpty,window.insetBy(dx:0,dy:75).contains(center),
                   !requireHittable || element.isHittable { return true }
            }
            // The middle reading column works on both phone and sidebar iPad.
            let start=app.coordinate(withNormalizedOffset:CGVector(dx:0.55,dy:up ? 0.7:0.3))
            let end=app.coordinate(withNormalizedOffset:CGVector(dx:0.55,dy:up ? 0.3:0.7))
            start.press(forDuration:0.05,thenDragTo:end)
        }
        return false
    }
    // Sample actual screen pixels, not an animation timer or accessibility
    // label: XCTest polls AX at about one second, which can alias short GIFs.
    // The debug-only fixtures are original solid red, blue and green frames.
    @MainActor private func renderedPixel(_ element:XCUIElement)->Pixel {
        guard element.exists,let image=element.screenshot().image.cgImage,
              let center=image.cropping(to:CGRect(x:image.width/2,y:image.height/2,width:1,height:1)),
              let context=CGContext(data:nil,width:1,height:1,bitsPerComponent:8,bytesPerRow:4,
                                    space:CGColorSpaceCreateDeviceRGB(),
                                    bitmapInfo:CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue) else { return .other }
        context.draw(center,in:CGRect(x:0,y:0,width:1,height:1))
        guard let rgba=context.data?.assumingMemoryBound(to:UInt8.self) else { return .other }
        let r=rgba[0],g=rgba[1],b=rgba[2]
        if r>180 && g<100 && b<100 { return .red }
        if b>180 && r<100 && g<100 { return .blue }
        if g>180 && r<100 && b<100 { return .green }
        return .other
    }
    @MainActor private func observe(_ element:XCUIElement,seconds:TimeInterval,untilAnimated:Bool=false)->[Pixel] {
        let deadline=Date().addingTimeInterval(seconds)
        var samples:[Pixel]=[]
        repeat {
            samples.append(renderedPixel(element))
            if untilAnimated,samples.contains(.red),samples.contains(.blue) { break }
            // Use variable sampling intervals to avoid repeatedly observing
            // the same phase of the normalized 900ms / 700ms loop.
            let delay=samples.count % 2 == 0 ? 0.23 : 0.11
            RunLoop.current.run(until:Date().addingTimeInterval(delay))
        } while Date()<deadline || samples.count<2
        print("SYNTHETIC rendered pixels: \(samples.map(\.rawValue)), final AX value: \(String(describing:element.value))")
        return samples
    }
    @MainActor private func assertAnimation(_ element:XCUIElement,context:String) {
        let samples=observe(element,seconds:12,untilAnimated:true)
        XCTAssertTrue(samples.contains(.red) && samples.contains(.blue),
                      "\(context) must display both actual decoded colors, not just report playback. Observed \(samples), value \(String(describing:element.value))")
    }
    @MainActor private func assertStill(_ element:XCUIElement,expected:Pixel,context:String) {
        let samples=observe(element,seconds:2.2)
        XCTAssertGreaterThanOrEqual(samples.count,2)
        XCTAssertTrue(samples.allSatisfy { $0==expected },"\(context) expected only \(expected), observed \(samples)")
        XCTAssertTrue((element.value as? String)?.hasPrefix("Still frame 0") == true)
    }
    @MainActor func testCommunityGifAnimatesInHomeAndConversationAndMemeDisplays() throws {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-community-media"]
        app.launch()
        let first=app.images["community-asset-"+gif].firstMatch
        XCTAssertTrue(first.waitForExistence(timeout:30),"Actual animated WebP must render in Home")
        XCTAssertTrue(reveal(first,in:app,requireHittable:false))
        assertAnimation(first,context:"Home animation")
        let toggle=app.buttons["community-toggle-"+gif].firstMatch
        XCTAssertTrue(reveal(toggle,in:app),"A two-frame native GIF must provide a playback control")
        XCTAssertEqual(toggle.label,"Pause GIF")
        XCTAssertGreaterThanOrEqual(toggle.frame.width,44)
        XCTAssertGreaterThanOrEqual(toggle.frame.height,44)
        print("SYNTHETIC pause target: frame=\(toggle.frame), hittable=\(toggle.isHittable), value=\(String(describing:first.value))")
        toggle.tap()
        let paused=NSPredicate(format:"label == %@","Play GIF")
        let pauseResult=XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:paused,object:toggle)],timeout:5)
        // Keep the exact Pause state and actual still pixels mandatory. If a
        // tap lands on the background card or AX remains stale, report which
        // control/image and conversation screen are present before failing.
        if pauseResult != .completed {
            print("SYNTHETIC pause failure: toggle=\(toggle.debugDescription), image=\(first.debugDescription), conversation=\(app.navigationBars["Conversation"].exists)")
        }
        XCTAssertEqual(pauseResult,.completed)
        XCTAssertTrue(reveal(first,in:app,up:false,requireHittable:false))
        assertStill(first,expected:.red,context:"Paused GIF")
        XCTAssertTrue(reveal(toggle,in:app))
        XCTAssertGreaterThanOrEqual(toggle.frame.width,44)
        XCTAssertGreaterThanOrEqual(toggle.frame.height,44)
        XCTAssertEqual(toggle.label,"Play GIF")
        // Tap near the label's top edge, not the text glyph center, to prove
        // the expanded 44-point control is genuinely interactive.
        toggle.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.15)).tap()
        XCTAssertTrue(reveal(first,in:app,up:false,requireHittable:false))
        assertAnimation(first,context:"Resumed GIF")
        let image=app.images["community-asset-"+meme].firstMatch
        // Scroll to the next real feed card, fetched only when visible.
        XCTAssertTrue(reveal(image,in:app,requireHittable:false),"Community meme must use the static asset route")
        assertStill(image,expected:.green,context:"Static community meme")
        let open=app.buttons["open-post-"+post].firstMatch
        XCTAssertTrue(reveal(open,in:app,up:false))
        open.tap()
        XCTAssertTrue(app.navigationBars["Conversation"].waitForExistence(timeout:20))
        XCTAssertTrue(first.waitForExistence(timeout:20))
        XCTAssertTrue(reveal(first,in:app,requireHittable:false))
        assertAnimation(first,context:"Conversation animation")
        XCTAssertEqual(app.state,.runningForeground)
    }
    @MainActor func testCommunityGifReducedMotionShowsStillWithoutAnimation() throws {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-community-media","--giver-preview-community-reduced-motion"]
        app.launch()
        let image=app.images["community-asset-"+gif].firstMatch
        XCTAssertTrue(image.waitForExistence(timeout:30))
        XCTAssertTrue(reveal(image,in:app,requireHittable:false))
        assertStill(image,expected:.red,context:"Reduced Motion")
        let toggle=app.buttons["community-toggle-"+gif].firstMatch
        XCTAssertTrue(reveal(toggle,in:app),"Reduced Motion must retain the opt-in control for a two-frame GIF")
        XCTAssertEqual(toggle.label,"Play GIF")
        XCTAssertEqual(app.state,.runningForeground)
    }
}
