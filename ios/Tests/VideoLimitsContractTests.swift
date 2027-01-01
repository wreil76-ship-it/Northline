import XCTest
@testable import GiverCore

final class VideoLimitsContractTests: XCTestCase {
    func testVideoLimitsMatchServer() {
        XCTAssertEqual(GiverVideoLimits.maxDurationSeconds, 180)
        XCTAssertEqual(GiverVideoLimits.maxUploadBytes, 40 * 1024 * 1024)
        XCTAssertEqual(GiverVideoLimits.uploadTimeout, 165)
        XCTAssertFalse(GiverVideoLimits.tooLong(150))
        XCTAssertFalse(GiverVideoLimits.tooLong(180))
        XCTAssertTrue(GiverVideoLimits.tooLong(181))
        XCTAssertFalse(GiverVideoLimits.tooLong(.nan))
        XCTAssertEqual(GiverVideoLimits.sizeMessage, "Videos must be 40 MB or smaller.")
        XCTAssertEqual(GiverVideoLimits.durationMessage, "Choose a video no longer than 180 seconds.")
    }
}
