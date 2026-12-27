import XCTest
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import GiverCore

final class JukeboxAppleParityTests:XCTestCase {
    private let trackID="00000000-0000-4000-8000-000000000201"
    func testOfficialSingleTrackParserAndIsolation() throws {
        let song=try XCTUnwrap(AppleMusicEmbed("https://music.apple.com/ca/song/synthetic-fixture/12345"))
        XCTAssertEqual(song.frame.absoluteString,"https://embed.music.apple.com/ca/song/synthetic-fixture/12345")
        let album=try XCTUnwrap(AppleMusicEmbed("https://music.apple.com/ca/album/%C3%89chantillon/12345?i=67890"))
        XCTAssertEqual(album.frame.absoluteString,"https://embed.music.apple.com/ca/album/%C3%89chantillon/12345?i=67890")
        XCTAssertTrue(song.playerHTML.contains("sandbox=\"allow-scripts allow-same-origin allow-forms\""))
        XCTAssertTrue(song.playerHTML.contains("allow=\"encrypted-media; autoplay 'none'\""))
        XCTAssertTrue(song.playerHTML.contains("referrerpolicy=\"no-referrer\""))
        XCTAssertFalse(song.playerHTML.contains("allow-popups"))
        XCTAssertFalse(song.playerHTML.contains("allow-top-navigation"))
        XCTAssertTrue(song.allowsChildNavigation(song.frame))
        XCTAssertFalse(song.allowsChildNavigation(album.frame))
        XCTAssertFalse(song.allowsChildNavigation(AppleMusicEmbed.shellURL))
        for raw in [
            "http://music.apple.com/ca/song/fixture/12345",
            "https://music.apple.com.evil.invalid/ca/song/fixture/12345",
            "https://evil@music.apple.com/ca/song/fixture/12345",
            "https://music.apple.com:443/ca/song/fixture/12345",
            "https://music.apple.com/ca/song/fixture/12345#x",
            "https://music.apple.com/ca/song/fixture/12345?tracking=unsafe",
            "https://music.apple.com/ca/album/fixture/12345",
            "https://music.apple.com/ca/album/fixture/12345?i=12345&i=67890",
            "https://music.apple.com/ca/album/fixture/12345?i=12345&at=unsafe",
            "https://music.apple.com/ca/playlist/fixture/12345",
            "https://music.apple.com/ca/song/a%2Fb/12345",
            "https://music.apple.com/ca/song/a%5Cb/12345",
            "https://music.apple.com/ca/song/a%25b/12345",
            "https://music.apple.com/ca/song/a%00b/12345"
        ] {XCTAssertNil(AppleMusicEmbed(raw),raw)}
    }
    func testDiscussionOnlyDirectVisibleMusicTrack() throws {
        func post(_ id:String,cabin:String,reply:String?=nil,removed:Bool=false,hidden:Bool=false)throws->Post {
            var value:[String:Any]=["id":id,"body":"fixture","author":["id":"fixture-owner","handle":"owner","displayName":"Owner"],"likeCount":0,"replyCount":0,"cabinId":cabin,"removed":removed,"hidden":hidden]
            if let reply {value["replyToId"]=reply}
            return try JSONDecoder().decode(Post.self,from:JSONSerialization.data(withJSONObject:value))
        }
        XCTAssertTrue(JukeboxDiscussionPolicy.matchesTrack(try post(trackID,cabin:"music"),id:trackID))
        XCTAssertFalse(JukeboxDiscussionPolicy.matchesTrack(try post(trackID,cabin:"books"),id:trackID))
        XCTAssertFalse(JukeboxDiscussionPolicy.matchesTrack(try post(trackID,cabin:"music",hidden:true),id:trackID))
        XCTAssertFalse(JukeboxDiscussionPolicy.matchesTrack(try post(trackID,cabin:"music",removed:true),id:trackID))
        let direct=try post("00000000-0000-4000-8000-000000000202",cabin:"music",reply:trackID)
        let wrongCabin=try post("00000000-0000-4000-8000-000000000203",cabin:"books",reply:trackID)
        let nested=try post("00000000-0000-4000-8000-000000000204",cabin:"music",reply:direct.id)
        let removed=try post("00000000-0000-4000-8000-000000000205",cabin:"music",reply:trackID,removed:true)
        XCTAssertEqual(JukeboxDiscussionPolicy.directReplies([direct,wrongCabin,nested,removed],id:trackID).map(\.id),[direct.id])
    }
    @MainActor func testPresenceAndTrackReplyUseExistingAuthenticatedContract() async throws {
        JukeboxParityProtocol.reset()
        let config=URLSessionConfiguration.ephemeral
        config.protocolClasses=[JukeboxParityProtocol.self]
        let api=GiverAPI(base:URL(string:"https://music-fixture.invalid")!,configuration:config)
        let tab="00000000-0000-4000-8000-000000000099"
        let first=try await api.jukeboxPresence(memberID:"fixture-owner",input:.init(tabId:tab,sequence:1,action:.heartbeat))
        XCTAssertEqual(first,3)
        let left=try await api.jukeboxPresence(memberID:"fixture-owner",input:.init(tabId:tab,sequence:2,action:.leave))
        XCTAssertEqual(left,2)
        do {_ = try await api.jukeboxPresence(memberID:"other",input:.init(tabId:tab,sequence:3,action:.heartbeat));XCTFail("Wrong account")}
        catch{XCTAssertEqual((error as? APIError)?.status,403)}
        do {_ = try await api.jukeboxPresence(memberID:"fixture-owner",input:.init(tabId:tab,sequence:0,action:.heartbeat));XCTFail("Invalid sequence")}
        catch{XCTAssertEqual((error as? APIError)?.status,400)}
        try await api.publish("Synthetic reply",replyToId:trackID)
        XCTAssertEqual(JukeboxParityProtocol.writes(),["/api/jukebox/presence","/api/jukebox/presence","/api/posts"])
    }
}
private final class JukeboxParityProtocol:URLProtocol {
    private static let lock=NSLock()
    private static var observed:[String]=[]
    static func reset(){lock.lock();defer{lock.unlock()};observed=[]}
    static func writes()->[String]{lock.lock();defer{lock.unlock()};return observed}
    override class func canInit(with request:URLRequest)->Bool {request.url?.host == "music-fixture.invalid"}
    override class func canonicalRequest(for request:URLRequest)->URLRequest {request}
    private func input()->[String:Any]{
        var data=request.httpBody ?? Data()
        if data.isEmpty,let stream=request.httpBodyStream {
            stream.open();defer{stream.close()};var buffer=[UInt8](repeating:0,count:4096)
            while stream.hasBytesAvailable {let n=stream.read(&buffer,maxLength:buffer.count);if n<=0{break};data.append(contentsOf:buffer.prefix(n))}
        }
        return (try? JSONSerialization.jsonObject(with:data) as? [String:Any]) ?? [:]
    }
    override func startLoading(){
        let path=request.url!.path
        let payload:[String:Any]
        if request.httpMethod == "POST" {
            Self.lock.lock();Self.observed.append(path);Self.lock.unlock()
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-csrf")
            XCTAssertEqual(request.value(forHTTPHeaderField:"Origin"),"https://music-fixture.invalid")
        }
        switch path {
        case "/api/me":
            payload=["user":["id":"fixture-owner","handle":"owner","displayName":"Owner"],"csrf":"fixture-csrf"]
        case "/api/jukebox/presence":
            let body=input()
            XCTAssertEqual(Set(body.keys),Set(["tabId","sequence","action"]))
            XCTAssertEqual(body["tabId"] as? String,"00000000-0000-4000-8000-000000000099")
            if body["action"] as? String == "heartbeat"{XCTAssertEqual(body["sequence"] as? Int,1);payload=["activeCount":3]}
            else{XCTAssertEqual(body["action"] as? String,"leave");XCTAssertEqual(body["sequence"] as? Int,2);payload=["activeCount":2]}
        case "/api/posts":
            let body=input()
            XCTAssertEqual(body["replyToId"] as? String,"00000000-0000-4000-8000-000000000201")
            XCTAssertEqual(body["body"] as? String,"Synthetic reply")
            XCTAssertNil(body["cabinId"]);XCTAssertNil(body["quoteOfId"])
            payload=["ok":true]
        default:XCTFail("Unexpected request to external provider");payload=["error":"Unexpected"]
        }
        let response=HTTPURLResponse(url:request.url!,statusCode:200,httpVersion:"HTTP/1.1",headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:try! JSONSerialization.data(withJSONObject:payload))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading(){}
}
