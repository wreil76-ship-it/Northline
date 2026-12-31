import XCTest
import UIKit

final class ProfileEditorUITests: XCTestCase {
    @MainActor func testOwnProfileOpensEditorAndUpdatesName() throws {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview"]
        app.launch()
        let ownProfile = app.buttons["account-menu"]
        XCTAssertTrue(ownProfile.waitForExistence(timeout:20))
        ownProfile.tap()
        let profileOption = app.buttons["account-menu-profile"].firstMatch
        XCTAssertTrue(profileOption.waitForExistence(timeout:15))
        profileOption.tap()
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
        let clear=app.buttons["clearProfileDisplayName"].firstMatch
        let save=app.buttons["saveProfileChanges"]
        XCTAssertTrue(clear.waitForExistence(timeout:20))
        if !clear.isHittable { app.swipeDown() }
        guard clear.isHittable else { XCTFail("The real Clear display name control is not reachable."); return }
        XCTAssertEqual(clear.label,"Clear display name")
        XCTAssertGreaterThanOrEqual(clear.frame.width,44);XCTAssertGreaterThanOrEqual(clear.frame.height,44)
        XCTAssertTrue(clear.isEnabled)
        clear.tap()
        let cleared=NSPredicate { _,_ in
            guard name.exists else{return false}
            let value=name.value as? String ?? ""
            return value.isEmpty || value == "Display name"
        }
        guard XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:cleared,object:nil)],timeout:20) == .completed else {
            XCTFail("The actual Clear display name action did not clear the unsaved field."); return
        }
        XCTAssertFalse(clear.isEnabled,"A cleared draft cannot be cleared again.")
        XCTAssertFalse(save.isEnabled,"An empty display name must not be saved.")
        let keyboard=app.keyboards.firstMatch
        for _ in 0..<3 {
            if keyboard.exists {break}
            guard name.isHittable else { XCTFail("Display name is not reachable."); return }
            name.tap()
            if keyboard.waitForExistence(timeout:12) {break}
        }
        guard keyboard.exists && name.isHittable else { XCTFail("Display name keyboard did not receive focus."); return }
        name.typeText("Renamed Member")
        // The keyboard event may finish before the accessibility snapshot and
        // the SwiftUI form's enabled state have both caught up. Never retype.
        let draftReady=NSPredicate { _,_ in
            name.exists && (name.value as? String) == "Renamed Member"
                && clear.isEnabled && save.isEnabled
        }
        guard XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:draftReady,object:nil)],timeout:20) == .completed else {
            XCTFail("Typed display name did not become the exact editable draft; value=\(name.value ?? "<nil>"), clearEnabled=\(clear.isEnabled), saveEnabled=\(save.isEnabled)")
            return
        }
        XCTAssertEqual(name.value as? String,"Renamed Member")
        XCTAssertTrue(clear.isEnabled)
        XCTAssertTrue(save.isEnabled)
        save.tap()
        XCTAssertTrue(app.staticTexts["Renamed Member"].waitForExistence(timeout:35))
        XCTAssertTrue(edit.exists)
        // Read the reopened real editor too; observing only a rendered label
        // would not prove that the complete edit was saved.
        edit.tap()
        XCTAssertTrue(name.waitForExistence(timeout:35))
        XCTAssertEqual(name.value as? String,"Renamed Member")
        XCTAssertFalse(save.isEnabled,"The reopened unchanged saved draft must not be dirty")
    }
    @MainActor func testWebParityFloatingComposerRetainsFeedPositionAndDraft() {
        XCUIDevice.shared.orientation = .portrait
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview", "--giver-preview-feed-stability","--giver-preview-web-parity"]
        app.launch()
        let menu = app.buttons["account-menu"].firstMatch
        let headerAlerts = app.buttons["header-alerts"].firstMatch
        let composer = app.buttons["open-public-composer"].firstMatch
        XCTAssertTrue(menu.waitForExistence(timeout:30))
        XCTAssertTrue(composer.waitForExistence(timeout:30))
        // Query actual hittability only with a valid visible activation region.
        // Offscreen elements can cause XCTest to throw before a scroll can run.
        func centerInViewport(_ element:XCUIElement, _ viewport:XCUIElement)->Bool {
            guard viewport.exists, element.exists else {return false}
            let visible=viewport.frame.intersection(app.frame)
            let frame=element.frame
            return !visible.isNull && !visible.isEmpty && !frame.isNull && !frame.isEmpty
                && visible.contains(CGPoint(x:frame.midX,y:frame.midY))
        }
        func actuallyHittable(_ element:XCUIElement, _ viewport:XCUIElement)->Bool {
            centerInViewport(element,viewport) && element.isHittable
        }
        let alertsReady=XCTNSPredicateExpectation(predicate:NSPredicate { _,_ in
            actuallyHittable(headerAlerts,app)
        },object:nil)
        guard XCTWaiter.wait(for:[alertsReady],timeout:30) == .completed else {
            XCTFail("The actual Alerts button did not become visibly hittable."); return
        }
        XCTAssertTrue(headerAlerts.exists && headerAlerts.isHittable)
        let logo = app.buttons["Giv’er Home"].firstMatch
        XCTAssertTrue(logo.exists && logo.isHittable)
        XCTAssertLessThan(logo.frame.midX, headerAlerts.frame.midX)
        XCTAssertLessThan(headerAlerts.frame.midX, menu.frame.midX)
        for control in [logo,headerAlerts,menu,composer] {
            XCTAssertGreaterThanOrEqual(control.frame.width,44)
            XCTAssertGreaterThanOrEqual(control.frame.height,44)
        }
        let tabs = ["home","search","messages","trending","saved"].map { app.buttons["primary-tab-" + $0].firstMatch }
        XCTAssertTrue(tabs.allSatisfy { $0.exists && $0.isHittable })
        for index in tabs.indices {
            XCTAssertGreaterThanOrEqual(tabs[index].frame.width,44)
            XCTAssertGreaterThanOrEqual(tabs[index].frame.height,44)
            XCTAssertLessThanOrEqual(abs(tabs[index].frame.width - tabs[0].frame.width),3)
            if index > 0 { XCTAssertLessThan(tabs[index-1].frame.midX,tabs[index].frame.midX) }
        }
        XCTAssertLessThanOrEqual(composer.frame.maxY,tabs[0].frame.minY)
        let unreadAlerts=XCTNSPredicateExpectation(predicate:NSPredicate(format:"value == %@","3 unread"),object:headerAlerts)
        let unreadMessages=XCTNSPredicateExpectation(predicate:NSPredicate(format:"value == %@","2 unread"),object:tabs[2])
        XCTAssertEqual(XCTWaiter.wait(for:[unreadAlerts,unreadMessages],timeout:30),.completed)
        // Real action verifies the accessible hit target, not just its frame.
        headerAlerts.tap()
        guard app.navigationBars["Alerts"].waitForExistence(timeout:30) else {
            XCTFail("The actual Alerts button did not open Alerts."); return
        }
        guard actuallyHittable(logo,app) else { XCTFail("The real brand Home button is not reachable."); return }
        logo.tap()
        guard composer.waitForExistence(timeout:30) && actuallyHittable(composer,app) else {
            XCTFail("Returning Home did not reveal the actual composer."); return
        }
        for name in ["latest","following","campfire"] {
            let tab=app.buttons["feed-tab-" + name].firstMatch
            XCTAssertTrue(tab.exists && tab.isHittable)
            XCTAssertGreaterThanOrEqual(tab.frame.height,44)
        }
        let filters = app.scrollViews["home-discovery-filters"].firstMatch
        XCTAssertTrue(filters.exists)
        let location=app.buttons["home-location-toggle"].firstMatch
        for _ in 0..<4 {
            if actuallyHittable(location,filters) {break}
            filters.swipeLeft()
        }
        guard actuallyHittable(location,filters) else {
            XCTFail("The actual manual location button is not reachable in the filter viewport."); return
        }
        XCTAssertTrue(location.exists && location.isHittable);location.tap()
        let locationText=app.textFields["home-location-field"].firstMatch
        XCTAssertTrue(locationText.waitForExistence(timeout:15))
        locationText.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout:15))
        locationText.typeText("Ontario")
        let locationDraft=XCTNSPredicateExpectation(predicate:NSPredicate { _,_ in
            locationText.exists && (locationText.value as? String) == "Ontario"
        },object:nil)
        guard XCTWaiter.wait(for:[locationDraft],timeout:30) == .completed else {
            XCTFail("The actual manual location input did not receive Ontario."); return
        }
        let apply=app.buttons["home-location-apply"].firstMatch
        if !apply.isHittable { app.swipeUp() }
        guard apply.isHittable && apply.isEnabled else { XCTFail("The actual location Apply is not reachable."); return }
        apply.tap()
        let applied=XCTNSPredicateExpectation(predicate:NSPredicate(format:"value == %@","Ontario"),object:location)
        XCTAssertEqual(XCTWaiter.wait(for:[applied],timeout:20),.completed)
        let first=app.buttons["open-post-00000000-0000-4000-8000-000000000001"].firstMatch
        let second=app.buttons["open-post-00000000-0000-4000-8000-000000000002"].firstMatch
        XCTAssertTrue(first.waitForExistence(timeout:20))
        XCTAssertTrue(second.waitForNonExistence(timeout:20),"The synthetic server honors the actual native location query.")
        let anywhere=app.buttons["Anywhere"].firstMatch
        for _ in 0..<4 {
            if actuallyHittable(anywhere,filters) {break}
            filters.swipeRight()
        }
        guard actuallyHittable(anywhere,filters) else {
            XCTFail("The actual Anywhere button is not reachable in the filter viewport."); return
        }
        XCTAssertTrue(anywhere.isHittable);anywhere.tap()
        XCTAssertTrue(second.waitForExistence(timeout:20))
        let feed = app.scrollViews["giver-home-feed-scroll"].firstMatch
        let anchor = app.buttons["open-post-00000000-0000-4000-8000-000000000004"].firstMatch
        for _ in 0..<10 {
            if actuallyHittable(anchor,feed) {break}
            feed.swipeUp()
        }
        guard actuallyHittable(anchor,feed) else {
            XCTFail("The real deep-feed anchor is not reachable."); return
        }
        XCTAssertTrue(anchor.exists && anchor.isHittable)
        let position=anchor.frame.minY
        XCTAssertTrue(composer.isHittable,"The floating button remains reachable on a deep feed.")
        XCTAssertFalse(actuallyHittable(app.buttons["feed-tab-latest"],feed))
        XCTAssertFalse(app.textViews["Post text"].exists)
        composer.tap()
        XCTAssertTrue(app.navigationBars["New post"].waitForExistence(timeout:20))
        let editor = app.textViews["Post text"].firstMatch
        XCTAssertTrue(editor.waitForExistence(timeout:20))
        editor.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout:15))
        let draft = "Synthetic parity draft stays here"
        // Distinct real input segments, no retry or injected draft.
        for segment in ["Synthetic parity", " draft stays", " here"] { editor.typeText(segment) }
        let received=XCTNSPredicateExpectation(predicate:NSPredicate { _,_ in
            editor.exists && (editor.value as? String) == draft
        },object:nil)
        guard XCTWaiter.wait(for:[received],timeout:30) == .completed else {
            XCTFail("The actual floating composer did not receive the exact draft."); return
        }
        XCTAssertEqual(editor.value as? String,draft)
        let cancel=app.navigationBars["New post"].buttons["Cancel"].firstMatch
        XCTAssertTrue(cancel.isHittable);cancel.tap()
        XCTAssertTrue(composer.waitForExistence(timeout:20) && composer.isHittable)
        XCTAssertFalse(editor.exists,"A closed sheet cannot expose its editor.")
        XCTAssertTrue(anchor.exists && anchor.isHittable)
        XCTAssertEqual(anchor.frame.minY,position,accuracy:2,"Cancel must not move the feed.")
        composer.tap()
        XCTAssertTrue(editor.waitForExistence(timeout:20))
        let reopened=XCTNSPredicateExpectation(predicate:NSPredicate { _,_ in
            editor.exists && (editor.value as? String) == draft
        },object:nil)
        guard XCTWaiter.wait(for:[reopened],timeout:30) == .completed else {
            XCTFail("Reopening must retain the exact unsent text."); return
        }
        XCTAssertEqual(editor.value as? String,draft,"Reopening must retain the unsent text.")
        for attachment in ["composer-add-photos","composer-add-video","composer-add-gif"] {
            let control=app.buttons[attachment].firstMatch
            XCTAssertTrue(control.exists && control.isEnabled)
        }
        let publish=app.buttons["publish-public-draft"].firstMatch
        for _ in 0..<8 {
            if actuallyHittable(publish,app) {break}
            app.swipeUp()
        }
        guard actuallyHittable(publish,app) && publish.isEnabled else {
            XCTFail("The real Publish action is not reachable and enabled."); return
        }
        publish.tap()
        XCTAssertTrue(app.navigationBars["New post"].waitForNonExistence(timeout:30))
        XCTAssertTrue(composer.waitForExistence(timeout:30) && composer.isHittable)
        let anchored=XCTNSPredicateExpectation(predicate:NSPredicate { _,_ in
            anchor.exists && anchor.isHittable && abs(anchor.frame.minY-position)<=2
        },object:nil)
        XCTAssertEqual(XCTWaiter.wait(for:[anchored],timeout:30),.completed,"A successful post preserves the refreshed feed anchor.")
        composer.tap()
        XCTAssertTrue(editor.waitForExistence(timeout:20))
        let cleared=editor.value as? String ?? ""
        XCTAssertTrue(cleared.isEmpty || cleared == "Post text")
        XCTAssertFalse(publish.isEnabled,"Do not duplicate a published draft.")
        cancel.tap()

        menu.tap()
        XCTAssertTrue(app.buttons["account-menu-profile"].firstMatch.waitForExistence(timeout:15))
        XCTAssertTrue(app.buttons["Safety"].firstMatch.exists)
        XCTAssertTrue(app.buttons["Privacy & Security"].firstMatch.exists)
        XCTAssertTrue(app.buttons["Sign out"].firstMatch.exists)
        XCTAssertTrue(app.buttons["Light"].firstMatch.exists || app.buttons["Dark"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Admin"].firstMatch.exists,"Ordinary members are not offered owner tools.")
        app.buttons["Safety"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Safety Center"].waitForExistence(timeout:20))
        menu.tap()
        app.buttons["Privacy & Security"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["Privacy & Security"].waitForExistence(timeout:20))
        headerAlerts.tap()
        XCTAssertTrue(app.navigationBars["Alerts"].waitForExistence(timeout:20))
        tabs[3].tap()
        XCTAssertTrue(app.navigationBars["Trending News"].waitForExistence(timeout:20))
        tabs[4].tap()
        XCTAssertTrue(app.navigationBars["Saved"].waitForExistence(timeout:20))
        tabs[0].tap()
        XCTAssertTrue(composer.waitForExistence(timeout:20))
        let posted=app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@",draft)).firstMatch
        XCTAssertTrue(posted.waitForExistence(timeout:30),"The actual newly returned feed includes the exact published synthetic post.")
        // The unused leading padding of a real card is a separate background
        // hit region; foreground text/media and scroll are tested elsewhere.
        for _ in 0..<8 {
            if actuallyHittable(anchor,feed) {break}
            feed.swipeUp()
        }
        guard actuallyHittable(anchor,feed) else {
            XCTFail("The real conversation card anchor is not reachable after returning Home."); return
        }
        XCTAssertTrue(anchor.exists && anchor.isHittable)
        let point=app.coordinate(withNormalizedOffset:CGVector(dx:0,dy:0))
            .withOffset(CGVector(dx:6,dy:anchor.frame.midY-app.frame.minY))
        point.tap()
        XCTAssertTrue(app.navigationBars["Conversation"].waitForExistence(timeout:20))
    }

    @MainActor func testSyntheticPlayingVideoCanScrollAwayWithoutJumpingBack() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview","--giver-preview-social-video","--giver-preview-feed-stability"]
        app.launch()
        let load = app.buttons["social-video-load"].firstMatch
        XCTAssertTrue(load.waitForExistence(timeout:20))
        for _ in 0..<8 where !load.isHittable { app.swipeUp() }
        XCTAssertTrue(load.isHittable); load.tap()
        let play = app.webViews.buttons["Play synthetic video"].firstMatch
        XCTAssertTrue(play.waitForExistence(timeout:15))
        // Drag on the outer feed margin, not a provider control.
        func advance() {
            app.coordinate(withNormalizedOffset: CGVector(dx:0.07,dy:0.76))
                .press(forDuration:0.08,thenDragTo:app.coordinate(withNormalizedOffset:CGVector(dx:0.07,dy:0.28)))
        }
        for _ in 0..<8 where !play.isHittable { advance() }
        XCTAssertTrue(play.isHittable); play.tap()
        let playing = app.webViews.staticTexts["Synthetic video playing"].firstMatch
        XCTAssertTrue(playing.waitForExistence(timeout:10),"Local, silent clip must actually enter playing state")
        let anchor = app.buttons["open-post-00000000-0000-4000-8000-000000000004"].firstMatch
        for _ in 0..<12 {
            if anchor.exists && anchor.isHittable { break }
            advance()
        }
        XCTAssertTrue(anchor.exists && anchor.isHittable,"Must be able to scroll past a playing card into several following cards")
        RunLoop.current.run(until:Date().addingTimeInterval(0.65))
        let y = anchor.frame.minY
        for _ in 0..<5 {
            RunLoop.current.run(until:Date().addingTimeInterval(0.6))
            XCTAssertTrue(anchor.exists && anchor.isHittable,"Feed must not return to the video during deferred provider callbacks")
            XCTAssertEqual(anchor.frame.minY,y,accuracy:12)
        }
        XCTAssertFalse(app.webViews.staticTexts["Synthetic video playing"].exists,"A fully off-screen player is unloaded by the existing lifecycle")
    }

    @MainActor func testCopyPostLinkInFeedThreadAndReplyUsesLocalClipboard() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-social-video","--giver-preview-feed-stability","--giver-preview-thread-return"]
        app.launch()
        let postID="00000000-0000-4000-8000-000000000001"
        let replyID="00000000-0000-4000-8000-000000000010"
        func reveal(_ target:XCUIElement, upward:Bool=true) {
            for _ in 0..<12 {
                if target.exists && target.isHittable { return }
                if upward { app.swipeUp() } else { app.swipeDown() }
            }
        }
        func checkCopy(_ id:String) {
            let menu=app.buttons["post-more-" + id].firstMatch
            reveal(menu)
            XCTAssertTrue(menu.exists && menu.isHittable)
            XCTAssertGreaterThanOrEqual(menu.frame.width,44); XCTAssertGreaterThanOrEqual(menu.frame.height,44)
            menu.tap()
            let button=app.buttons["copy-post-link-" + id].firstMatch
            XCTAssertTrue(button.waitForExistence(timeout:15) && button.isHittable); button.tap()
            XCTAssertEqual(menu.label,"Link copied; More post actions")
            XCTAssertEqual(menu.value as? String,"Synthetic clipboard verified")
        }
        checkCopy(postID)
        let open=app.buttons["open-post-" + postID].firstMatch
        reveal(open,upward:false)
        XCTAssertTrue(open.isHittable); open.tap()
        XCTAssertTrue(app.navigationBars["Conversation"].waitForExistence(timeout:15))
        checkCopy(postID)
        checkCopy(replyID)
        app.navigationBars["Conversation"].buttons.firstMatch.tap()
        XCTAssertTrue(app.scrollViews["giver-home-feed-scroll"].waitForExistence(timeout:20))
        let following=app.buttons["feed-tab-following"].firstMatch
        reveal(following,upward:false)
        XCTAssertTrue(following.isHittable); following.tap()
        // Prove the single real tap actually selected Following before
        // opening the deep thread. The fixture rows are shared by both feeds.
        let selectedBefore=NSPredicate { _,_ in
            following.exists && following.isSelected
        }
        guard XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:selectedBefore,object:nil)],timeout:20) == .completed else {
            XCTFail("The actual Following tab was never selected before opening the deep conversation."); return
        }
        XCTAssertTrue(following.isSelected)
        let deep=app.buttons["open-post-00000000-0000-4000-8000-000000000004"].firstMatch
        reveal(deep)
        XCTAssertTrue(deep.isHittable)
        RunLoop.current.run(until:Date().addingTimeInterval(0.5))
        let expectedY=deep.frame.minY
        deep.tap()
        XCTAssertTrue(app.navigationBars["Conversation"].waitForExistence(timeout:15))
        XCTAssertTrue(app.staticTexts.containing(NSPredicate(format:"label BEGINSWITH %@","Synthetic feed card 4.")).firstMatch.waitForExistence(timeout:15))
        app.navigationBars["Conversation"].buttons.firstMatch.tap()
        XCTAssertTrue(app.scrollViews["giver-home-feed-scroll"].waitForExistence(timeout:20))
        let restored=NSPredicate { _, _ in deep.exists && deep.isHittable && abs(deep.frame.minY-expectedY)<=16 }
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:restored,object:nil)],timeout:15),.completed,
                       "Back must restore the deep card and its pre-open viewport offset after earlier server row removal")
        XCTAssertFalse(app.buttons["feed-tab-following"].isHittable,"Must not jump to feed top")
        XCTAssertTrue(app.buttons["open-public-composer"].isHittable,"Floating composer stays available in the same return position.")
        // Verify the server-omitted row was not restored from stale content.
        reveal(app.buttons["feed-tab-following"],upward:false)
        XCTAssertTrue(app.buttons["feed-tab-following"].isHittable)
        XCTAssertTrue(app.buttons["open-public-composer"].isHittable)
        // Reveal the actual tab, never tap it again after returning.
        reveal(following,upward:false)
        XCTAssertTrue(following.exists && following.isHittable)
        let selectedAfter=NSPredicate { _,_ in following.exists && following.isSelected }
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:selectedAfter,object:nil)],timeout:20),.completed,
                       "Returning must retain the chosen Following feed")
        XCTAssertTrue(following.isSelected, "Returning must retain the chosen Following feed")
        XCTAssertFalse(app.buttons["open-post-00000000-0000-4000-8000-000000000002"].exists)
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
        let feed=app.scrollViews["giver-home-feed-scroll"].firstMatch
        let web=app.webViews.firstMatch
        guard feed.waitForExistence(timeout:15),web.waitForExistence(timeout:20) else {
            XCTFail("The actual manually loaded Facebook web view is not available."); return
        }
        // The real Load button can be near the bottom of the visible feed.
        // Bring the existing player into view by short outer-margin drags,
        // never load/reload the player to satisfy its accessibility query.
        func playerViewport() -> CGRect { feed.frame.intersection(app.frame).insetBy(dx:2,dy:8) }
        func playerRevealed() -> Bool {
            guard web.exists else { return false }
            let frame=web.frame, viewport=playerViewport()
            guard !frame.isEmpty, !viewport.isEmpty, frame.height.isFinite, viewport.height.isFinite else { return false }
            let visible=frame.intersection(viewport)
            return !visible.isNull && visible.height >= min(frame.height,viewport.height)-8
        }
        for _ in 0..<4 {
            if playerRevealed() { break }
            guard web.exists,feed.exists else { break }
            let viewport=playerViewport(), frame=web.frame
            guard !viewport.isEmpty, !frame.isEmpty, viewport.height>=100 else { break }
            let upper=feed.coordinate(withNormalizedOffset:CGVector(dx:0.04,dy:0.43))
            let lower=feed.coordinate(withNormalizedOffset:CGVector(dx:0.04,dy:0.68))
            if frame.minY < viewport.minY { upper.press(forDuration:0.08,thenDragTo:lower) }
            else { lower.press(forDuration:0.08,thenDragTo:upper) }
            RunLoop.current.run(until:Date().addingTimeInterval(0.4))
        }
        guard playerRevealed() else {
            XCTFail("The original Facebook web view did not remain visibly reachable; no extra Load or Reload."); return
        }
        let title=web.staticTexts["Synthetic provider embed (no remote video)"].firstMatch
        let origin=web.staticTexts["https://joingiver.ca"].firstMatch
        let titleReady=title.waitForExistence(timeout:40)
        let originReady=origin.waitForExistence(timeout:20)
        if !titleReady || !originReady {
            print("SYNTHETIC FACEBOOK SHELL visible web=\(web.frame), feed=\(feed.frame), labels=\(web.staticTexts.allElementsBoundByIndex.map(\.label))")
        }
        XCTAssertTrue(titleReady,"The same manually loaded visible web view must expose its exact synthetic title")
        XCTAssertTrue(originReady,"Facebook synthetic shell must have an HTTPS origin")
        if !reload.isHittable { app.swipeUp() }
        XCTAssertTrue(app.buttons["Close player"].exists)
        XCTAssertTrue(app.staticTexts["Open original"].exists || app.buttons["Open original"].exists || app.links["Open original"].exists)
        reload.tap()
        let close = app.buttons["Close player"]
        if !close.isHittable { app.swipeUp() }
        close.tap()
        XCTAssertTrue(load.waitForExistence(timeout:15))
    }
    @MainActor func testFacebookAlternateIsExplicitAndTimeoutKeepsFallbackControls() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-social-video","--giver-preview-social-timeout"]
        app.launch()
        let load=app.buttons["social-video-load"].firstMatch
        XCTAssertTrue(load.waitForExistence(timeout:20))
        XCTAssertFalse(app.buttons["social-video-alternate"].exists)
        XCTAssertFalse(app.webViews.staticTexts["Synthetic provider embed (no remote video)"].exists)
        load.tap()
        let primary=app.webViews.staticTexts["Synthetic provider embed (no remote video)"].firstMatch
        XCTAssertTrue(primary.waitForExistence(timeout:15))
        XCTAssertTrue(app.webViews.staticTexts["https://joingiver.ca"].exists)
        let alternate=app.buttons["social-video-alternate"].firstMatch
        XCTAssertTrue(alternate.waitForExistence(timeout:10))
        XCTAssertFalse(app.webViews.staticTexts["Synthetic alternate Facebook embed (no remote video)"].exists)
        let status=app.staticTexts["social-player-status"].firstMatch
        let timeout=NSPredicate(format:"label CONTAINS %@","Still waiting for the provider")
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:timeout,object:status)],timeout:20),.completed)
        XCTAssertTrue(app.buttons["Reload player"].exists)
        XCTAssertTrue(app.links["Open original"].exists || app.buttons["Open original"].exists || app.staticTexts["Open original"].exists)
        alternate.tap()
        let alternative=app.webViews.staticTexts["Synthetic alternate Facebook embed (no remote video)"].firstMatch
        XCTAssertTrue(alternative.waitForExistence(timeout:15))
        XCTAssertTrue(app.webViews.staticTexts["https://joingiver.ca"].exists)
        XCTAssertTrue(primary.waitForNonExistence(timeout:10))
        let connected=NSPredicate(format:"label CONTAINS %@","Player connected")
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:connected,object:status)],timeout:10),.completed)
        alternate.tap()
        XCTAssertTrue(primary.waitForExistence(timeout:15))
        XCTAssertTrue(alternative.waitForNonExistence(timeout:10))
        app.buttons["Close player"].tap()
        XCTAssertTrue(load.waitForExistence(timeout:15))
        XCTAssertFalse(alternate.exists)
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
        XCTAssertTrue(app.staticTexts["social-player-tiktok-original"].exists)
        XCTAssertTrue(app.links["Open original"].exists || app.buttons["Open original"].exists || app.staticTexts["Open original"].exists)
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

    @MainActor func testSignInEyeRetainsInputAndMasksBeforeAuthentication() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-login-eye"]
        app.launch()
        let masked=app.secureTextFields["sign-in-password"].firstMatch
        let visible=app.textFields["sign-in-password"].firstMatch
        let eye=app.buttons["sign-in-password-eye"].firstMatch
        let login=app.textFields["Email or @username"].firstMatch
        let submit=app.buttons["Sign in"].firstMatch
        XCTAssertTrue(masked.waitForExistence(timeout:20))
        XCTAssertTrue(eye.exists);XCTAssertEqual(eye.label,"Show password")
        XCTAssertGreaterThanOrEqual(eye.frame.width,44);XCTAssertGreaterThanOrEqual(eye.frame.height,44)
        let keyboard=app.keyboards.firstMatch
        // Work against the actual usable form, excluding the visible software
        // keyboard. The password can move ABOVE the viewport as the username
        // focuses; blindly swiping up six times can move farther away.
        func usableSignInViewport(requireKeyboard:Bool=false) -> CGRect {
            let window = app.frame
            let navigation = app.navigationBars["Giv’er"].firstMatch
            let navFrame = navigation.exists ? navigation.frame : .zero
            let navIsMeasured = navFrame.height > 0 && navFrame.height < window.height * 0.35 &&
                navFrame.maxY.isFinite && navFrame.maxY >= window.minY
            let top = navIsMeasured ? max(window.minY + 20,navFrame.maxY + 4) : window.minY + 48
            // Measure a single live keyboard frame per visibility check.
            let keyboardFrame = keyboard.exists ? keyboard.frame : .zero
            let keyboardOnscreen = keyboardFrame.height >= 100 &&
                keyboardFrame.minY.isFinite && keyboardFrame.intersects(window)
            if requireKeyboard && !keyboardOnscreen { return .zero }
            let bottom = keyboardOnscreen
                ? min(window.maxY, keyboardFrame.minY - 4) : window.maxY - 8
            return CGRect(x:window.minX + 4,y:top,width:max(0,window.width - 8),height:max(0,bottom - top))
        }
        func inputVisible(_ field:XCUIElement,requireKeyboard:Bool=false) -> Bool {
            guard field.exists, deletionControlVisible(field,in:app) else { return false }
            let area = usableSignInViewport(requireKeyboard:requireKeyboard)
            return area.contains(CGPoint(x:field.frame.midX,y:field.frame.midY))
        }
        func revealSignInInput(_ field:XCUIElement) -> Bool {
            for attempt in 0..<5 {
                if inputVisible(field) { return true }
                let area = usableSignInViewport()
                guard area.height >= 100 else { return false }
                let targetY = field.exists ? field.frame.midY : CGFloat.nan
                // Direction is based on the live AX geometry, not the previous
                // keyboard/layout position. If absent, search both directions.
                let towardTop = targetY.isFinite && targetY < area.minY ? true :
                    (targetY.isFinite && targetY > area.maxY ? false : attempt.isMultiple(of:2))
                let window = app.frame
                let origin = app.coordinate(withNormalizedOffset:CGVector(dx:0,dy:0))
                let upper = origin.withOffset(CGVector(dx:area.minX + 10 - window.minX,dy:area.minY + area.height * 0.25 - window.minY))
                let lower = origin.withOffset(CGVector(dx:area.minX + 10 - window.minX,dy:area.minY + area.height * 0.75 - window.minY))
                if towardTop { upper.press(forDuration:0.08,thenDragTo:lower) }
                else { lower.press(forDuration:0.08,thenDragTo:upper) }
            }
            return inputVisible(field)
        }
        func focusVisibleInput(_ field: XCUIElement,caretAtEnd:Bool=false)->Bool {
            for attempt in 1...3 {
                guard revealSignInInput(field) else { return false }
                let before = field.frame
                field.coordinate(withNormalizedOffset:CGVector(dx:caretAtEnd ? 0.98 : 0.5,dy:0.5)).tap()
                guard keyboard.waitForExistence(timeout:15), inputVisible(field,requireKeyboard:true) else { continue }
                let after = field.frame
                // The keyboard's geometry was already measured by the live
                // visibility check. Do not dereference a transient AX frame
                // again merely for logging while the keyboard can disappear.
                guard keyboard.exists else {
                    print("SYNTHETIC SIGN-IN FOCUS attempt \(attempt): keyboard disappeared before input")
                    continue
                }
                print("SYNTHETIC SIGN-IN FOCUS attempt \(attempt): field before=\(before) current=\(after), software keyboard observed")
                // Retarget only the visible field before any typing when it
                // moved or its actual keyboard disappeared. Never replay text.
                if abs(after.midY - before.midY) > 6 { continue }
                guard keyboard.exists else { continue }
                return true
            }
            return false
        }
        guard focusVisibleInput(login) else { XCTFail("The actual username keyboard did not become ready."); return }
        login.typeText("testviewer")
        // Observe the typed field, never type or tap again to satisfy a stale
        // accessibility snapshot. The real software keyboard must stay visible.
        let loginDraftDeadline = Date().addingTimeInterval(30)
        var exactLoginDraft = false
        repeat {
            guard keyboard.exists, keyboard.frame.height >= 100,
                  keyboard.frame.intersects(app.frame) else {
                XCTFail("The username keyboard disappeared while observing the typed draft."); return
            }
            if login.exists, (login.value as? String) == "testviewer" {
                exactLoginDraft = true
                break
            }
            RunLoop.current.run(until:Date().addingTimeInterval(0.5))
        } while Date() < loginDraftDeadline
        guard exactLoginDraft else {
            XCTFail("The actual username field did not expose the exact typed synthetic username."); return
        }
        XCTAssertEqual(login.value as? String,"testviewer")
        // A real keyboard Return ends the username edit. Sign in is disabled
        // because the password is still empty, so this cannot authenticate.
        if submit.exists { XCTAssertFalse(submit.isEnabled) }
        if keyboard.exists {
            login.typeText("\n")
            _ = keyboard.waitForNonExistence(timeout:8)
        }
        XCTAssertEqual(login.value as? String,"testviewer")
        guard focusVisibleInput(masked) else { XCTFail("The actual secure password keyboard did not become ready."); return }
        masked.typeText("valid synthetic")
        eye.tap();XCTAssertTrue(visible.waitForExistence(timeout:5));XCTAssertEqual(visible.value as? String,"valid synthetic");XCTAssertEqual(eye.label,"Hide password")
        // Subsequent typing while revealed must not discard existing text.
        visible.typeText("x");XCTAssertEqual(visible.value as? String,"valid syntheticx")
        visible.typeText(XCUIKeyboardKey.delete.rawValue);XCTAssertEqual(visible.value as? String,"valid synthetic")
        eye.tap();XCTAssertTrue(masked.waitForExistence(timeout:5));XCTAssertEqual(eye.label,"Show password")
        eye.tap();XCTAssertTrue(visible.waitForExistence(timeout:5));XCTAssertEqual(visible.value as? String,"valid synthetic")
        for _ in 0..<3 where !submit.isHittable { app.swipeUp() }
        submit.tap()
        let error=app.alerts.firstMatch
        XCTAssertTrue(error.waitForExistence(timeout:15));XCTAssertTrue(error.staticTexts["Those sign-in details did not match."].exists)
        error.buttons["OK"].tap()
        XCTAssertTrue(masked.waitForExistence(timeout:10));XCTAssertEqual(eye.label,"Show password")
        for _ in 0..<3 where !eye.isHittable { app.swipeDown() }
        eye.tap();XCTAssertTrue(visible.waitForExistence(timeout:5));XCTAssertEqual(visible.value as? String,"valid synthetic")
        // Correct the rejected short prefix through the real field, without a mixed
        // multi-delete/type event or any test-only credential injection.
        guard focusVisibleInput(visible,caretAtEnd:true) else { XCTFail("The revealed password keyboard did not become ready."); return }
        visible.typeText(" login password")
        XCTAssertEqual(visible.value as? String,"valid synthetic login password")
        eye.tap();XCTAssertTrue(masked.waitForExistence(timeout:5));eye.tap();XCTAssertTrue(visible.waitForExistence(timeout:5))
        XCTAssertEqual(visible.value as? String,"valid synthetic login password")
        for _ in 0..<3 where !submit.isHittable { app.swipeUp() }
        submit.tap();XCTAssertTrue(app.buttons["account-menu"].waitForExistence(timeout:20))
    }
    // SwiftUI Forms virtualize off-screen rows. An isHittable query on an
    // identifier with no valid visible frame can itself fail XCTest. Scroll
    // the actual visible form rather than a fixed header or horizontal nav.
    @MainActor private func deletionControlVisible(_ control: XCUIElement, in app: XCUIApplication,
                                                   requireHittable: Bool = true) -> Bool {
        guard control.exists else { return false }
        let rect = control.frame
        let window = app.frame
        guard !rect.isNull, !rect.isInfinite, !rect.isEmpty,
              rect.midX.isFinite, rect.midY.isFinite,
              window.insetBy(dx: 2, dy: 2).contains(CGPoint(x: rect.midX, y: rect.midY)) else { return false }
        return !requireHittable || control.isHittable
    }

    @MainActor private func revealDeletionControl(_ control: XCUIElement, in app: XCUIApplication,
                                                  towardTop: Bool = false, requireHittable: Bool = true) -> Bool {
        for attempt in 0...6 {
            if deletionControlVisible(control, in: app, requireHittable: requireHittable) { return true }
            if attempt == 6 { break }
            let candidates = app.collectionViews.allElementsBoundByIndex + app.tables.allElementsBoundByIndex + app.scrollViews.allElementsBoundByIndex
            let visibleForms = candidates.filter { item in
                guard item.exists else { return false }
                let rect = item.frame
                return rect.height >= app.frame.height * 0.25 &&
                    deletionControlVisible(item, in: app)
            }
            let form = visibleForms.max { a, b in a.frame.width * a.frame.height < b.frame.width * b.frame.height }
            if let form {
                if towardTop { form.swipeDown() } else { form.swipeUp() }
            } else {
                if towardTop { app.swipeDown() } else { app.swipeUp() }
            }
        }
        return false
    }

    // The actual confirmation checkbox has a full-width 44pt hit area.
    // Read its accessible state after an explicit tap, never assume it toggled.
    @MainActor private func setDeletionConfirmation(_ control: XCUIElement, to enabled: Bool,
                                                     in app: XCUIApplication, towardTop: Bool = false) -> Bool {
        let expected = enabled ? "Confirmed" : "Not confirmed"
        let opposite = enabled ? "Not confirmed" : "Confirmed"
        for _ in 0..<2 {
            guard revealDeletionControl(control, in: app, towardTop: towardTop) else { return false }
            if control.value as? String == expected { return true }
            // Retry only on the known opposite state after a visible semantic
            // tap. Never assume a change, double-toggle an uncertain state,
            // or skip the independent disabled-submit assertions.
            guard control.value as? String == opposite else { return false }
            control.tap()
            let updated = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", expected), object: control)
            if XCTWaiter.wait(for: [updated], timeout: 12) == .completed { return true }
        }
        return control.exists && control.value as? String == expected
    }

    @MainActor private func dismissDeletionKeyboard(_ password: XCUIElement, in app: XCUIApplication) {
        let done = app.buttons["account-deletion-keyboard-done"].firstMatch
        if deletionControlVisible(done, in: app) { done.tap() }
        else { password.typeText("\n") } // Done only clears focus; never submits deletion.
    }

    // Opening the confirmation is non-destructive. First verify that the
    // actual sheet arrived, then scroll its form if the secure field was
    // initially virtualized. Only retry opening when the previous page and
    // exact opener are still visible and no confirmation screen exists.
    @MainActor private func openDeletionConfirmation(from page: XCUIElement, delete: XCUIElement,
                                                        password: XCUIElement, in app: XCUIApplication,
                                                        towardTop: Bool = false) -> Bool {
        let sheet = app.navigationBars["Delete account"].firstMatch
        guard !sheet.exists,!password.exists else{return false}
        for attempt in 0..<2 {
            if sheet.exists {
                return revealDeletionControl(password,in:app,towardTop:true)
            }
            guard !password.exists, deletionControlVisible(page,in:app,requireHittable:false),
                  revealDeletionControl(delete,in:app,towardTop:towardTop) else {return false}
            XCTAssertGreaterThanOrEqual(delete.frame.height,44)
            delete.tap()
            if sheet.waitForExistence(timeout:30) {
                return revealDeletionControl(password,in:app,towardTop:true)
            }
            // If the sheet is appearing or the old opener is not definitely
            // reachable, fail closed instead of issuing another tap.
            if sheet.exists {return revealDeletionControl(password,in:app,towardTop:true)}
            guard attempt == 0, !password.exists,
                  deletionControlVisible(page,in:app,requireHittable:false),deletionControlVisible(delete,in:app) else {return false}
        }
        return false
    }

    @MainActor func testAccountDeletionRequiresPasswordAndConfirmation() {
        XCUIDevice.shared.orientation = .portrait
        for restricted in [false,true] {
            let app = XCUIApplication()
            app.launchArguments = ["--giver-preview","--giver-preview-account-deletion",restricted ? "--giver-preview-ineligible" : "--giver-preview-privacy"]
            app.launch()
            let page = app.navigationBars[restricted ? "Giv’er" : "Privacy & Security"].firstMatch
            guard page.waitForExistence(timeout: 35) else { XCTFail("Account settings did not load."); return }
            let delete = app.buttons["account-deletion-open"].firstMatch
            let password = app.secureTextFields["account-deletion-password"].firstMatch
            let confirmed = app.buttons["account-deletion-confirmed"].firstMatch
            let submit = app.buttons["account-deletion-submit"].firstMatch
            let cancel = app.buttons["Cancel"].firstMatch
            guard openDeletionConfirmation(from:page,delete:delete,password:password,in:app) else {
                XCTFail("The actual account deletion entry and password confirmation sheet were not reachable."); return
            }

            // Confirmation alone is insufficient.
            guard revealDeletionControl(confirmed, in: app) else { XCTFail("Confirmation checkbox is not reachable."); return }
            XCTAssertGreaterThanOrEqual(confirmed.frame.height, 44)
            XCTAssertEqual(confirmed.label, "I understand this permanently deletes my account.")
            XCTAssertEqual(confirmed.value as? String, "Not confirmed")
            guard setDeletionConfirmation(confirmed, to: true, in: app) else { XCTFail("The actual confirmation checkbox did not turn on."); return }
            XCTAssertEqual(confirmed.value as? String, "Confirmed")
            guard revealDeletionControl(submit, in: app, requireHittable: false) else { XCTFail("Guarded submit is not reachable."); return }
            XCTAssertFalse(submit.isEnabled)
            guard revealDeletionControl(confirmed, in: app, towardTop: true) else { XCTFail("Confirmation checkbox is not reachable."); return }
            guard setDeletionConfirmation(confirmed, to: false, in: app, towardTop: true) else { XCTFail("The actual confirmation checkbox did not turn off."); return }
            XCTAssertEqual(confirmed.value as? String, "Not confirmed")

            // Password alone is insufficient, and cancel must discard it.
            guard revealDeletionControl(password, in: app, towardTop: true) else { XCTFail("Password field is not reachable."); return }
            password.tap(); password.typeText("valid synthetic deletion password")
            dismissDeletionKeyboard(password, in: app)
            guard revealDeletionControl(submit, in: app, requireHittable: false) else { XCTFail("Guarded submit is not reachable."); return }
            XCTAssertFalse(submit.isEnabled)
            guard deletionControlVisible(cancel, in: app) else { XCTFail("Cancel is not reachable."); return }
            cancel.tap()
            guard app.navigationBars["Delete account"].firstMatch.waitForNonExistence(timeout:30),
                  page.waitForExistence(timeout:30) else { XCTFail("Account controls not restored after cancellation."); return }
            guard openDeletionConfirmation(from:page,delete:delete,password:password,in:app,towardTop:true) else {
                XCTFail("The actual password confirmation did not reopen."); return
            }
            guard revealDeletionControl(confirmed, in: app) else { XCTFail("Confirmation checkbox is not reachable."); return }
            XCTAssertEqual(confirmed.value as? String, "Not confirmed")
            guard setDeletionConfirmation(confirmed, to: true, in: app) else { XCTFail("Confirmation checkbox did not turn on."); return }
            guard revealDeletionControl(submit, in: app, requireHittable: false) else { XCTFail("Guarded submit is not reachable."); return }
            XCTAssertFalse(submit.isEnabled, "Cancel must discard the previous password, even when confirming again.")
            guard setDeletionConfirmation(confirmed, to: false, in: app, towardTop: true) else { XCTFail("Confirmation checkbox did not turn off."); return }

            // Wrong password keeps the account active and clears confirmation.
            guard revealDeletionControl(password, in: app, towardTop: true) else { XCTFail("Password field is not reachable."); return }
            password.tap(); password.typeText("wrong synthetic deletion password")
            dismissDeletionKeyboard(password, in: app)
            guard revealDeletionControl(confirmed, in: app) else { XCTFail("Confirmation checkbox is not reachable."); return }
            XCTAssertEqual(confirmed.value as? String, "Not confirmed")
            guard setDeletionConfirmation(confirmed, to: true, in: app) else { XCTFail("The actual confirmation checkbox did not turn on."); return }
            XCTAssertEqual(confirmed.value as? String, "Confirmed")
            guard revealDeletionControl(submit, in: app) else { XCTFail("Guarded submit is not tappable with both inputs."); return }
            XCTAssertTrue(submit.isEnabled)
            submit.tap()
            let error = app.staticTexts["account-deletion-error"].firstMatch
            guard error.waitForExistence(timeout: 15) || revealDeletionControl(error, in: app, towardTop: true, requireHittable: false) else { XCTFail("Wrong password did not produce an error on the confirmation screen."); return }
            guard revealDeletionControl(submit, in: app, requireHittable: false) else { XCTFail("Submit not restored after wrong password."); return }
            XCTAssertFalse(submit.isEnabled)
            guard revealDeletionControl(confirmed, in: app, towardTop: true) else { XCTFail("Confirmation checkbox not restored."); return }
            XCTAssertEqual(confirmed.value as? String, "Not confirmed")
            guard setDeletionConfirmation(confirmed, to: true, in: app, towardTop: true) else { XCTFail("Confirmation checkbox did not turn on."); return }
            guard revealDeletionControl(submit, in: app, requireHittable: false) else { XCTFail("Guarded submit is not reachable."); return }
            XCTAssertFalse(submit.isEnabled, "Wrong password must clear the previous entry, even when confirming again.")
            guard setDeletionConfirmation(confirmed, to: false, in: app, towardTop: true) else { XCTFail("Confirmation checkbox did not turn off."); return }

            // Only the correct password plus fresh explicit confirmation deletes.
            guard revealDeletionControl(password, in: app, towardTop: true) else { XCTFail("Password field is not reachable after failure."); return }
            password.tap(); password.typeText("valid synthetic deletion password")
            dismissDeletionKeyboard(password, in: app)
            guard revealDeletionControl(confirmed, in: app) else { XCTFail("Confirmation checkbox is not reachable."); return }
            XCTAssertEqual(confirmed.value as? String, "Not confirmed")
            guard setDeletionConfirmation(confirmed, to: true, in: app) else { XCTFail("The actual confirmation checkbox did not turn on."); return }
            XCTAssertEqual(confirmed.value as? String, "Confirmed")
            guard revealDeletionControl(submit, in: app) else { XCTFail("Guarded submit is not tappable with both inputs."); return }
            XCTAssertTrue(submit.isEnabled)
            submit.tap()
            XCTAssertTrue(app.buttons["Sign in"].waitForExistence(timeout: 20))
            app.terminate()
        }
    }
    @MainActor func testNativePrivacyAndFollowRequestControls() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview","--giver-preview-privacy"]
        app.launch()
        let toggle = app.switches["privacy-hide-follow-lists"].firstMatch
        if !toggle.waitForExistence(timeout:15) { app.swipeUp() }
        XCTAssertTrue(toggle.waitForExistence(timeout:10))
        if !toggle.isHittable { app.swipeUp() }
        XCTAssertTrue(toggle.isHittable && toggle.isEnabled)
        let oldValue = toggle.value as? String
        toggle.coordinate(withNormalizedOffset:CGVector(dx:0.92,dy:0.5)).tap()
        let changed = XCTNSPredicateExpectation(predicate:NSPredicate(format:"value != %@",oldValue ?? "0"),object:toggle)
        XCTAssertEqual(XCTWaiter.wait(for:[changed],timeout:10),.completed)
        XCTAssertNotEqual(toggle.value as? String,oldValue)
        let save = app.buttons["save-privacy-settings"].firstMatch
        for _ in 0..<3 where !save.isHittable { app.swipeUp() }
        XCTAssertTrue(save.isHittable && save.isEnabled)
        save.tap()
        XCTAssertTrue(app.staticTexts["Privacy settings saved."].waitForExistence(timeout:15))
        let approve = app.buttons["approve-follow-request-mayar"].firstMatch
        for _ in 0..<3 where !approve.isHittable { app.swipeUp() }
        XCTAssertTrue(approve.isHittable)
        approve.tap()
        let result = app.staticTexts["follow-request-result"].firstMatch
        if !result.waitForExistence(timeout:15) {
            // Form rows can move as the approved request disappears. Reveal
            // the stable result at the top of that section before asserting.
            app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.36))
                .press(forDuration:0.08,thenDragTo:app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.56)))
        }
        XCTAssertTrue(result.waitForExistence(timeout:10))
        XCTAssertEqual(result.label,"Follow request approved.")
        XCTAssertFalse(approve.exists)
    }
    @MainActor func testJukeboxManualApplePlayerStaysVisibleWithDiscussionAndPresence() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-jukebox-apple"]
        app.launch()
        let cabins=app.buttons.matching(NSPredicate(format:"label CONTAINS %@","Cabins")).firstMatch
        XCTAssertTrue(cabins.waitForExistence(timeout:20))
        let filters=app.scrollViews["home-discovery-filters"].firstMatch
        for _ in 0..<4 where !cabins.isHittable && filters.exists { filters.swipeLeft() }
        guard cabins.isHittable else { XCTFail("The real Cabins discovery control is not reachable."); return }
        cabins.tap()
        let jukebox=app.buttons.matching(NSPredicate(format:"label CONTAINS %@","The Jukebox")).firstMatch
        guard jukebox.waitForExistence(timeout:20),jukebox.isHittable else { XCTFail("The real Jukebox link is not reachable."); return }
        jukebox.tap()
        let route=app.navigationBars["🎵 The Jukebox"].firstMatch
        guard route.waitForExistence(timeout:30) else { XCTFail("The actual Jukebox route did not open."); return }
        let presence=app.staticTexts["jukebox-presence-count"].firstMatch
        guard presence.waitForExistence(timeout:30) else { XCTFail("The actual presence control did not become ready."); return }
        XCTAssertEqual(presence.label,"Approximately 3 active in Jukebox")
        let load=app.buttons["load-apple-music-player"].firstMatch
        XCTAssertTrue(load.waitForExistence(timeout:15))
        XCTAssertFalse(app.webViews.staticTexts["Synthetic Apple Music player (no remote audio)"].exists)
        if !load.isHittable {app.swipeUp()}
        guard load.isHittable else { XCTFail("The real manual Apple player Load is not reachable."); return }
        load.tap()
        let player=app.webViews.staticTexts["Synthetic Apple Music player (no remote audio)"].firstMatch
        guard player.waitForExistence(timeout:40) else { XCTFail("The exact baseline synthetic player did not appear after one Load."); return }
        let close=app.buttons.matching(NSPredicate(format:"identifier == %@ OR label == %@","apple-music-close","Close Apple Music player")).firstMatch
        XCTAssertTrue(close.waitForExistence(timeout:10) && close.isHittable)
        let originalY=player.frame.minY
        XCTAssertTrue(app.staticTexts["jukebox-discussion-title"].waitForExistence(timeout:15))
        // Scroll only the lower discussion, never the pinned player.
        let roomBottom=app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.83))
        let roomTop=app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.45))
        roomBottom.press(forDuration:0.08,thenDragTo:roomTop)
        XCTAssertTrue(player.exists && player.isHittable)
        XCTAssertEqual(player.frame.minY,originalY,accuracy:6)
        let direct=app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@","Direct reply fixture")).firstMatch
        if !direct.exists {roomBottom.press(forDuration:0.08,thenDragTo:roomTop)}
        XCTAssertTrue(direct.waitForExistence(timeout:8))
        XCTAssertFalse(app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@","Unrelated reply fixture")).firstMatch.exists)
        let reply=app.textViews["Reply text"].firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout:10))
        // XCTest can scroll this exact editor into the discussion viewport.
        reply.tap();reply.typeText("A synthetic Jukebox reply")
        let expected="A synthetic Jukebox reply"
        let received=XCTNSPredicateExpectation(predicate:NSPredicate { _,_ in
            reply.exists && (reply.value as? String) == expected
        },object:nil)
        guard XCTWaiter.wait(for:[received],timeout:30) == .completed else {
            XCTFail("The actual baseline reply draft is not exact; do not publish."); return
        }
        let publish=app.buttons["publish-public-draft"].firstMatch
        guard publish.waitForExistence(timeout:20),publish.isEnabled else { XCTFail("The actual baseline Publish action is not available."); return }
        publish.tap()
        let posted=app.staticTexts.containing(NSPredicate(format:"label CONTAINS %@","A synthetic Jukebox reply")).firstMatch
        XCTAssertTrue(posted.waitForExistence(timeout:20))
        XCTAssertTrue(posted.isHittable,"The new direct reply is revealed in the discussion after posting")
        XCTAssertTrue(player.exists && player.isHittable)
        XCTAssertTrue(close.exists && close.isHittable)
        close.tap()
        XCTAssertTrue(player.waitForNonExistence(timeout:10))
    }
    @MainActor func testFourPhotoGalleryStartsAtTappedIndexAndKeepsFeedPosition() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview","--giver-preview-photo-gallery"]
        app.launch()
        let thumbnails = (1...4).map { app.buttons["gallery-thumbnail-\($0)"].firstMatch }
        let second = thumbnails[1]
        XCTAssertTrue(second.waitForExistence(timeout:20))
        // A lazy second row may not be instantiated yet, or its activation
        // point may be invalid before scrolling. Never query isHittable on an
        // unrealized cell. Scroll in short increments using real geometry so
        // all four authorized image buttons settle in the visible feed.
        let viewport = app.frame.insetBy(dx: 0, dy: 64)
        func visible(_ element: XCUIElement) -> Bool {
            guard element.exists else { return false }
            let frame = element.frame
            return !frame.isEmpty && viewport.intersects(frame)
        }
        var allVisible = false
        for _ in 0..<12 {
            if thumbnails.allSatisfy(visible) { allVisible = true; break }
            if !visible(second) || second.frame.minY > viewport.minY + viewport.height * 0.26 {
                app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.78))
                    .press(forDuration:0.08,thenDragTo:app.coordinate(withNormalizedOffset:CGVector(dx:0.5,dy:0.63)))
            }
            RunLoop.current.run(until:Date().addingTimeInterval(0.4))
        }
        for thumbnail in thumbnails {
            XCTAssertTrue(thumbnail.waitForExistence(timeout:10))
        }
        XCTAssertTrue(allVisible || thumbnails.allSatisfy(visible), "All four loaded thumbnails must be visible before measuring the feed.")
        XCTAssertTrue(second.isHittable)
        var stable=false
        for _ in 0..<12 {
            let previousY=second.frame.minY
            RunLoop.current.run(until:Date().addingTimeInterval(0.45))
            if abs(second.frame.minY-previousY)<0.5 {stable=true;break}
        }
        XCTAssertTrue(stable,"Wait for the feed and loaded thumbnails to settle before opening the viewer")
        let originalY=second.frame.minY
        second.tap()
        let count=app.staticTexts["gallery-page-count"].firstMatch
        XCTAssertTrue(count.waitForExistence(timeout:15))
        XCTAssertEqual(count.label,"Photo 2 of 4")
        let next=app.buttons["gallery-next"].firstMatch
        let previous=app.buttons["gallery-previous"].firstMatch
        XCTAssertTrue(next.isEnabled && previous.isEnabled)
        let area=app.descendants(matching:.any).matching(identifier:"gallery-image-area").firstMatch
        XCTAssertTrue(area.waitForExistence(timeout:10))
        area.swipeLeft()
        XCTAssertEqual(count.label,"Photo 3 of 4")
        next.tap()
        XCTAssertEqual(count.label,"Photo 4 of 4")
        XCTAssertFalse(next.isEnabled)
        area.swipeRight()
        XCTAssertEqual(count.label,"Photo 3 of 4")
        previous.tap(); XCTAssertEqual(count.label,"Photo 2 of 4")
        previous.tap(); XCTAssertEqual(count.label,"Photo 1 of 4")
        XCTAssertFalse(previous.isEnabled)
        app.buttons["gallery-close"].tap()
        XCTAssertTrue(count.waitForNonExistence(timeout:10))
        XCTAssertTrue(second.waitForExistence(timeout:10))
        XCTAssertTrue(second.isHittable)
        XCTAssertEqual(second.frame.minY,originalY,accuracy:8)
    }
    @MainActor func testMutedKeywordsListAddAndRemove() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview","--giver-preview-muted-keywords"]
        app.launch()
        let input = app.textFields["muted-keyword-input"].firstMatch
        XCTAssertTrue(input.waitForExistence(timeout:20))
        input.tap()
        input.typeText("fixture phrase")
        let mute = app.buttons["mute-keyword"].firstMatch
        if !mute.isHittable { app.swipeUp() }
        XCTAssertTrue(mute.isHittable)
        mute.tap()
        let remove = app.buttons["remove-muted-keyword-00000000-0000-4000-8000-000000000001"].firstMatch
        XCTAssertTrue(remove.waitForExistence(timeout:15))
        XCTAssertTrue(app.staticTexts["fixture phrase"].exists)
        if !remove.isHittable { app.swipeDown() }
        XCTAssertTrue(remove.isHittable)
        remove.tap()
        XCTAssertTrue(app.staticTexts["fixture phrase"].waitForNonExistence(timeout:15))
    }
    @MainActor func testVisibleProfileHasDirectSafetyActions() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview","--giver-preview-profile-safety"]
        app.launch()
        let profile = app.buttons.matching(NSPredicate(format:"label CONTAINS %@","Maya R.")).firstMatch
        XCTAssertTrue(profile.waitForExistence(timeout:20))
        profile.tap()
        let report = app.buttons["profile-report-account"].firstMatch
        let block = app.buttons["profile-hard-block"].firstMatch
        XCTAssertTrue(report.waitForExistence(timeout:15))
        if !report.isHittable { app.swipeUp() }
        XCTAssertTrue(report.isHittable)
        report.tap()
        XCTAssertTrue(app.navigationBars["Send a report"].waitForExistence(timeout:10))
        app.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(block.waitForExistence(timeout:10))
        if !block.isHittable { app.swipeUp() }
        block.tap()
        let dialog = app.sheets["Hard block @mayar?"].firstMatch
        XCTAssertTrue(dialog.waitForExistence(timeout:10))
        let matches = dialog.buttons.matching(identifier:"confirm-profile-block")
        XCTAssertTrue(matches.firstMatch.waitForExistence(timeout:10))
        let confirm = matches.allElementsBoundByIndex.first(where:{$0.isHittable}) ?? matches.firstMatch
        XCTAssertTrue(confirm.isHittable)
        confirm.tap()
        let home = app.buttons["open-public-composer"]
        XCTAssertTrue(home.waitForExistence(timeout:15))
        XCTAssertFalse(block.exists)
    }

    @MainActor func testNewPostRequiresExplicitPiiConfirmation() {
        let app = XCUIApplication()
        app.launchArguments = ["--giver-preview","--giver-preview-pii-confirmation"]
        app.launch()
        let composer = app.buttons["open-public-composer"]
        XCTAssertTrue(composer.waitForExistence(timeout:20))
        composer.tap()
        let publish = app.buttons["publish-public-draft"]
        XCTAssertTrue(publish.waitForExistence(timeout:15))
        XCTAssertFalse(app.buttons["confirm-pii-publish"].exists)
        for _ in 0..<3 where !publish.isHittable { app.swipeUp() }
        XCTAssertTrue(publish.isHittable)
        publish.tap()
        let confirm = app.buttons["confirm-pii-publish"].firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout:15))
        for _ in 0..<2 where !confirm.isHittable { app.swipeUp() }
        XCTAssertTrue(confirm.isHittable)
        confirm.tap()
        XCTAssertTrue(composer.waitForExistence(timeout:15))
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

