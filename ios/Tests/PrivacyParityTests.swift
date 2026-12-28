import XCTest
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@testable import GiverCore

final class PrivacyParityTests: XCTestCase {
    @MainActor private func fixture() -> GiverAPI {
        PrivacyParityProtocol.reset()
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [PrivacyParityProtocol.self]
        return GiverAPI(base:URL(string:"https://privacy-fixture.invalid")!,configuration:config)
    }
    @MainActor func testDeletionRequiresExplicitPasswordAndOwnSession() async throws {
        let api=fixture()
        for (password,confirmed) in [("",true),(String(repeating:"a",count:129),true),("fixture password",false)] {
            do {try await api.deleteAccount(ownerID:"fixture-owner",password:password,confirmed:confirmed);XCTFail("Missing confirmation or password must fail")}
            catch {XCTAssertEqual((error as? APIError)?.status,400)}
        }
        do {try await api.deleteAccount(ownerID:"other-owner",password:"fixture password",confirmed:true);XCTFail("Stale account must not delete")}
        catch {XCTAssertEqual((error as? APIError)?.status,403)}
        XCTAssertEqual(PrivacyParityProtocol.writes(),[])
        do {try await api.deleteAccount(ownerID:"fixture-owner",password:"wrong synthetic password",confirmed:true);XCTFail("Wrong password must fail")}
        catch {XCTAssertEqual((error as? APIError)?.status,403)}
        let retained=try await api.viewer();XCTAssertEqual(retained?.id,"fixture-owner")
        try await api.deleteAccount(ownerID:"fixture-owner",password:"valid synthetic deletion password",confirmed:true)
        let deleted=try await api.viewer();XCTAssertNil(deleted)
        XCTAssertEqual(PrivacyParityProtocol.writes(),["/api/account","/api/account"])
    }
    func testPostRefreshFingerprintIncludesServerTextAndPiiPolicy() throws {
        func fixture(_ body: String, flags: [String]) throws -> Post {
            let payload:[String:Any] = ["id":"00000000-0000-4000-8000-000000000001","body":body,
                "author":["id":"fixture-target","handle":"synthetic","displayName":"Synthetic"],"likeCount":0,"replyCount":0,"piiFlags":flags]
            return try JSONDecoder().decode(Post.self,from:JSONSerialization.data(withJSONObject:payload))
        }
        let flagged = try fixture("synthetic",flags:["sin"])
        XCTAssertNotEqual(flagged.mediaAccessFingerprint,try fixture("synthetic",flags:[]).mediaAccessFingerprint)
        XCTAssertNotEqual(flagged.mediaAccessFingerprint,try fixture("redacted",flags:["sin"]).mediaAccessFingerprint)
    }
    @MainActor func testOwnPrivacyUsesServerValuesAndSendsOnlyChangedFields() async throws {
        let api = fixture()
        let before = try await api.ownPrivacyPreferences("fixture-owner")
        XCTAssertEqual(before.visibility,"public")
        XCTAssertFalse(before.hideFollowLists)
        var after = before; after.visibility = "approved"; after.hideFollowLists = true
        let member = try await api.updateOwnPrivacy("fixture-owner",original:before,updated:after)
        XCTAssertEqual(OwnPrivacyPreferences(member:member),after)
        XCTAssertEqual(PrivacyParityProtocol.writes(),["/api/me"])
        do {
            _ = try await api.updateOwnPrivacy("different-owner",original:before,updated:after)
            XCTFail("Must not change another account")
        } catch { XCTAssertEqual((error as? APIError)?.status,403) }
        XCTAssertEqual(PrivacyParityProtocol.writes(),["/api/me"])
        do {
            _ = try await api.updateOwnPrivacy("fixture-owner",original:before,updated:after)
            XCTFail("Must not overwrite changed settings")
        } catch { XCTAssertEqual((error as? APIError)?.status,409) }
        XCTAssertEqual(PrivacyParityProtocol.writes(),["/api/me"])
    }
    @MainActor func testFollowRequestsAndProfileSafetyUseAuthenticatedRoutes() async throws {
        let api = fixture()
        let pending = try await api.pendingFollowRequests("fixture-owner")
        XCTAssertEqual(pending.map(\.handle),["synthetic"])
        try await api.resolveFollowRequest("fixture-owner",handle:"synthetic",approve:true)
        try await api.resolveFollowRequest("fixture-owner",handle:"synthetic",approve:false)
        let target = try JSONDecoder().decode(Member.self,from:Data(#"{"id":"fixture-target","handle":"synthetic","displayName":"Synthetic"}"#.utf8))
        try await api.reportVisibleProfile("fixture-owner",target:target,category:.harassment,details:"Fixture only")
        try await api.blockVisibleProfile("fixture-owner",target:target)
        XCTAssertEqual(PrivacyParityProtocol.writes(),["/api/users/synthetic/relate","/api/users/synthetic/relate","/api/reports","/api/users/synthetic/relate"])
        do {
            try await api.resolveFollowRequest("different-owner",handle:"synthetic",approve:true)
            XCTFail("Stale account must not act")
        } catch { XCTAssertEqual((error as? APIError)?.status,403) }
        XCTAssertEqual(PrivacyParityProtocol.writes().count,4)
    }
    @MainActor func testMutedKeywordOperationsAreOwnAccountOnly() async throws {
        let api = fixture()
        let words = try await api.mutedKeywords("fixture-owner")
        XCTAssertEqual(words.map(\.phrase),["synthetic"])
        try await api.addMutedKeyword("fixture-owner",phrase:"  test phrase  ")
        try await api.removeMutedKeyword("fixture-owner",id:"00000000-0000-4000-8000-000000000001")
        XCTAssertEqual(PrivacyParityProtocol.writes(),["/api/keywords","/api/keywords"])
        do { try await api.addMutedKeyword("different-owner",phrase:"another"); XCTFail("Wrong account") }
        catch { XCTAssertEqual((error as? APIError)?.status,403) }
        do { try await api.removeMutedKeyword("fixture-owner",id:"invalid/path"); XCTFail("Invalid keyword ID") }
        catch { XCTAssertEqual((error as? APIError)?.status,400) }
        XCTAssertEqual(PrivacyParityProtocol.writes().count,2)
    }
    @MainActor func testExplicitPiiConfirmationNeverBypassesOpaqueLinkGuard() async throws {
        let api = fixture()
        let id = "00000000-0000-4000-8000-000000000001"
        let body = "Fixture fundraiser at 123 Example Street"
        for (reply,quote) in [(nil as String?,nil as String?),(id,nil),(nil,id)] {
            do {
                try await api.publish(body,replyToId:reply,quoteOfId:quote)
                XCTFail("Confirmation required")
            } catch {
                let failure = try XCTUnwrap(error as? APIError)
                XCTAssertTrue(failure.requiresPiiConfirmation)
                XCTAssertEqual(failure.piiFlags,["address"])
            }
            try await api.publish(body,replyToId:reply,quoteOfId:quote,confirmPii:true)
        }
        XCTAssertEqual(PrivacyParityProtocol.writes(),Array(repeating:"/api/posts",count:6))
        do {
            try await api.publish(body + " https://facebook.com/share/r/OpaqueFixture123/",confirmPii:true)
            XCTFail("PII confirmation does not authorize an opaque link")
        } catch { XCTAssertEqual((error as? APIError)?.status,422) }
        XCTAssertEqual(PrivacyParityProtocol.writes().count,6)
        XCTAssertFalse(APIError(status:409,message:"Other conflict",piiFlags:[]).requiresPiiConfirmation)
        XCTAssertFalse(APIError(status:422,message:"Link blocked",piiFlags:["address"]).requiresPiiConfirmation)
        XCTAssertFalse(APIError(status:409,message:"Unknown",piiFlags:["opaque"]).requiresPiiConfirmation)
    }
}

private final class PrivacyParityProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var observed: [String] = []
    private static var privateAccount = false
    private static var deletedAccount = false
    static func reset() { lock.lock(); defer { lock.unlock() }; observed = []; privateAccount = false; deletedAccount = false }
    static func writes() -> [String] { lock.lock(); defer { lock.unlock() }; return observed }
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "privacy-fixture.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    private func body() -> [String:Any] {
        var data = request.httpBody ?? Data()
        if data.isEmpty, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var buffer = [UInt8](repeating:0,count:4096)
            while stream.hasBytesAvailable {
                let n = stream.read(&buffer,maxLength:buffer.count)
                if n <= 0 { break }; data.append(contentsOf:buffer.prefix(n))
            }
        }
        return (try? JSONSerialization.jsonObject(with:data) as? [String:Any]) ?? [:]
    }
    override func startLoading() {
        let path = request.url!.path, method = request.httpMethod ?? "GET"
        if method != "GET" {
            Self.lock.lock(); Self.observed.append(path); Self.lock.unlock()
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-csrf")
            XCTAssertEqual(request.value(forHTTPHeaderField:"Origin"),"https://privacy-fixture.invalid")
        }
        var status = 200
        let payload:[String:Any]
        switch (path,method) {
        case ("/api/me","GET"):
            Self.lock.lock(); let hidden=Self.privateAccount, deleted=Self.deletedAccount; Self.lock.unlock()
            let viewer:[String:Any] = ["id":"fixture-owner","handle":"owner","displayName":"Fixture Owner","visibility":hidden ? "approved" : "public","hideFollowLists":hidden,"searchIndexable":true,"mentionPolicy":"everyone","replyPolicy":"everyone","dmPolicy":"following"]
            payload=["csrf":"fixture-csrf","user":deleted ? NSNull() as Any : viewer as Any]
        case ("/api/account","DELETE"):
            let input=body();XCTAssertEqual(Set(input.keys),Set(["password","confirmed"]));XCTAssertEqual(input["confirmed"] as? Bool,true)
            XCTAssertNil(request.url?.query)
            if input["password"] as? String == "valid synthetic deletion password" {
                Self.lock.lock();Self.deletedAccount=true;Self.lock.unlock();payload=["ok":true]
            } else {status=403;payload=["error":"That password did not match."]}
        case ("/api/me","PATCH"):
            let input = body()
            XCTAssertEqual(Set(input.keys),Set(["visibility","hideFollowLists"]))
            XCTAssertEqual(input["visibility"] as? String,"approved")
            XCTAssertEqual(input["hideFollowLists"] as? Bool,true)
            Self.lock.lock(); Self.privateAccount = true; Self.lock.unlock()
            payload = ["ok":true]
        case ("/api/requests","GET"):
            payload = ["requests":[["handle":"synthetic","displayName":"Synthetic"],["handle":"invalid/path","displayName":"Invalid"]]]
        case ("/api/users/synthetic","GET"):
            payload = ["profile":["id":"fixture-target","handle":"synthetic","displayName":"Synthetic","bio":"","canView":true],"posts":[]]
        case ("/api/users/synthetic/relate","POST"):
            let action = body()["action"] as? String
            XCTAssertTrue(["approve","deny","block"].contains(action ?? ""))
            payload = action == "block" ? ["blocked":true] : ["ok":true]
        case ("/api/reports","POST"):
            let input = body()
            XCTAssertEqual(input["targetType"] as? String,"profile")
            XCTAssertEqual(input["handle"] as? String,"synthetic")
            XCTAssertEqual(input["category"] as? String,"harassment")
            payload = ["ok":true]
        case ("/api/keywords","GET"):
            payload = ["keywords":[["id":"00000000-0000-4000-8000-000000000001","phrase":"synthetic"]]]
        case ("/api/keywords","POST"):
            XCTAssertEqual(body()["phrase"] as? String,"test phrase")
            payload = ["ok":true]
        case ("/api/keywords","DELETE"):
            XCTAssertEqual(URLComponents(url:request.url!,resolvingAgainstBaseURL:false)?.queryItems?.first?.value,"00000000-0000-4000-8000-000000000001")
            payload = ["ok":true]
        case ("/api/posts","POST"):
            let input = body()
            XCTAssertEqual(input["body"] as? String,"Fixture fundraiser at 123 Example Street")
            if input["confirmPii"] as? Bool == true { payload = ["ok":true] }
            else { status = 409; payload = ["error":"This post may contain personal information. Confirm before publishing.","piiFlags":["address"]] }
        default:
            XCTFail("Unexpected fixture request")
            status = 404; payload = ["error":"Unexpected fixture request"]
        }
        let response = HTTPURLResponse(url:request.url!,statusCode:status,httpVersion:"HTTP/1.1",headerFields:["Content-Type":"application/json"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:try! JSONSerialization.data(withJSONObject:payload))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
