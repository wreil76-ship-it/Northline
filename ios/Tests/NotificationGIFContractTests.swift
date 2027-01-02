import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import GiverCore

final class NotificationGIFContractTests: XCTestCase {
    private let gif=Data(base64Encoded:"R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAALAAAAAABAAEAAAICRAEAIfkEAAoAAAAsAAAAAAEAAQAAAgJMAQA7")!
    private let token=String(repeating:"a",count:64)
    private func alert(_ json:[String:Any]) throws -> AlertEntry {
        var raw:[String:Any]=["id":"event","kind":"reply","createdAt":"now","unread":true]
        raw.merge(json,uniquingKeysWith:{_,new in new})
        return try JSONDecoder().decode(AlertEntry.self,from:JSONSerialization.data(withJSONObject:raw))
    }
    func testReceiptRequiresUnreadAndServerTokenAndLegacyRemainsReadable() throws {
        XCTAssertEqual(try alert(["readToken":token]).validReadToken,token)
        XCTAssertNil(try alert(["readToken":token,"unread":false]).validReadToken)
        for invalid in ["",String(repeating:"a",count:63),String(repeating:"A",count:64),"forged"] {
            XCTAssertNil(try alert(["readToken":invalid]).validReadToken)
        }
        let legacy=try alert(["postId":"00000000-0000-4000-8000-000000000007"])
        XCTAssertNil(legacy.validReadToken)
        XCTAssertEqual(legacy.conversationID,"00000000-0000-4000-8000-000000000007")
    }
    func testModerationDestinationsAreFixedEvenWithUnexpectedActorPostAndURL() throws {
        let unexpected:[String:Any]=["readToken":token,"kind":"approval","moderationType":"meme",
            "postId":"00000000-0000-4000-8000-000000000007","handle":"actor",
            "actorProfile":["id":"00000000-0000-4000-8000-000000000005","handle":"actor","displayName":"Actor","followStatus":NSNull()],
            "url":"https://fixture.invalid/path"]
        let approval=try alert(unexpected)
        XCTAssertEqual(approval.moderationPath,"/community-gifs?kind=meme&mine=1")
        XCTAssertEqual(approval.action,"Your meme was approved")
        XCTAssertNil(approval.authorizedActor); XCTAssertNil(approval.followActor); XCTAssertNil(approval.conversationID)
        XCTAssertEqual(try alert(["kind":"approval","moderationType":"context_note"]).moderationPath,"/safety")
        XCTAssertEqual(try alert(["kind":"review_needed","moderationType":"context_note"]).moderationPath,"/context-review")
        XCTAssertEqual(try alert(["kind":"review_needed","moderationType":"gif"]).moderationPath,"/moderation/community-gifs?kind=gif")
        XCTAssertNil(try alert(["kind":"review_needed","moderationType":"../unsafe"]).moderationPath)
    }
    func testOriginalHeaderCapAndExplicitConsentDefaults() {
        XCTAssertTrue(NativeComposerGIFDraft.acceptsOriginal(gif))
        XCTAssertTrue(NativeComposerGIFDraft.hasGIFHeader(Data("GIF87a".utf8)))
        XCTAssertFalse(NativeComposerGIFDraft.acceptsOriginal(Data()))
        XCTAssertFalse(NativeComposerGIFDraft.acceptsOriginal(Data("GIF89".utf8)))
        XCTAssertFalse(NativeComposerGIFDraft.acceptsOriginal(Data("RIFFxxxxWEBP".utf8)))
        let cap=NativeComposerGIFDraft.maxBytes
        let bounded=gif+Data(repeating:0,count:cap-gif.count)
        XCTAssertTrue(NativeComposerGIFDraft.acceptsOriginal(bounded)) // header/bytes only
        XCTAssertFalse(NativeComposerGIFDraft.acceptsOriginal(bounded+Data([0])))
        let draft=NativeComposerGIFDraft(data:gif)
        XCTAssertFalse(draft.rights); XCTAssertNil(draft.uploadedID)
    }
    @MainActor func testPrivateGIFAndReadReceiptWriteContracts() async throws {
        let config=URLSessionConfiguration.ephemeral
        config.protocolClasses=[NotificationGIFProtocol.self]
        let api=GiverAPI(base:URL(string:"https://notification-gif.invalid")!,configuration:config)
        NotificationGIFProtocol.reset()
        _=try await api.viewer()
        let inbox=try await api.alerts()
        XCTAssertEqual(inbox.items.first?.validReadToken,token)
        let count=try await api.alertCount()
        XCTAssertEqual(count,1)
        do { try await api.markAlert(token,ownerID:"other"); XCTFail("Wrong account must not mutate") } catch {}
        do { try await api.markAlert("bad",ownerID:NotificationGIFProtocol.owner); XCTFail("Invalid token must not mutate") } catch {}
        try await api.markAlert(token,ownerID:NotificationGIFProtocol.owner)
        try await api.markAlerts("2026-12-22T07:00:00.000000Z",ownerID:NotificationGIFProtocol.owner)
        do { _=try await api.uploadPrivateGIF(gif,rights:false); XCTFail("Consent required") } catch {}
        let id=try await api.uploadPrivateGIF(gif,rights:true)
        XCTAssertEqual(id,NotificationGIFProtocol.asset)
        do { try await api.publish("Fixture",mediaId:"00000000-0000-4000-8000-000000000002",communityGifId:id); XCTFail("Mixed attachment must fail") } catch {}
        try await api.publish("Fixture",communityGifId:id)
        XCTAssertEqual(NotificationGIFProtocol.operations(),["read-one","read-all","private-gif","publish-gif"])
    }
}

