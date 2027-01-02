import Foundation
import XCTest
@testable import GiverCore

final class CommunityAssetContractTests:XCTestCase {
    private let postID="00000000-0000-4000-8000-000000000001"
    private let assetID="00000000-0000-4000-8000-000000000401"
    private func asset(status:String="approved",kind:String?=nil,id:String?=nil,width:Int=32) -> [String:Any] {
        var result:[String:Any]=["id":id ?? assetID,"title":"Synthetic asset","status":status,"width":width,"height":24]
        if let kind { result["kind"]=kind }
        return result
    }
    private func rawPost() -> [String:Any] {
        ["id":postID,"body":"Synthetic post","author":["id":"owner","handle":"owner","displayName":"Owner"],
         "hidden":false,"removed":false,"likeCount":0,"replyCount":0]
    }
    private func decode(_ json:[String:Any]) throws -> Post {
        try JSONDecoder().decode(Post.self,from:JSONSerialization.data(withJSONObject:json))
    }
    func testCommunityGifAndMemeUseDistinctPostScopedRoutes() throws {
        var json=rawPost()
        json["communityGif"]=asset()
        let post=try decode(json)
        let gif=try XCTUnwrap(post.permittedCommunityAttachment(viewerID:"another"))
        XCTAssertEqual(gif.kind,.gif)
        XCTAssertTrue(gif.approved)
        let url=try XCTUnwrap(gif.authorizedPath(base:URL(string:"https://fixture.invalid")!))
        XCTAssertEqual(url.host,"fixture.invalid")
        XCTAssertEqual(url.path,"/api/community-gifs/" + assetID)
        let query=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems
        XCTAssertEqual(query,[.init(name:"post",value:postID),.init(name:"kind",value:"gif")])
        json["communityGif"]=NSNull(); json["communityMeme"]=asset(kind:"meme",width:640)
        let meme=try XCTUnwrap(try decode(json).permittedCommunityAttachment(viewerID:"another"))
        XCTAssertEqual(meme.kind,.meme)
        XCTAssertEqual(meme.authorizedPath(base:URL(string:"https://fixture.invalid")!)?.query,"post="+postID+"&kind=meme")
        XCTAssertNotEqual(post.mediaAccessFingerprint,try decode(json).mediaAccessFingerprint)
    }
    func testLegacyFieldsAndRedactedAttachmentsRemainSafe() throws {
        var json=rawPost()
        json["giphyId"]="legacyGif"
        XCTAssertEqual(try decode(json).giphyId,"legacyGif")
        XCTAssertNil(try decode(json).permittedCommunityAttachment(viewerID:"owner"))
        json["communityGif"]=asset()
        let approved=try decode(json)
        for flag in ["hidden","removed"] {
            var denied=json; denied[flag]=true
            XCTAssertNil(try decode(denied).permittedCommunityAttachment(viewerID:"owner"))
            XCTAssertNotEqual(approved.mediaAccessFingerprint,try decode(denied).mediaAccessFingerprint)
            denied.removeValue(forKey:flag)
            XCTAssertNil(try decode(denied).permittedCommunityAttachment(viewerID:"owner"))
        }
        json["communityGif"]=asset(status:"pending")
        XCTAssertNil(try decode(json).permittedCommunityAttachment(viewerID:"another"))
        XCTAssertEqual(try decode(json).permittedCommunityAttachment(viewerID:"owner")?.approved,false)
        json["communityGif"]=asset(status:"future")
        XCTAssertNil(try decode(json).permittedCommunityAttachment(viewerID:"owner"))
        json["communityGif"]=asset(id:"../unsafe")
        XCTAssertNil(try decode(json).permittedCommunityAttachment(viewerID:"owner"))
        json["communityGif"]=asset(width:321)
        XCTAssertNil(try decode(json).permittedCommunityAttachment(viewerID:"owner"))
        json["communityGif"]=asset(); json["communityMeme"]=asset(kind:"meme")
        XCTAssertNil(try decode(json).permittedCommunityAttachment(viewerID:"owner"))
        json["communityGif"]=NSNull(); json["communityMeme"]=NSNull()
        XCTAssertNotEqual(approved.mediaAccessFingerprint,try decode(json).mediaAccessFingerprint)
    }
    func testQuotedAssetCarriesOriginalPostScopeAndRedaction() throws {
        let originalID="00000000-0000-4000-8000-000000000002"
        var json=rawPost()
        var quote:[String:Any]=["id":originalID,"body":"Original","authorHandle":"owner","authorName":"Owner",
                                "hidden":false,"removed":false,"unavailable":false,"communityGif":asset()]
        json["quote"]=quote
        let visible=try decode(json)
        let attachment=try XCTUnwrap(visible.quote?.permittedCommunityAttachment(viewerHandle:"another"))
        XCTAssertEqual(attachment.postID,originalID)
        for flag in ["hidden","removed","unavailable"] {
            var denied=quote; denied[flag]=true
            json["quote"]=denied
            let redacted=try decode(json)
            XCTAssertNil(redacted.quote?.permittedCommunityAttachment(viewerHandle:"owner"))
            XCTAssertNotEqual(visible.mediaAccessFingerprint,redacted.mediaAccessFingerprint)
        }
        quote["communityGif"]=asset(status:"pending"); json["quote"]=quote
        XCTAssertNil(try decode(json).quote?.permittedCommunityAttachment(viewerHandle:"another"))
        XCTAssertNotNil(try decode(json).quote?.permittedCommunityAttachment(viewerHandle:"owner"))
    }
    func testNormalizedWebPAdmissionBounds() throws {
        let bytes=Data(base64Encoded:"UklGRhwAAABXRUJQVlA4TA8AAAAvH8AFAAfQ/4j+ByKi/wEA")!
        XCTAssertTrue(CommunityPostAttachment.validBytes(bytes))
        XCTAssertFalse(CommunityPostAttachment.validBytes(Data("GIF89a".utf8)))
        XCTAssertFalse(CommunityPostAttachment.validBytes(Data("RIFFxxxxNOPE".utf8)))
        XCTAssertFalse(CommunityPostAttachment.validBytes(bytes+Data(repeating:0,count:256*1024)))
    }
    @MainActor func testOnlyAuthenticatedPostScopedWebPRequest() async throws {
        var json=rawPost()
        json["communityGif"]=asset()
        let attachment=try XCTUnwrap(try decode(json).permittedCommunityAttachment(viewerID:"another"))
        let config=URLSessionConfiguration.ephemeral
        config.protocolClasses=[CommunityAssetProtocol.self]
        let api=GiverAPI(base:URL(string:"https://community-assets.invalid")!,configuration:config)
        let bytes=try await api.communityAssetData(attachment)
        XCTAssertTrue(CommunityPostAttachment.validBytes(bytes))
        do {
            _ = try await api.imageData(path:"/api/community-gifs/"+assetID)
            XCTFail("Community asset URL must not pass the ordinary image loader")
        } catch {}
        let invalid=CommunityPostAttachment(asset:attachment.asset,kind:.gif,postID:"../bad")
        do { _ = try await api.communityAssetData(invalid); XCTFail("Invalid post scope") } catch {}
        let unavailable=CommunityPostAttachment(asset:attachment.asset,kind:.gif,postID:"00000000-0000-4000-8000-000000000002")
        do { _ = try await api.communityAssetData(unavailable); XCTFail("Server authorization refusal must not load") } catch {}
    }
}
private final class CommunityAssetProtocol:URLProtocol {
    override class func canInit(with request:URLRequest)->Bool { request.url?.host == "community-assets.invalid" }
    override class func canonicalRequest(for request:URLRequest)->URLRequest { request }
    override func startLoading() {
        guard let url=request.url else { return }
        XCTAssertEqual(request.httpMethod,"GET")
        XCTAssertEqual(request.value(forHTTPHeaderField:"Accept"),"image/webp")
        XCTAssertEqual(url.path,"/api/community-gifs/00000000-0000-4000-8000-000000000401")
        let query=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems ?? []
        XCTAssertEqual(query.count,2)
        XCTAssertTrue(query.contains(.init(name:"kind",value:"gif")))
        let ok=query.contains(.init(name:"post",value:"00000000-0000-4000-8000-000000000001"))
        let response=HTTPURLResponse(url:url,statusCode:ok ? 200 : 404,httpVersion:nil,
            headerFields:["Content-Type":"image/webp","Cache-Control":"private, no-store"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:Data(base64Encoded:"UklGRhwAAABXRUJQVlA4TA8AAAAvH8AFAAfQ/4j+ByKi/wEA")!)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
