import XCTest
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import GiverCore

final class SocialVideoTests: XCTestCase {
    private func parse(_ raw: String) -> SocialVideo? { URL(string: raw).flatMap { SocialVideo(postedURL: $0) } }
    func testWebsiteCanonicalFormsAndTrackingRemoved() throws {
        for raw in [
            "https://www.facebook.com/user/videos/12345/?tracking=fixture",
            "https://m.facebook.com/watch/?v=12345&tracking=fixture",
            "https://facebook.com/reel/12345/#fixture",
            "https://www.facebook.com/video.php?v=12345",
            "https://facebook.com/story.php?story_fbid=12345&id=67890&tracking=fixture",
            "https://instagram.com/p/Synthetic123/?igsh=fixture",
            "https://www.instagram.com/reel/Synthetic123/",
            "https://www.tiktok.com/@synthetic/video/1234567890123456789?tracking=fixture",
            "https://tiktok.com/@synthetic.name/video/12345/"
        ] {
            let video = try XCTUnwrap(parse(raw), raw)
            let frame = try XCTUnwrap(video.frame, raw)
            XCTAssertFalse(video.url.absoluteString.contains("fixture"))
            XCTAssertFalse(frame.absoluteString.contains("fixture"))
            let host = video.provider == .facebook ? "www.facebook.com" : video.provider == .instagram ? "www.instagram.com" : "www.tiktok.com"
            XCTAssertEqual(frame.host, host)
            let html = try XCTUnwrap(video.playerHTML)
            XCTAssertTrue(html.contains("referrerpolicy=\"no-referrer\""))
            XCTAssertTrue(html.contains("sandbox=\"allow-scripts allow-same-origin allow-presentation\""))
            XCTAssertFalse(html.contains("allow-popups"))
            XCTAssertFalse(html.contains("allow-top-navigation"))
            XCTAssertFalse(html.contains("autoplay=true"))
            XCTAssertFalse(html.contains("autoplay=1"))
            XCTAssertFalse(html.contains("joingiver.ca"))
            if video.provider == .facebook {
                let href = URLComponents(url: frame, resolvingAgainstBaseURL: false)?.queryItems?.first(where: {$0.name == "href"})?.value
                XCTAssertEqual(href, video.url.absoluteString)
            }
        }
    }
    func testAlternateFacebookEmbedIsExplicitAndSameSelectedCanonicalID() throws {
        let reel=try XCTUnwrap(parse("https://facebook.com/reel/12345/?rdid=fixture"))
        let direct=try XCTUnwrap(parse("https://m.facebook.com/watch/?v=12345&tracking=fixture"))
        let alternate=try XCTUnwrap(reel.alternateFacebookFrame)
        XCTAssertEqual(alternate.absoluteString,"https://www.facebook.com/video/embed?video_id=12345")
        XCTAssertEqual(direct.alternateFacebookFrame,alternate)
        XCTAssertFalse(reel.playerHTML!.contains("/video/embed"),"Primary iframe does not request alternate")
        XCTAssertFalse(reel.allowsChildNavigation(alternate), "Alternate route is not open before explicit choice")
        let html=try XCTUnwrap(reel.playerHTML(alternateFacebook:true))
        XCTAssertTrue(html.contains("src=\"https://www.facebook.com/video/embed?video_id=12345\""))
        XCTAssertTrue(html.contains("referrerpolicy=\"no-referrer\""))
        XCTAssertTrue(html.contains("sandbox=\"allow-scripts allow-same-origin allow-presentation\""))
        XCTAssertFalse(html.contains("allow-popups"));XCTAssertFalse(html.contains("allow-top-navigation"))
        XCTAssertFalse(html.contains("fixture"));XCTAssertFalse(html.contains("autoplay=true"))
        XCTAssertTrue(reel.allowsChildNavigation(alternate,alternateFacebook:true))
        XCTAssertEqual(SocialVideoFrameHTTP.from(200),.connected)
        XCTAssertEqual(SocialVideoFrameHTTP.from(302),.ignored)
        XCTAssertEqual(SocialVideoFrameHTTP.from(403),.providerError)
        XCTAssertEqual(SocialVideoFrameHTTP.from(503),.providerError)
        XCTAssertTrue(reel.allowsChildNavigation(URL(string:"https://m.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Fvideo.php%3Fv%3D12345")!,alternateFacebook:true))
        for raw in [
            "https://www.facebook.com/video/embed?video_id=999",
            "https://www.facebook.com/video/embed?video_id=12345&tracking=fixture",
            "https://www.facebook.com/video/embed?video_id=12345&video_id=12345",
            "https://www.facebook.com/video/embed?video_id=12345#fixture",
            "https://m.facebook.com/video/embed?video_id=12345",
            "https://www.facebook.com.evil.invalid/video/embed?video_id=12345",
            "https://ignored@www.facebook.com/video/embed?video_id=12345",
            "https://www.facebook.com/login.php",
            "https://m.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Freel%2F999%2F",
            "https://www.facebook.com/plugins/post.php?href=https%3A%2F%2Fwww.facebook.com%2Fstory.php%3Fstory_fbid%3D12345%26id%3D67890"
        ] {XCTAssertFalse(reel.allowsChildNavigation(URL(string:raw)!,alternateFacebook:true),raw)}
        for raw in ["https://facebook.com/story.php?story_fbid=12345&id=67890","https://fb.watch/Synthetic123/","https://www.tiktok.com/@synthetic/video/12345","https://instagram.com/reel/Synthetic123/"] {
            let candidate=try XCTUnwrap(parse(raw))
            XCTAssertNil(candidate.alternateFacebookFrame)
            XCTAssertNil(candidate.playerHTML(alternateFacebook:true))
            XCTAssertFalse(candidate.allowsChildNavigation(alternate,alternateFacebook:true))
        }
    }
    func testShortLinksOnlyResolveAfterConsentAndResponseIsRevalidated() throws {
        for raw in ["https://facebook.com/share/v/Synthetic123/?tracking=fixture", "https://www.facebook.com/share/r/Synthetic123/", "https://fb.watch/Synthetic123/?fbclid=fixture"] {
            let video = try XCTUnwrap(parse(raw))
            XCTAssertTrue(video.short)
            XCTAssertFalse(video.url.absoluteString.contains("fixture"))
            XCTAssertNil(video.frame)
            XCTAssertNil(video.playerHTML)
        }
        XCTAssertNotNil(SocialVideo.resolvedFacebook("https://www.facebook.com/story.php?story_fbid=12345&id=67890"))
        for raw in ["https://facebook.com/share/v/Synthetic123/", "https://instagram.com/reel/Synthetic123/", "https://evil.invalid/reel/123", "https://www.facebook.com/story.php?story_fbid=123&id=456&id=789"] {
            XCTAssertNil(SocialVideo.resolvedFacebook(raw))
        }
        XCTAssertNil(SocialVideo.resolvedFacebook(nil))
        for raw in ["https://vm.tiktok.com/Synthetic123/?tracking=fixture", "https://vt.tiktok.com/Synthetic123/", "https://www.tiktok.com/t/Synthetic123/?tracking=fixture"] {
            let video = try XCTUnwrap(parse(raw))
            XCTAssertEqual(video.provider, .tiktok)
            XCTAssertTrue(video.short)
            XCTAssertNil(video.frame)
            XCTAssertFalse(video.url.absoluteString.contains("fixture"))
        }
        XCTAssertNotNil(SocialVideo.resolved("https://www.tiktok.com/@synthetic/video/12345", provider: .tiktok))
        XCTAssertNil(SocialVideo.resolved("https://www.facebook.com/reel/12345", provider: .tiktok))
        XCTAssertNil(SocialVideo.resolved("https://vm.tiktok.com/Synthetic123/", provider: .tiktok))
    }
    func testUnsupportedUrlsAndEmbeddedTextRemainPlainLinks() {
        for raw in [
            "http://www.facebook.com/reel/12345",
            "https://www.facebook.com.evil.invalid/reel/12345",
            "https://evil@facebook.com/reel/12345",
            "https://facebook.com@evil.invalid/reel/12345",
            "https://facebook.com:443/reel/12345",
            "https://facebook.com/groups/123/videos/456",
            "https://facebook.com/watch?v=12345&v=98765",
            "https://instagram.com/direct/inbox",
            "https://www.instagram.com/reel/Synthetic%2F123",
            "https://www.instagram.com/p/Synthetic123/embed/",
            "https://facebook.com/share/v/xyz",
            "https://www.facebook.com/share/v/Synthetic123/extra",
            "http://www.tiktok.com/@synthetic/video/12345",
            "https://www.tiktok.com.evil.invalid/@synthetic/video/12345",
            "https://evil@www.tiktok.com/@synthetic/video/12345",
            "https://www.tiktok.com/@synthetic/video/abc",
            "https://www.tiktok.com/@synthetic/music/12345",
            "https://vm.tiktok.com/Synthetic123/extra",
            "https://www.tiktok.com/player/v1/12345"
        ] { XCTAssertNil(parse(raw),raw) }
        XCTAssertNil(SocialVideo.first(in: "https://evil.invalid/?next=https://facebook.com/reel/123"))
        XCTAssertNil(SocialVideo.first(in: "next=https://facebook.com/reel/123"))
        XCTAssertEqual(SocialVideo.first(in: "Watch (https://fb.watch/Synthetic123/).")?.short, true)
        XCTAssertEqual(SocialVideo.first(in: "https://instagram.com/reel/Synthetic123 https://facebook.com/reel/123")?.provider, .instagram)
    }
    func testNavigationAndVisibilityGuards() throws {
        let video = try XCTUnwrap(parse("https://facebook.com/reel/12345"))
        XCTAssertEqual(video.localShellURL.absoluteString,"https://joingiver.ca/native-player")
        XCTAssertTrue(video.frame?.absoluteString.contains("href=https%3A%2F%2Fwww.facebook.com%2Freel%2F12345%2F") == true)
        XCTAssertTrue(video.allowsChildNavigation(try XCTUnwrap(video.frame)))
        XCTAssertTrue(video.allowsChildNavigation(URL(string:"https://m.facebook.com/plugins/video.php?href=https%3A%2F%2Fwww.facebook.com%2Freel%2F12345%2F")!))
        XCTAssertFalse(video.allowsChildNavigation(URL(string:"https://www.facebook.com/login.php")!))
        XCTAssertFalse(video.allowsChildNavigation(URL(string:"https://m.facebook.com/plugins/video.php?href=https%3A%2F%2Fevil.invalid%2Freel%2F123")!))
        XCTAssertTrue(video.playerHTML?.contains("https://m.facebook.com/plugins/video.php") == true)
        for raw in ["https://www.facebook.com.evil.invalid/", "http://facebook.com/", "https://joingiver.ca/", "https://user@facebook.com/", "file:///tmp/test"] {
            XCTAssertFalse(video.allowsChildNavigation(URL(string:raw)!))
        }
        let tikTok = try XCTUnwrap(parse("https://www.tiktok.com/@synthetic/video/12345"))
        XCTAssertTrue(tikTok.allowsChildNavigation(URL(string:"https://www.tiktok.com/player/v1/12345?autoplay=0")!))
        XCTAssertFalse(tikTok.allowsChildNavigation(URL(string:"https://www.tiktok.com/player/v1/12345?autoplay=1")!))
        XCTAssertFalse(tikTok.allowsChildNavigation(URL(string:"https://www.tiktok.com/player/v1/67890?autoplay=0")!))
        XCTAssertFalse(tikTok.allowsChildNavigation(URL(string:"https://www.tiktok.com.evil.invalid/player/v1/12345")!))
        func allowed(_ bits: [Bool]) -> Bool {
            SocialVideoLoadPolicy.canAutoLoad(consented: bits[0], visible: bits[1], active: bits[2], slotFree: bits[3], attempted: bits[4], reduceMotion: bits[5])
        }
        let input = [true,true,true,true,false,false]
        XCTAssertTrue(allowed(input))
        for index in input.indices {
            var variant = input; variant[index].toggle()
            XCTAssertFalse(allowed(variant), "gate \(index)")
        }
    }
    @MainActor func testPrivateConversionRequiresConsentAndReturnsOnlyCanonicalUrl() async throws {
        SocialResolverProtocol.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [SocialResolverProtocol.self]
        let api = GiverAPI(base: URL(string:"https://fixture.invalid")!, configuration: config)
        let short = try XCTUnwrap(parse("https://www.facebook.com/share/v/Synthetic123/?tracking=fixture"))
        let direct = try XCTUnwrap(parse("https://facebook.com/reel/12345"))
        let ignored = try await api.convertPrivateShare(direct, memberID:"fixture-user", consent:true)
        XCTAssertNil(ignored)
        let refused = try await api.convertPrivateShare(short, memberID:"fixture-user", consent:false)
        XCTAssertNil(refused)
        XCTAssertTrue(SocialResolverProtocol.paths().isEmpty)
        let result = try await api.convertPrivateShare(short, memberID:"fixture-user", consent:true)
        XCTAssertEqual(result?.absoluteString, "https://www.facebook.com/story.php?story_fbid=12345&id=67890")
        let tikTok = try XCTUnwrap(parse("https://vm.tiktok.com/Synthetic123/?tracking=fixture"))
        let resolvedTikTok = try await api.convertPrivateShare(tikTok,memberID:"fixture-user",consent:true)
        XCTAssertEqual(resolvedTikTok?.absoluteString, "https://www.tiktok.com/@synthetic/video/1234567890123456789")
        let unverified = try XCTUnwrap(parse("https://fb.watch/Unverified123/"))
        let invalid = try await api.convertPrivateShare(unverified,memberID:"fixture-user",consent:true)
        XCTAssertNil(invalid, "provider result containing tracking must not be accepted")
        do {
            _ = try await api.convertPrivateShare(short, memberID:"other-account", consent:true)
            XCTFail("A stale account must not initiate provider resolution")
        } catch { XCTAssertEqual((error as? APIError)?.status,403) }
        XCTAssertEqual(SocialResolverProtocol.paths(), ["/api/me", "/api/share/convert", "/api/share/convert", "/api/share/convert"])
    }

