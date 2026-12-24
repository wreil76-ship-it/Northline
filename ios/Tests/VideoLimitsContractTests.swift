import XCTest
@testable import GiverCore

final class VideoLimitsContractTests: XCTestCase {
    func testVideoLimitsMatchServer() {
        XCTAssertEqual(GiverVideoLimits.maxDurationSeconds, 60)
        XCTAssertEqual(GiverVideoLimits.maxUploadBytes, 20 * 1024 * 1024)
    }
}
