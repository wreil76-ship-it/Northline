import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import GiverCore

private final class JukeboxFixtureProtocol: URLProtocol {
    override class func canInit(with request:URLRequest)->Bool { request.url?.host=="jukebox.example.invalid" }
    override class func canonicalRequest(for request:URLRequest)->URLRequest { request }
    override func startLoading() {
        guard let url=request.url else{return}
        let post = #"{"id":"p","body":"Fixture by Artist","author":{"id":"u","handle":"member","displayName":"Member"},"likeCount":0,"replyCount":0,"cabinId":"music"}"#
        let cabin = #"{"id":"music","name":"Music","description":"Music","icon":"🎵","joined":true}"#
        let track = #"{"title":"Fixture","artist":"Artist","link":"https://www.youtube.com/watch?v=abcdefghijk","provider":"YouTube","startsAt":"2026-12-23T23:00:00Z","endsAt":"2026-12-23T23:05:00Z","post":"# + post + "}"
        let method=request.httpMethod ?? "GET"
        var status=200;var payload:String
        if url.path=="/api/me" {
            payload = #"{"csrf":"fixture-only","user":{"id":"u","handle":"member","displayName":"Member"}}"#
        } else if url.path=="/api/jukebox" && method=="GET" {
            payload = #"{"cabin":"# + cabin + #","serverTime":"2026-12-23T23:01:00Z","tracks":["# + track + "]}"
        } else if url.path=="/api/jukebox" && method=="POST" && request.value(forHTTPHeaderField:"X-CSRF-Token")=="fixture-only" {
            var body=request.httpBody
            if body==nil, let stream=request.httpBodyStream {
                stream.open();defer{stream.close()}
                var data=Data(),bytes=[UInt8](repeating:0,count:1024)
                while stream.hasBytesAvailable {let n=stream.read(&bytes,maxLength:bytes.count);if n<=0{break};data.append(contentsOf:bytes.prefix(n))}
                body=data
            }
            let fields=body.flatMap{try? JSONSerialization.jsonObject(with:$0) as? [String:Any]} ?? [:]
            if fields["title"] as? String=="Fixture", fields["artist"] as? String=="Artist",fields["link"] as? String=="https://www.youtube.com/watch?v=abcdefghijk" {
                status=201;payload = #"{"post":"# + post + "}"
            } else {status=409;payload = #"{"error":"Wait for your turn"}"#}
        } else {status=404;payload = #"{"error":"Unexpected endpoint"}"#}
        let response=HTTPURLResponse(url:url,statusCode:status,httpVersion:nil,headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:Data(payload.utf8));client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
final class JukeboxContractTests:XCTestCase {
    @MainActor func testJukeboxUsesDedicatedQueueAndExplicitExternalLinks() async throws {
        let config=URLSessionConfiguration.ephemeral
        config.protocolClasses=[JukeboxFixtureProtocol.self]
        let api=GiverAPI(base:URL(string:"https://jukebox.example.invalid")!,configuration:config)
        let data=try await api.jukebox()
        XCTAssertEqual(data.cabin.id,"music")
        XCTAssertEqual(data.tracks.first?.externalURL?.host,"www.youtube.com")
        XCTAssertNil(JukeboxTrack.authorizedLink("https://www.youtube.com.evil.invalid/watch?v=abcdefghijk"))
        XCTAssertNil(JukeboxTrack.authorizedLink("https://user@www.youtube.com/watch?v=abcdefghijk"))
        XCTAssertNil(JukeboxTrack.authorizedLink("http://www.youtube.com/watch?v=abcdefghijk"))
        XCTAssertEqual(JukeboxTrack.authorizedLink("https://artist.bandcamp.com/track/song")?.host,"artist.bandcamp.com")
        try await api.queueSong(title:"Fixture",artist:"Artist",link:"https://www.youtube.com/watch?v=abcdefghijk",comment:"A favourite")
        do {
            try await api.queueSong(title:"Second",artist:"Artist",link:"https://www.youtube.com/watch?v=abcdefghijk",comment:"")
            XCTFail("Queue rejection must not fall back to a regular post")
        } catch let error as APIError { XCTAssertEqual(error.status,409) }
    }
}