    @MainActor func testAuthorRepairRequiresExplicitConsentAndCanonicalTicket() async throws {
        SocialResolverProtocol.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [SocialResolverProtocol.self]
        let api = GiverAPI(base: URL(string:"https://fixture.invalid")!, configuration: config)
        let post = try JSONDecoder().decode(Post.self,from:Data(#"{"id":"00000000-0000-4000-8000-000000000001","body":"[Link hidden to protect personal information. Ask for a direct public link.]","author":{"id":"fixture-user","handle":"testuser","displayName":"Test User"},"likeCount":12,"replyCount":3}"#.utf8))
        XCTAssertTrue(post.canRepairPublicLink(viewerID:"fixture-user"))
        XCTAssertFalse(post.canRepairPublicLink(viewerID:"other"))
        let denied = try await api.previewPublicLinkRepair(post:post,memberID:"fixture-user",consent:false)
        XCTAssertNil(denied)
        let wrong = try await api.previewPublicLinkRepair(post:post,memberID:"other",consent:true)
        XCTAssertNil(wrong)
        XCTAssertTrue(SocialResolverProtocol.paths().isEmpty)
        let result = try await api.previewPublicLinkRepair(post:post,memberID:"fixture-user",consent:true)
        let preview = try XCTUnwrap(result)
        XCTAssertEqual(preview.verifiedURL?.absoluteString,"https://www.facebook.com/reel/12345/")
        XCTAssertTrue(preview.validTicket)
        XCTAssertEqual(SocialResolverProtocol.paths(),["/api/me","/api/posts/00000000-0000-4000-8000-000000000001/repair-link"])
        let updated = try await api.confirmPublicLinkRepair(post:post,memberID:"fixture-user",preview:preview)
        XCTAssertEqual(updated.id,post.id)
        XCTAssertEqual(updated.likeCount,12)
        XCTAssertEqual(updated.replyCount,3)
        XCTAssertFalse(updated.canRepairPublicLink(viewerID:"fixture-user"))
        XCTAssertEqual(SocialResolverProtocol.paths().count,3)
        XCTAssertNil(PublicLinkRepairPreview(url:"https://www.facebook.com/reel/12345/?rdid=unsafe",ticket:String(repeating:"A",count:43)).verifiedURL)
        XCTAssertFalse(PublicLinkRepairPreview(url:"https://www.facebook.com/reel/12345/",ticket:"invalid").validTicket)
    }
    @MainActor func testPublicApiRefusesOpaquePostsBeforeAnyNetworkAndSendsCleanDirectUrl() async throws {
        SocialResolverProtocol.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [SocialResolverProtocol.self]
        let api = GiverAPI(base: URL(string:"https://fixture.invalid")!, configuration: config)
        let opaque = "https://facebook.com/share/r/PrivateToken123/"
        for (body,reply,quote) in [(opaque,nil as String?,nil as String?), (opaque,"00000000-0000-4000-8000-000000000001",nil), (opaque,nil,"00000000-0000-4000-8000-000000000001")] {
            do { try await api.publish(body,replyToId:reply,quoteOfId:quote); XCTFail("Public write must fail closed") }
            catch { XCTAssertEqual((error as? APIError)?.status,422) }
        }
        do { try await api.suggestNote("00000000-0000-4000-8000-000000000001",body:"A factual note",source:opaque); XCTFail("Opaque context-note source") }
        catch { XCTAssertEqual((error as? APIError)?.status,422) }
        do { try await api.queueSong(title:"Song",artist:"Artist",link:"https://youtu.be/abcdefghijk",comment:opaque); XCTFail("Opaque public song comment") }
        catch { XCTAssertEqual((error as? APIError)?.status,422) }
        XCTAssertTrue(SocialResolverProtocol.paths().isEmpty)
        try await api.publish("https://www.facebook.com/reel/12345/?rdid=fixture&share_url=https%3A%2F%2Ffacebook.com%2Fshare%2Fr%2FPrivateToken123")
        XCTAssertEqual(SocialResolverProtocol.paths(), ["/api/me", "/api/posts"])
    }
}

private final class SocialResolverProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var observed: [String] = []
    static func reset() { lock.lock(); defer { lock.unlock() }; observed = [] }
    static func paths() -> [String] { lock.lock(); defer { lock.unlock() }; return observed }
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "fixture.invalid" }
    private func bodyBytes() -> Data {
        if let bytes = request.httpBody { return bytes }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open(); defer { stream.close() }
        var result = Data()
        var buffer = [UInt8](repeating:0,count:4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer,maxLength:buffer.count)
            if count <= 0 { break }
            result.append(contentsOf:buffer.prefix(count))
        }
        return result
    }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        Self.lock.lock(); Self.observed.append(request.url?.path ?? ""); Self.lock.unlock()
        let body: String
        switch request.url?.path {
        case "/api/me":
            body = #"{"user":{"id":"fixture-user","handle":"testuser","displayName":"Test User"},"csrf":"fixture-only"}"#
        case "/api/share/convert":
            XCTAssertEqual(request.httpMethod,"POST")
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-only")
            XCTAssertEqual(request.value(forHTTPHeaderField:"Origin"),"https://fixture.invalid")
            let payload = try? JSONSerialization.jsonObject(with:bodyBytes()) as? [String:Any]
            XCTAssertEqual(Set(payload?.keys.map{$0} ?? []),Set(["url","consent"]))
            XCTAssertEqual(payload?["consent"] as? Bool,true)
            switch payload?["url"] as? String {
            case "https://www.facebook.com/share/v/Synthetic123/":
                body = #"{"url":"https://www.facebook.com/story.php?story_fbid=12345&id=67890"}"#
            case "https://vm.tiktok.com/Synthetic123/":
                body = #"{"url":"https://www.tiktok.com/@synthetic/video/1234567890123456789"}"#
            case "https://fb.watch/Unverified123/":
                body = #"{"url":"https://www.facebook.com/reel/12345/?rdid=unsafe"}"#
            default:
                XCTFail("Unexpected normalized short URL")
                body = #"{"url":null}"#
            }
        case "/api/posts/00000000-0000-4000-8000-000000000001/repair-link":
            XCTAssertEqual(request.httpMethod,"POST")
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-only")
            let payload = (try? JSONSerialization.jsonObject(with:bodyBytes()) as? [String:Any]) ?? [:]
            if payload["action"] as? String == "preview" {
                XCTAssertEqual(Set(payload.keys),Set(["action","consent"]))
                XCTAssertEqual(payload["consent"] as? Bool,true)
                body = #"{"url":"https://www.facebook.com/reel/12345/","ticket":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}"#
            } else {
                XCTAssertEqual(Set(payload.keys),Set(["action","ticket"]))
                XCTAssertEqual(payload["ticket"] as? String,String(repeating:"A",count:43))
                body = #"{"post":{"id":"00000000-0000-4000-8000-000000000001","body":"https://www.facebook.com/reel/12345/","author":{"id":"fixture-user","handle":"testuser","displayName":"Test User"},"likeCount":12,"replyCount":3}}"#
            }
        case "/api/posts":
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-only")
            let payload = try? JSONSerialization.jsonObject(with:bodyBytes()) as? [String:Any]
            XCTAssertEqual(payload?["body"] as? String,"https://www.facebook.com/reel/12345/")
            body = #"{"ok":true}"#
        default:
            XCTFail("Unexpected request to provider or obsolete resolver")
            body = #"{"error":"Synthetic failure"}"#
        }
        let response = HTTPURLResponse(url:request.url!,statusCode:200,httpVersion:"HTTP/1.1",headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:Data(body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
