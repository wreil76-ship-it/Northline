import XCTest
import Foundation
@testable import GiverCore

final class PublicShareProtectionTests: XCTestCase {
    func testOpaqueAndSensitiveLinksNeverDisplayOrPublishRawToken() {
        for raw in [
            "https://www.facebook.com/share/r/PrivateShareToken123/?mibextid=abc",
            "[video](HTTPS://WWW.FACEBOOK.COM/SHARE/V/PrivateShareToken123/)",
            "facebook.com/share/p/PrivateShareToken123/",
            "//m.facebook.com/Share/R/PrivateShareToken123/",
            "https://www.facebook.com/%73hare%2Fr%2FPrivateShareToken123%2F",
            "https://fb.watch/PrivateShareToken123/",
            "https://www.instagram.com/share/reel/PrivateShareToken123/",
            "https://instagram.com/s/PrivateShareToken123/",
            "https://ig.me/PrivateShareToken123/",
            "https://vm.tiktok.com/PrivateShareToken123/",
            "https://vt.tiktok.com/PrivateShareToken123/",
            "https://www.tiktok.com/t/PrivateShareToken123/",
            "https://example.invalid/wrapper?next=https%3A%2F%2Ffacebook.com%2Fshare%2Fr%2FPrivateShareToken123",
            "https://example.invalid/file?access_token=PrivateShareToken123",
            "https://example.invalid/path?email=PrivateShareToken123%40example.invalid",
            "https://example.invalid/path?signature=PrivateShareToken123&utm_source=share",
            "https://alice:PrivateShareToken123@example.invalid/path"
        ] {
            let result = PublicShareProtection.inspect(raw)
            XCTAssertTrue(result.blocked, raw)
            XCTAssertTrue(result.text.contains(PublicShareProtection.placeholder),raw)
            XCTAssertFalse(result.text.contains("PrivateShareToken123"),raw)
        }
        for raw in ["https://facebook.com/share/p/PrivateShareToken123/", "https://instagram.com/share/reel/PrivateShareToken123/", "https://facebook.com/share/r/PrivateShareToken123/?access_token=secret", "https://facebook.com/share/r/PrivateShareToken123/?token=secret", "facebook.com/share/v/PrivateShareToken123/", "https://example.invalid/redirect?next=https://fb.watch/PrivateShareToken123/"] {
            XCTAssertNil(PublicShareProtection.inspect(raw).issue?.candidate, raw)
        }
    }
    func testDirectPublicLinkCleaningKeepsContentAndCreator() {
        for (raw,expected) in [
            ("https://www.facebook.com/reel/123456789012345/?rdid=private&share_url=https%3A%2F%2Ffacebook.com%2Fshare%2Fr%2Fprivate","https://www.facebook.com/reel/123456789012345/"),
            ("https://www.facebook.com/story.php?story_fbid=123456789012345&id=456789012345&mibextid=private","https://www.facebook.com/story.php?story_fbid=123456789012345&id=456789012345"),
            ("https://facebook.com/some-page/posts/public?rdid=private&id=42","https://facebook.com/some-page/posts/public?id=42"),
            ("https://www.instagram.com/p/Synthetic123/?igsh=private","https://www.instagram.com/p/Synthetic123/"),
            ("https://www.tiktok.com/@somecreator/video/1234567890123456789?_t=private&sender_web_id=123","https://www.tiktok.com/@somecreator/video/1234567890123456789"),
            ("https://youtu.be/abcdefghijk?si=private&t=30","https://youtu.be/abcdefghijk?t=30"),
            ("https://www.youtube.com/watch?v=abcdefghijk&list=PLabc&si=private","https://www.youtube.com/watch?v=abcdefghijk&list=PLabc"),
            ("https://example.invalid/product?id=123&utm_source=private&color=red","https://example.invalid/product?id=123&color=red"),
            ("https://facebook.com.evil.invalid/share/r/not-facebook","https://facebook.com.evil.invalid/share/r/not-facebook"),
            ("https://example.invalid/resource?id=123&signature=keep","https://example.invalid/resource?id=123&signature=keep")
        ] {
            let result = PublicShareProtection.inspect(raw)
            XCTAssertFalse(result.blocked,raw)
            XCTAssertEqual(result.text,expected,raw)
        }
    }
    func testConversionReplacesOnlyOriginalRangeAndPreservesSurroundingDraft() throws {
        let raw = "https://www.facebook.com/share/r/PrivateShareToken123/?mibextid=fixture"
        let draft = "👋 [Video](\(raw)). Again \(raw)."
        let issue = try XCTUnwrap(PublicShareProtection.inspect(draft).issue)
        let candidate = try XCTUnwrap(issue.candidate)
        XCTAssertEqual(candidate.url.absoluteString,"https://www.facebook.com/share/r/PrivateShareToken123/")
        XCTAssertEqual(issue.raw,raw)
        let verified = try XCTUnwrap(PublicShareProtection.verifiedCanonical("https://www.facebook.com/reel/12345/",provider:.facebook))
        let changed = try XCTUnwrap(issue.replacing(in:draft,with:verified))
        XCTAssertEqual(changed.text,"👋 [Video](https://www.facebook.com/reel/12345/). Again \(raw).")
        XCTAssertEqual(changed.caret.location,issue.range.location + verified.absoluteString.utf16.count)
        XCTAssertTrue(PublicShareProtection.inspect(changed.text).blocked, "Other opaque occurrence remains blocked")
        XCTAssertNil(issue.replacing(in:"changed prefix \(draft)",with:verified))
        XCTAssertNil(issue.replacing(in:draft,with:URL(string:"https://www.tiktok.com/@abc/video/123")!))
    }
    func testStrictProviderResponseNeverAcceptsTrackingOrNewShortLink() {
        for raw in ["https://facebook.com/reel/12345/","https://www.facebook.com/reel/12345/?rdid=unsafe","http://www.facebook.com/reel/12345/","https://www.facebook.com/share/r/PrivateShareToken123/","https://www.facebook.com.evil.invalid/reel/12345/","https://www.tiktok.com/@synthetic/video/12345"] {
            XCTAssertNil(PublicShareProtection.verifiedCanonical(raw,provider:.facebook),raw)
        }
        XCTAssertNotNil(PublicShareProtection.verifiedCanonical("https://www.facebook.com/reel/12345/",provider:.facebook))
        XCTAssertNotNil(PublicShareProtection.verifiedCanonical("https://www.tiktok.com/@synthetic/video/12345",provider:.tiktok))
        XCTAssertNil(PublicShareProtection.verifiedCanonical(nil,provider:.tiktok))
    }
}
