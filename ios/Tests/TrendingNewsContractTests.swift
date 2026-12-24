import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import GiverCore

private final class NewsFixtureProtocol: URLProtocol {
    override class func canInit(with request:URLRequest)->Bool { request.url?.host=="news.example.invalid" }
    override class func canonicalRequest(for request:URLRequest)->URLRequest { request }
    override func startLoading() {
        guard let url=request.url else{return}
        var status=200, payload:String
        let query=URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems
        if url.path=="/api/news", request.httpMethod=="GET" {
            if query == [.init(name:"region",value:"canada")] {
                payload = #"{"stories":[{"articles":[{"title":"Fixture Canadian headline","source":"CBC News","url":"https://www.cbc.ca/news/fixture-story","publishedAt":"2026-12-23T23:00:00.000Z"}],"outletCount":1}],"updatedAt":"2026-12-23T23:00:00.000Z","stale":false,"unavailable":false}"#
            } else if query == [.init(name:"region",value:"world")] {
                payload = #"{"stories":[],"updatedAt":null,"stale":false,"unavailable":true}"#
            } else { status=400;payload = #"{"error":"Invalid region"}"# }
        } else if url.path=="/api/feed" {
            payload = #"{"posts":[{"id":"normal","body":"Normal","author":{"id":"u","handle":"u","displayName":"User"},"likeCount":0,"replyCount":0},{"id":"cabin","body":"Cabin","author":{"id":"u","handle":"u","displayName":"User"},"likeCount":0,"replyCount":0,"cabinId":"cooking","cabinName":"Cooking"}]}"#
        } else {status=404;payload = #"{"error":"Unexpected request"}"#}
        let response=HTTPURLResponse(url:url,statusCode:status,httpVersion:nil,headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:Data(payload.utf8));client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class TrendingNewsContractTests:XCTestCase {
    @MainActor func testNewsUsesOnlyDedicatedEndpointAndCabinsStayOutOfHome() async throws {
        let cfg=URLSessionConfiguration.ephemeral;cfg.protocolClasses=[NewsFixtureProtocol.self]
        let api=GiverAPI(base:URL(string:"https://news.example.invalid")!,configuration:cfg)
        let canada=try await api.trendingNews(.canada)
        XCTAssertEqual(canada.stories.first?.articles.first?.externalURL?.host,"www.cbc.ca")
        XCTAssertEqual(canada.stories.first?.articles.first?.publishedAt,"2026-12-23T23:00:00.000Z")
        let world=try await api.trendingNews(.world)
        XCTAssertTrue(world.unavailable)
        let home=try await api.feed(.latest)
        XCTAssertEqual(home.map(\.id),["normal"])
        let quote=try JSONDecoder().decode(QuotedPost.self,from:Data(#"{"id":"12345678-1234-1234-1234-123456789abc","body":"Recipe","authorHandle":"maker","authorName":"Maker","unavailable":false,"removed":false,"hidden":false,"cabinId":"cooking","cabinName":"Cooking"}"#.utf8))
        XCTAssertEqual(quote.cabinName,"Cooking")
        XCTAssertNotNil(quote.originalNavigationID)
        for link in ["http://cbc.ca/news/unsafe-story","https://cbc.ca.evil.invalid/news/fixture-story","https://user@cbc.ca/news/fixture-story","https://cbc.ca/news/fixture-story?redirect=evil","https://cbc.ca/redirect/fixture-story"] {
            XCTAssertNil(NewsArticle(title:"Fixture",source:"CBC News",url:link,publishedAt:"").externalURL)
        }
    }
}