private final class NotificationGIFProtocol:URLProtocol {
    static let owner="00000000-0000-4000-8000-000000000005"
    static let asset="00000000-0000-4000-8000-000000000401"
    private static let mutex=NSLock()
    private static var recorded:[String]=[]
    static func reset() { mutex.lock(); defer {mutex.unlock()}; recorded=[] }
    static func operations()->[String] { mutex.lock(); defer {mutex.unlock()}; return recorded }
    private static func append(_ value:String) { mutex.lock(); defer {mutex.unlock()}; recorded.append(value) }
    override class func canInit(with request:URLRequest)->Bool { request.url?.host=="notification-gif.invalid" }
    override class func canonicalRequest(for request:URLRequest)->URLRequest { request }
    private func bodyBytes()->Data {
        if let bytes=request.httpBody { return bytes }
        guard let stream=request.httpBodyStream else { return Data() }
        stream.open(); defer {stream.close()}
        var data=Data(),buf=[UInt8](repeating:0,count:4096)
        while stream.hasBytesAvailable {
            let n=stream.read(&buf,maxLength:buf.count)
            if n<=0 { break }
            data.append(contentsOf:buf.prefix(n))
        }
        return data
    }
    override func startLoading() {
        guard let url=request.url else { return }
        let token=String(repeating:"a",count:64), query=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems ?? []
        var status=200,result:[String:Any]=["ok":true]
        if url.path=="/api/me" {
            result=["user":["id":Self.owner,"handle":"fixture","displayName":"Fixture"],"csrf":"fixture-only"]
        } else if url.path=="/api/notifications",request.httpMethod=="GET" {
            XCTAssertTrue(query.contains(.init(name:"followers",value:"1")))
            XCTAssertTrue(query.contains(.init(name:"radar",value:"1")))
            XCTAssertTrue(query.contains(.init(name:"moderation",value:"1")))
            result=query.contains(.init(name:"unread",value:"1")) ? ["unread":1] :
                ["items":[["id":"fixture-event","kind":"reply","createdAt":"now","unread":true,"readToken":token]],
                 "through":"2026-12-22T07:00:00.000000Z"]
        } else if url.path=="/api/notifications",request.httpMethod=="POST" {
            let body=(try? JSONSerialization.jsonObject(with:bodyBytes()) as? [String:String]) ?? [:]
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-only")
            XCTAssertEqual(query.count,3)
            XCTAssertTrue(query.contains(.init(name:"followers",value:"1")))
            XCTAssertTrue(query.contains(.init(name:"radar",value:"1")))
            XCTAssertTrue(query.contains(.init(name:"moderation",value:"1")))
            if body==["readToken":token] { Self.append("read-one"); result=["ok":true,"unread":0] }
            else if body==["through":"2026-12-22T07:00:00.000000Z"] { Self.append("read-all") }
            else { XCTFail("Unexpected receipt"); status=400 }
        } else if url.path=="/api/community-gifs",request.httpMethod=="POST" {
            let multipart=bodyBytes(), original=Data(base64Encoded:"R0lGODlhAQABAIAAAAAAAP///yH5BAAKAAAALAAAAAABAAEAAAICRAEAIfkEAAoAAAAsAAAAAAEAAQAAAgJMAQA7")!
            XCTAssertNotNil(multipart.range(of:original))
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-only")
            XCTAssertTrue(request.value(forHTTPHeaderField:"Content-Type")?.hasPrefix("multipart/form-data; boundary=")==true)
            for part in ["name=\"kind\"\r\n\r\ngif\r\n","name=\"rights\"\r\n\r\ntrue\r\n","name=\"contribute\"\r\n\r\nfalse\r\n","name=\"credit\"\r\n\r\nfalse\r\n"] {
                XCTAssertNotNil(multipart.range(of:Data(part.utf8)))
            }
            Self.append("private-gif"); status=201; result=["id":Self.asset,"reviewStatus":"pending"]
        } else if url.path=="/api/posts",request.httpMethod=="POST" {
            let body=(try? JSONSerialization.jsonObject(with:bodyBytes()) as? [String:Any]) ?? [:]
            XCTAssertEqual(body["communityGifId"] as? String,Self.asset)
            XCTAssertNil(body["mediaId"]); XCTAssertNil(body["photoIds"]); XCTAssertNil(body["giphyId"])
            Self.append("publish-gif"); status=201
        } else { XCTFail("Unexpected fixture request");status=404 }
        let response=HTTPURLResponse(url:url,statusCode:status,httpVersion:nil,headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:try! JSONSerialization.data(withJSONObject:result))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
