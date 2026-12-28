import XCTest
@testable import GiverCore

final class GiverTabletLayoutTests: XCTestCase {
    func testPhoneAndNarrowTabletRetainCompactNavigation() {
        XCTAssertFalse(GiverTabletLayout(isPad: false, width: 1000, accessibilityText: false).usesSidebar)
        for width in [CGFloat(320), 500, 700, 819] {
            XCTAssertFalse(GiverTabletLayout(isPad: true, width: width, accessibilityText: false).usesSidebar)
        }
    }

    func testRegularTabletUsesSidebarWithBoundedReadingColumn() {
        let portrait = GiverTabletLayout(isPad: true, width: 834, accessibilityText: false)
        let landscape = GiverTabletLayout(isPad: true, width: 1194, accessibilityText: false)
        XCTAssertTrue(portrait.usesSidebar)
        XCTAssertTrue(landscape.usesSidebar)
        XCTAssertGreaterThan(portrait.width - portrait.sidebarWidth, 600)
        XCTAssertEqual(landscape.readingWidth, 860)
        XCTAssertLessThan(landscape.readingWidth, landscape.width - landscape.sidebarWidth)
        XCTAssertFalse(GiverTabletLayout(isPad: true, width: 1366, accessibilityText: true).usesSidebar)
    }
}
