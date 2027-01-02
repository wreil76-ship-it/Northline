import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import GiverCore

final class CommunityPickerContractTests:XCTestCase {
    @MainActor func testApprovedSearchBrowseReportAndIDOnlyPublish() async throws {
        let configuration=URLSessionConfiguration.ephemeral
        configuration.protocolClasses=[CommunityPickerProtocol.self]
        CommunityPickerProtocol.reset()
        let api=GiverAPI(base:URL(string:"https://community-picker.invalid")!,configuration:configuration)
        _=try await api.viewer()
        let gifs=try await api.searchCommunityAssets("red",kind:.gif,accountID:CommunityPickerProtocol.owner)
        XCTAssertEqual(gifs.map(\.id),[CommunityPickerProtocol.gif])
        XCTAssertEqual(gifs.first?.asset.status,"approved")
        let gif=try XCTUnwrap(gifs.first)
        XCTAssertEqual(gif.authorizedPath(base:URL(string:"https://community-picker.invalid")!)?.path,"/api/community-gifs/"+gif.id)
        let preview=try await api.communityBrowseData(gif)
        XCTAssertTrue(CommunityPostAttachment.validBytes(preview))
        let memes=try await api.searchCommunityAssets("",kind:.meme,accountID:CommunityPickerProtocol.owner)
        XCTAssertEqual(memes.map(\.id),[CommunityPickerProtocol.meme])
        let meme=try XCTUnwrap(memes.first)
        try await api.reportCommunityBrowseAsset(gif,category:"child_safety")
        do { _ = try await api.searchCommunityAssets("https://external.invalid/private",kind:.gif,accountID:CommunityPickerProtocol.owner); XCTFail("Invalid query must not leave app") } catch {}
        do { try await api.publish("Fixture",communityGifId:gif.id,communityMemeId:meme.id); XCTFail("Mixed community attachments must fail") } catch {}
        do { try await api.publish("Fixture",mediaId:gif.id,communityMemeId:meme.id); XCTFail("Mixed media must fail") } catch {}
        do { try await api.publish("Fixture",communityMemeId:"../bad"); XCTFail("Bad ID must fail") } catch {}
        do { _=try await api.searchCommunityAssets("red",kind:.gif,accountID:CommunityPickerProtocol.post); XCTFail("Wrong account search must fail") } catch {}
        do { try await api.publish("",communityGifId:gif.id,communityOwnerID:CommunityPickerProtocol.post); XCTFail("Wrong account selection must fail") } catch {}
        try await api.publish("",communityGifId:gif.id,communityOwnerID:gif.accountID)
        try await api.publish("",replyToId:CommunityPickerProtocol.post,communityMemeId:meme.id,communityOwnerID:meme.accountID)
        XCTAssertEqual(CommunityPickerProtocol.operations(),["search-gif","browse-gif","search-meme","report-gif","publish-gif","reply-meme"])
    }
    @MainActor func testUnavailableLibraryAndWithdrawnAssetFailClosed() async throws {
        let configuration=URLSessionConfiguration.ephemeral
        configuration.protocolClasses=[CommunityPickerProtocol.self]
        CommunityPickerProtocol.reset()
        let api=GiverAPI(base:URL(string:"https://community-picker.invalid")!,configuration:configuration)
        _=try await api.viewer()
        do { _=try await api.searchCommunityAssets("unavailable",kind:.gif,accountID:CommunityPickerProtocol.owner); XCTFail("Paused library must fail") }
        catch { XCTAssertEqual((error as? APIError)?.status,404) }
        let results=try await api.searchCommunityAssets("red",kind:.gif,accountID:CommunityPickerProtocol.owner)
        let gif=try XCTUnwrap(results.first)
        CommunityPickerProtocol.withdraw()
        do { _=try await api.communityBrowseData(gif); XCTFail("Withdrawal must not display bytes") } catch {}
        do { try await api.publish("",communityGifId:gif.id,communityOwnerID:gif.accountID); XCTFail("Withdrawal must be rejected by server") }
        catch { XCTAssertEqual((error as? APIError)?.status,404) }
        XCTAssertEqual(CommunityPickerProtocol.operations(),["unavailable","search-gif","withdrawn-browse","withdrawn-publish"])
    }
}
private final class CommunityPickerProtocol:URLProtocol {
    static let owner="00000000-0000-4000-8000-000000000005"
    static let gif="00000000-0000-4000-8000-000000000401"
    static let meme="00000000-0000-4000-8000-000000000402"
    static let post="00000000-0000-4000-8000-000000000001"
    private static let lock=NSLock()
    private static var recorded:[String]=[]
    private static var withdrawn=false
    static func reset() { lock.lock();defer{lock.unlock()}; recorded=[];withdrawn=false }
    static func operations()->[String] { lock.lock();defer{lock.unlock()};return recorded }
    static func withdraw() { lock.lock();defer{lock.unlock()};withdrawn=true }
    override class func canInit(with request:URLRequest)->Bool { true }
    override class func canonicalRequest(for request:URLRequest)->URLRequest { request }
    private func bodyBytes()->Data {
        if let bytes=request.httpBody { return bytes }
        guard let stream=request.httpBodyStream else { return Data() }
        stream.open();defer{stream.close()}
        var data=Data(),buf=[UInt8](repeating:0,count:4096)
        while stream.hasBytesAvailable { let n=stream.read(&buf,maxLength:buf.count); if n<=0 {break}; data.append(contentsOf:buf.prefix(n)) }
        return data
    }
    override func startLoading() {
        guard let url=request.url,let client else { return }
        Self.lock.lock();defer{Self.lock.unlock()}
        XCTAssertEqual(url.host,"community-picker.invalid")
        let query=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems ?? []
        let input=(try? JSONSerialization.jsonObject(with:bodyBytes()) as? [String:Any]) ?? [:]
        var status=200, body:[String:Any]=["ok":true], bytes:Data?=nil
        switch (url.path,request.httpMethod) {
        case ("/api/me","GET"):
            body=["user":["id":Self.owner,"handle":"fixture","displayName":"Fixture"],"csrf":"fixture-only"]
        case ("/api/community-gifs","POST"):
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-only")
            XCTAssertEqual(request.value(forHTTPHeaderField:"Content-Type"),"application/json")
            XCTAssertEqual(Set(input.keys),Set(["q","kind"]))
            let kind=input["kind"] as? String ?? ""
            if input["q"] as? String == "unavailable" { status=404;body=["error":"Community GIFs are not enabled."];Self.recorded.append("unavailable");break }
            XCTAssertTrue(["gif","meme"].contains(kind))
            Self.recorded.append("search-"+kind)
            let id=kind == "gif" ? Self.gif : Self.meme
            var valid:[String:Any]=["id":id,"title":"Approved fixture","width":32,"height":24,"uploadedBy":NSNull()]
            if kind == "meme" { valid["kind"]="meme" }
            var pending=valid;pending["id"]=Self.post;pending["status"]="pending"
            var forged=valid;forged["id"]="../bad"
            var oversized=valid;oversized["width"]=999
            var wrongKind=valid;wrongKind["kind"]=kind == "gif" ? "meme" : "gif"
            body=["items":[valid,valid,pending,forged,oversized,wrongKind]]
        case ("/api/community-gifs/"+Self.gif,"GET"):
            XCTAssertEqual(Set(query.map(\.name)),Set(["browse","kind"]))
            XCTAssertTrue(query.contains(.init(name:"browse",value:"1")))
            XCTAssertTrue(query.contains(.init(name:"kind",value:"gif")))
            XCTAssertEqual(request.value(forHTTPHeaderField:"Accept"),"image/webp")
            if Self.withdrawn { status=404;body=["error":"GIF unavailable."];Self.recorded.append("withdrawn-browse") }
            else { bytes=Data("RIFFxxxxWEBP".utf8);Self.recorded.append("browse-gif") }
        case ("/api/reports","POST"):
            XCTAssertEqual(input["targetType"] as? String,"community_gif")
            XCTAssertEqual(input["gifId"] as? String,Self.gif)
            XCTAssertEqual(input["kind"] as? String,"gif")
            XCTAssertEqual(input["category"] as? String,"child_safety")
            XCTAssertNil(input["postId"]);XCTAssertNil(input["details"])
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-only")
            status=201;Self.recorded.append("report-gif")
        case ("/api/posts","POST"):
            XCTAssertNil(input["mediaId"]);XCTAssertNil(input["photoIds"]);XCTAssertNil(input["giphyId"])
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-only")
            if Self.withdrawn { status=404;body=["error":"GIF unavailable."];Self.recorded.append("withdrawn-publish");break }
            if input["communityGifId"] as? String == Self.gif { XCTAssertNil(input["communityMemeId"]);XCTAssertNil(input["replyToId"]);Self.recorded.append("publish-gif") }
            else if input["communityMemeId"] as? String == Self.meme { XCTAssertNil(input["communityGifId"]);XCTAssertEqual(input["replyToId"] as? String,Self.post);Self.recorded.append("reply-meme") }
            else { XCTFail("Unknown attachment publish");status=400;body=["error":"Invalid fixture"] }
        default:
            XCTFail("Unexpected network request: \(url.path)");status=400;body=["error":"Forbidden fixture request"]
        }
        let response=HTTPURLResponse(url:url,statusCode:status,httpVersion:nil,headerFields:["Content-Type":bytes == nil ? "application/json":"image/webp","Cache-Control":"private, no-store"])!
        client.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client.urlProtocol(self,didLoad:bytes ?? (try! JSONSerialization.data(withJSONObject:body)))
        client.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
