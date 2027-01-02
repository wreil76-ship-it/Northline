import XCTest
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import GiverCore

final class YouTubeLinkTests: XCTestCase {
    let id = "dQw4w9WgXcQ"
    func testOrdinarySupportedLinksCanonicalizeOnlyVideoIdentity() {
        for input in [
            "https://www.youtube.com/watch?v=\(id)",
            "https://youtube.com/watch?t=9&v=\(id)&list=private&si=tracking",
            "https://m.youtube.com/watch?v=\(id)#secret",
            "https://youtu.be/\(id)?si=share&t=30",
            "https://www.youtube.com/shorts/\(id)?feature=share",
            "HTTPS://YOUTUBE.COM/watch?v=\(id)",
        ] {
            let parsed = URL(string:input).flatMap { YouTubeVideo(postedURL:$0) }
            XCTAssertEqual(parsed?.id,id,input)
            XCTAssertEqual(parsed?.watchURL.absoluteString,"https://www.youtube.com/watch?v=\(id)")
            XCTAssertEqual(parsed?.embedURL.absoluteString,"https://www.youtube-nocookie.com/embed/\(id)?playsinline=1&autoplay=0&controls=1")
        }
    }
    func testUnsupportedHostPathCredentialsAndBadIdentifiersRemainExternal() {
        for input in [
            "http://www.youtube.com/watch?v=\(id)",
            "javascript:alert(1)","file:///tmp/\(id)",
            "https://www.youtube.com.example.net/watch?v=\(id)",
            "https://www.youtube.com@evil.example.org/watch?v=\(id)",
            "https://evil@www.youtube.com/watch?v=\(id)",
            "https://www.youtube.com:443/watch?v=\(id)",
            "https://www.youtube.com./watch?v=\(id)",
            "https://evil.example.org/?redirect=https://youtu.be/\(id)",
            "https://www.youtube.com/watch?v=\(id)&v=AbCdEfGhIJK",
            "https://www.youtube.com/watch?v=\(id)&v=\(id)",
            "https://www.youtube.com/watch?v=",
            "https://www.youtube.com/watch?v=too-short",
            "https://www.youtube.com/watch?v=aaaaaaa%2Faaa",
            "https://www.youtube.com/watch?v=abcdefghij%0A",
            "https://youtu.be/\(id)/more",
            "https://www.youtube.com/shorts/\(id)/extra",
            "https://www.youtube.com/playlist?list=PL000",
            "https://www.youtube.com/embed/\(id)",
            "https://www.youtube-nocookie.com/embed/\(id)",
            "https://www.youtube.com/live/\(id)",
            "https://music.youtube.com/watch?v=\(id)"
        ] {
            XCTAssertNil(URL(string:input).flatMap{YouTubeVideo(postedURL:$0)},input)
        }
        XCTAssertFalse(YouTubeVideo.validID("abcdefghij\n"))
        XCTAssertFalse(YouTubeVideo.validID("abcdefghijé"))
        XCTAssertTrue(YouTubeVideo.validID("abcDEF_123-"))
    }
    func testTextExtractionDoesNotLoadUnsupportedOrNestedLinks() {
        XCTAssertEqual(YouTubeVideo.first(in:"Watch (https://youtu.be/\(id)?si=nope). Thanks!")?.id,id)
        XCTAssertEqual(YouTubeVideo.first(in:"https://other.example/link then https://www.youtube.com/shorts/\(id)")?.id,id)
        XCTAssertNil(YouTubeVideo.first(in:"https://evil.example/?target=https://youtu.be/\(id)"))
        XCTAssertNil(YouTubeVideo.first(in:"http://youtube.com/watch?v=\(id)"))
        XCTAssertNil(YouTubeVideo.first(in:"Share youtube.com/watch?v=\(id)"))
    }
    func testNoAutoplayAndMainDocumentAllowlist() throws {
        let video=try XCTUnwrap(YouTubeVideo(id:id))
        XCTAssertTrue(video.allowsMainDocument(video.embedURL))
        XCTAssertFalse(video.allowsMainDocument(video.watchURL))
        XCTAssertFalse(video.allowsMainDocument(URL(string:"https://www.youtube-nocookie.com/embed/\(id)?playsinline=1&autoplay=1&controls=1")!))
        XCTAssertFalse(video.allowsMainDocument(URL(string:"https://www.youtube-nocookie.com/embed/AbCdEfGhIJK?playsinline=1&autoplay=0&controls=1")!))
        XCTAssertFalse(video.allowsMainDocument(URL(string:"https://www.youtube-nocookie.com.evil.org/embed/\(id)?playsinline=1&autoplay=0&controls=1")!))
        XCTAssertFalse(video.allowsMainDocument(URL(string:"https://www.youtube-nocookie.com/embed/\(id)?playsinline=1&autoplay=0&controls=1&foo=bar")!))
        XCTAssertNil(video.playerRequest(bundleID:nil))
        XCTAssertNil(video.playerRequest(bundleID:"com.evil.app"))
        let request=try XCTUnwrap(video.playerRequest(bundleID:"ca.joingiver.app"))
        XCTAssertEqual(request.url,video.embedURL)
        XCTAssertEqual(request.value(forHTTPHeaderField:"Referer"),"https://ca.joingiver.app")
        XCTAssertNil(request.value(forHTTPHeaderField:"Authorization"))
        XCTAssertNil(request.value(forHTTPHeaderField:"Cookie"))
        XCTAssertTrue(YouTubeVideo.safeExternalHTTPS(video.watchURL))
        XCTAssertFalse(YouTubeVideo.safeExternalHTTPS(URL(string:"http://youtube.com/watch?v=\(id)")!))
        XCTAssertFalse(YouTubeVideo.safeExternalHTTPS(URL(string:"https://name:secret@youtube.com/watch?v=\(id)")!))
    }
    func testAutoplayUsesOfficialMuteBeforePlayAndPrivateWrapper() throws {
        let video = try XCTUnwrap(YouTubeVideo(id: id))
        XCTAssertNil(video.autoplayHTML(bundleID: nil))
        XCTAssertNil(video.autoplayHTML(bundleID: "com.other.app"))
        let html = try XCTUnwrap(video.autoplayHTML(bundleID: YouTubeVideo.appID))
        XCTAssertTrue(html.contains("https://www.youtube-nocookie.com/embed/" + id))
        XCTAssertTrue(html.contains("enablejsapi=1"))
        XCTAssertTrue(html.contains("autoplay=0"))
        XCTAssertTrue(html.contains("event.target.mute(); event.target.playVideo();"))
        XCTAssertTrue(html.contains("https://www.youtube.com/iframe_api"))
        XCTAssertFalse(html.contains("autoplay=1"))
        XCTAssertFalse(html.contains("si=tracking"))
        XCTAssertTrue(YouTubeVideo.allowsAutoplayWrapperDocument(URL(string: "https://ca.joingiver.app/")!))
        XCTAssertFalse(YouTubeVideo.allowsAutoplayWrapperDocument(video.embedURL))
        XCTAssertFalse(YouTubeVideo.allowsAutoplayWrapperDocument(URL(string: "https://ca.joingiver.app.evil.example/")!))
    }
    func testAutoplayRequiresConsentVisibilityActiveHomeAndExclusiveSlot() {
        func decision(_ bits: [Bool]) -> Bool {
            YouTubeAutoplayPolicy.canStart(consented: bits[0], permitted: bits[1], onHome: bits[2],
                visible: bits[3], active: bits[4], slotFree: bits[5], attempted: bits[6], reduceMotion: bits[7])
        }
        let allowed = [true,true,true,true,true,true,false,false]
        XCTAssertTrue(decision(allowed))
        for i in allowed.indices {
            var variant = allowed; variant[i].toggle()
            XCTAssertFalse(decision(variant), "gate \(i)")
        }
    }