extension ProfileEditorUITests {
    @MainActor func testEightReactionChoicesPersistAndToggleOnNativeFeed() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-reactions"]
        app.launch()
        let menu=app.buttons["reaction-menu-00000000-0000-4000-8000-000000000001"].firstMatch
        // On a fresh Intel simulator the first app/AX snapshot can take
        // substantially longer than the action itself. Require the true feed
        // control, not just application launch, before issuing any reaction.
        guard app.wait(for:.runningForeground,timeout:60),
              menu.waitForExistence(timeout:60) else {
            XCTFail("The actual native reaction menu did not become available."); return
        }
        for _ in 0..<5 where !menu.isHittable { app.swipeUp() }
        guard menu.exists, menu.isHittable else { XCTFail("The native reaction menu is not reachable."); return }
        XCTAssertEqual(menu.label,"Like, 10 total reactions")
        menu.tap()
        for name in ["like","love","laugh","wow","sad","cheer","angry","skull"] {
            XCTAssertTrue(app.buttons.matching(identifier:"reaction-choice-"+name).firstMatch.waitForExistence(timeout:5),name)
        }
        let angry=app.buttons.matching(identifier:"reaction-choice-angry").firstMatch
        angry.tap()
        let angrySelected=NSPredicate(format:"label == %@","Angry, 11 total reactions, selected")
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:angrySelected,object:menu)],timeout:10),.completed)
        menu.tap()
        let skull=app.buttons.matching(identifier:"reaction-choice-skull").firstMatch
        XCTAssertTrue(skull.waitForExistence(timeout:5)); skull.tap()
        let skullSelected=NSPredicate(format:"label == %@","Skull, 11 total reactions, selected")
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:skullSelected,object:menu)],timeout:10),.completed)
        // Change feed tabs to trigger an actual synthetic server refetch.
        let following=app.buttons["Following"].firstMatch
        if !following.isHittable { app.swipeDown() }
        XCTAssertTrue(following.waitForExistence(timeout:10));following.tap()
        let latest=app.buttons["Latest"].firstMatch
        if !latest.isHittable { app.swipeDown() }
        XCTAssertTrue(latest.waitForExistence(timeout:10));latest.tap()
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:skullSelected,object:menu)],timeout:15),.completed)
        if !menu.isHittable { app.swipeUp() }
        menu.tap(); app.buttons.matching(identifier:"reaction-choice-skull").firstMatch.tap()
        let removed=NSPredicate(format:"label == %@","Like, 10 total reactions")
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:removed,object:menu)],timeout:10),.completed)
        menu.tap()
        let loveChoice = app.buttons.matching(identifier:"reaction-choice-love").firstMatch
        guard loveChoice.waitForExistence(timeout:15),loveChoice.isHittable else {
            XCTFail("The actual Love reaction choice is not reachable."); return
        }
        loveChoice.tap()
        let love=NSPredicate(format:"label == %@","Love, 11 total reactions, selected")
        // Never retap a mutation with an uncertain outcome: a second tap
        // could remove a successfully selected reaction. Wait for the exact
        // observed server-confirmed selection after the event loop settles.
        let result = XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:love,object:menu)],timeout:45)
        if result != .completed { print("SYNTHETIC REACTION LOVE result: \(menu.exists ? menu.label : "menu absent")") }
        XCTAssertEqual(result,.completed)
    }
    @MainActor func testUnknownReactionCanBeRemovedWithoutMisrepresentingLike() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-reactions","--giver-preview-reaction-unknown"]
        app.launch()
        let menu=app.buttons["reaction-menu-00000000-0000-4000-8000-000000000001"].firstMatch
        XCTAssertTrue(menu.waitForExistence(timeout:20))
        if !menu.isHittable { app.swipeUp() }
        XCTAssertEqual(menu.label,"Other reaction, 11 total reactions, selected")
        menu.tap(); app.buttons.matching(identifier:"remove-reaction").firstMatch.tap()
        let removed=NSPredicate(format:"label == %@","Like, 10 total reactions")
        XCTAssertEqual(XCTWaiter.wait(for:[XCTNSPredicateExpectation(predicate:removed,object:menu)],timeout:10),.completed)
    }
    @MainActor func testOldServerReactionRejectionDoesNotChangeSelection() {
        let app=XCUIApplication()
        app.launchArguments=["--giver-preview","--giver-preview-reactions","--giver-preview-reaction-old"]
        app.launch()
        let menu=app.buttons["reaction-menu-00000000-0000-4000-8000-000000000001"].firstMatch
        XCTAssertTrue(menu.waitForExistence(timeout:20))
        if !menu.isHittable { app.swipeUp() }
        menu.tap(); app.buttons.matching(identifier:"reaction-choice-angry").firstMatch.tap()
        let alert=app.alerts.firstMatch
        XCTAssertTrue(alert.waitForExistence(timeout:10)); XCTAssertTrue(alert.staticTexts["Unknown reaction."].exists)
        alert.buttons.firstMatch.tap()
        XCTAssertEqual(menu.label,"Like, 10 total reactions")
    }
}