    func testMissingKidStatusUnknownAgeOrNonEmbeddableFailsClosed() throws {
        let video=YouTubeVideo(id:id)!
        for (body,expected) in [
            (#"{"id":"dQw4w9WgXcQ","permitted":true,"madeForKids":false,"embeddable":true,"ageRestricted":false}"#,true),
            (#"{"id":"dQw4w9WgXcQ","permitted":true,"madeForKids":true,"embeddable":true,"ageRestricted":false}"#,false),
            (#"{"id":"dQw4w9WgXcQ","permitted":true,"embeddable":true,"ageRestricted":false}"#,false),
            (#"{"id":"dQw4w9WgXcQ","permitted":true,"madeForKids":false,"embeddable":true}"#,false),
            (#"{"id":"dQw4w9WgXcQ","permitted":true,"madeForKids":false,"embeddable":false,"ageRestricted":false}"#,false),
            (#"{"id":"dQw4w9WgXcQ","permitted":true,"madeForKids":false,"embeddable":true,"ageRestricted":true}"#,false),
            (#"{"id":"AbCdEfGhIJK","permitted":true,"madeForKids":false,"embeddable":true,"ageRestricted":false}"#,false),
            (#"{"id":"dQw4w9WgXcQ","permitted":false,"madeForKids":false,"embeddable":true,"ageRestricted":false}"#,false)
        ] as [(String,Bool)] {
            let result=try JSONDecoder().decode(YouTubeEmbedEligibility.self,from:Data(body.utf8))
            XCTAssertEqual(result.permits(video),expected)
        }
    }
    @MainActor func testStatusRequestsGoOnlyToOwnMockServerWithVideoID() async throws {
        YouTubeStatusProtocol.reset()
        let configuration=URLSessionConfiguration.ephemeral
        configuration.protocolClasses=[YouTubeStatusProtocol.self]
        let api=GiverAPI(base: URL(string:"https://status-preview.invalid")!,configuration:configuration)
        let enabled=try await api.youtubeEmbedsEnabled()
        XCTAssertFalse(enabled)
        let permitted=try await api.youtubeEligibility(YouTubeVideo(id:id)!)
        XCTAssertFalse(permitted)
        let stale=try await api.youtubeEligibility(YouTubeVideo(id:"AbCdEfGhIJK")!)
        XCTAssertFalse(stale)
        do {
            _ = try await api.nativeGiphyConfig()
            XCTFail("No GIPHY key may be requested")
        } catch let error as APIError { XCTAssertEqual(error.status,403) }
        do {
            try await api.publish("",giphyId:"LegacySynthetic123")
            XCTFail("Legacy GIPHY post must be rejected before network access")
        } catch let error as APIError { XCTAssertEqual(error.status,400) }
        XCTAssertEqual(YouTubeStatusProtocol.urls(),[])
    }
}

private final class YouTubeStatusProtocol: URLProtocol {
    static let lock=NSLock()
    private static var observed: [String]=[]
    static func reset() { lock.lock(); defer{lock.unlock()}; observed=[] }
    static func urls()->[String] { lock.lock(); defer{lock.unlock()}; return observed }
    override class func canInit(with request:URLRequest)->Bool {request.url?.host == "status-preview.invalid"}
    override class func canonicalRequest(for request:URLRequest)->URLRequest {request}
    override func startLoading() {
        guard let url=request.url, let client else {return}
        Self.lock.lock();Self.observed.append(url.absoluteString);Self.lock.unlock()
        let body: String; let status: Int
        if request.httpMethod != "GET" {status=400;body = #"{"error":"Unexpected method"}"#}
        else if url.path == "/api/youtube/config", url.query == nil {status=200;body = #"{"enabled":true}"#}
        else if url.path == "/api/youtube/eligibility", let query=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems,
                query.count==1,query.first?.name=="id" {
            status=200;body = #"{"id":"dQw4w9WgXcQ","permitted":true,"madeForKids":false,"embeddable":true,"ageRestricted":false}"#
        } else {status=404;body = #"{"error":"Synthetic only"}"#}
        let response=HTTPURLResponse(url:url,statusCode:status,httpVersion:"HTTP/1.1",headerFields:["Content-Type":"application/json"])!
        client.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client.urlProtocol(self,didLoad:Data(body.utf8));client.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}


extension YouTubeLinkTests {
    func testPrivacyFirstNativeHandoffCanonicalizationAndUnsafeProviderDenial() throws {
        let cases: [(String,String)] = [
            ("https://youtu.be/dQw4w9WgXcQ?si=tracker","https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
            ("https://www.facebook.com/reel/123456789/?fbclid=tracker","https://www.facebook.com/reel/123456789/"),
            ("https://www.instagram.com/reel/Synthetic123/?igsh=private","https://www.instagram.com/reel/Synthetic123/"),
            ("https://www.tiktok.com/@synthetic/video/1234567890123456789?_t=tracker","https://www.tiktok.com/@synthetic/video/1234567890123456789"),
            ("https://music.apple.com/ca/song/synthetic-fixture/12345","https://music.apple.com/ca/song/synthetic-fixture/12345")
        ]
        for (raw,expected) in cases {
            let url=try XCTUnwrap(URL(string:raw))
            XCTAssertEqual(NativeProviderHandoff.canonical(url)?.url.absoluteString,expected)
            XCTAssertEqual(NativeProviderHandoff.linkDestination(url)?.absoluteString,expected)
            XCTAssertEqual(NativeProviderHandoff.first(in:"Fixture " + raw)?.url.absoluteString,expected)
        }
        for raw in [
            "http://youtube.com/watch?v=dQw4w9WgXcQ",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ&access_token=secret",
            "https://www.youtube.com/embed/dQw4w9WgXcQ",
            "https://www.facebook.com/share/r/PrivateToken/",
            "https://vm.tiktok.com/PrivateToken/",
            "https://www.instagram.com/accounts/login/",
            "https://www.instagram.com:444/reel/Synthetic123/",
            "https://embed.music.apple.com/ca/song/synthetic-fixture/12345",
            "https://media1.giphy.com/media/LegacySynthetic123/100.gif"
        ] {
            XCTAssertNil(NativeProviderHandoff.canonical(try XCTUnwrap(URL(string:raw))),raw)
            XCTAssertNil(NativeProviderHandoff.linkDestination(try XCTUnwrap(URL(string:raw))),raw)
        }
        XCTAssertEqual(NativeProviderHandoff.linkDestination(URL(string:"https://joingiver.ca/charter")!)?.absoluteString,"https://joingiver.ca/charter")
    }
}
