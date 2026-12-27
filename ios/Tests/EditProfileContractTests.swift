import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import GiverCore

private final class EditProfileProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool {
        request.url?.host?.hasSuffix(".edit-profile.example.invalid") == true
    }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    private func bodyBytes(_ request: URLRequest) -> Data {
        if let bytes = request.httpBody { return bytes }
        guard let stream = request.httpBodyStream else { return Data() }
        stream.open(); defer { stream.close() }
        var result = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            result.append(contentsOf: buffer.prefix(count))
        }
        return result
    }
    override func startLoading() {
        guard let url = request.url, let client else { return }
        let owner = "owner-profile"
        let restricted = url.host?.hasPrefix("restricted.") == true
        let wrongOwner = url.host?.hasPrefix("wrong.") == true
        let denySave = url.host?.hasPrefix("deny.") == true
        var status = 200
        let reply: [String: Any]
        switch (request.httpMethod, url.path) {
        case ("GET", "/api/me"):
            reply = ["csrf": "fixture-csrf", "user": ["id": wrongOwner ? "different-account" : owner,
                       "handle":"owner", "displayName":"Original name", "agePolicy":
                       ["enabled":true, "access":restricted ? "ineligible" : "normal", "canRedeclare":false]]]
        case ("PATCH", "/api/me"):
            XCTAssertFalse(restricted || wrongOwner)
            XCTAssertEqual(request.value(forHTTPHeaderField:"Origin"), "https://" + url.host!)
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-csrf")
            let fields = try? JSONSerialization.jsonObject(with:bodyBytes(request)) as? [String:String]
            XCTAssertEqual(fields, ["displayName":"New name","bio":"New bio","location":"Québec"])
            if denySave { status = 403; reply = ["error":"Not eligible."] } else { reply = ["ok":true] }
        case ("POST", "/api/me/avatar"):
            XCTAssertFalse(restricted || wrongOwner)
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-csrf")
            XCTAssertEqual(request.value(forHTTPHeaderField:"Origin"), "https://" + url.host!)
            let content = bodyBytes(request)
            XCTAssertTrue(request.value(forHTTPHeaderField:"Content-Type")?.hasPrefix("multipart/form-data; boundary=Giver-") == true)
            XCTAssertNotNil(content.range(of:Data(#"filename="profile.jpg""#.utf8)))
            XCTAssertNotNil(content.range(of:Data([0xff,0xd8,0xff,0xd9])))
            let id = "00000000-0000-4000-8000-000000000006"
            if denySave { status = 429; reply = ["error":"Try again later."] }
            else {
                status = 201
                reply = ["avatarId":id, "avatarUrl":"/api/avatars/owner?v="+id, "metadataStripped":true]
            }
        case ("DELETE", "/api/me/avatar"):
            XCTAssertFalse(restricted || wrongOwner)
            XCTAssertEqual(request.value(forHTTPHeaderField:"X-CSRF-Token"),"fixture-csrf")
            reply = ["ok":true,"avatarId":NSNull(),"avatarUrl":NSNull()]
        default:
            XCTFail("Unexpected request: \(request.httpMethod ?? "") \(url.path)")
            status = 404; reply = ["error":"Unexpected request"]
        }
        let response = HTTPURLResponse(url:url,statusCode:status,httpVersion:nil,headerFields:["Content-Type":"application/json"])!
        client.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client.urlProtocol(self,didLoad:try! JSONSerialization.data(withJSONObject:reply))
        client.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

final class EditProfileContractTests: XCTestCase {
    private let draft = ProfileDetailsInput(displayName: " New name ", bio: " New bio ", location: " Québec ")
    @MainActor private func api(_ fixture: String) -> GiverAPI {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [EditProfileProtocol.self]
        return GiverAPI(base:URL(string:"https://\(fixture).edit-profile.example.invalid")!, configuration:config)
    }
    func testOwnerButtonRequiresMatchingViewerAndProfile() throws {
        let owner = try JSONDecoder().decode(Member.self, from: Data(#"{"id":"owner-profile","handle":"owner","displayName":"Owner"}"#.utf8))
        let profile = try JSONDecoder().decode(Profile.self, from: Data(#"{"id":"owner-profile","handle":"owner","displayName":"Owner","bio":"","canView":true}"#.utf8))
        let other = try JSONDecoder().decode(Member.self, from: Data(#"{"id":"different","handle":"other","displayName":"Other"}"#.utf8))
        XCTAssertTrue(profile.isEditableBy(owner, selectedMemberID: owner.id))
        XCTAssertFalse(profile.isEditableBy(other, selectedMemberID: owner.id))
        XCTAssertFalse(profile.isEditableBy(owner, selectedMemberID: other.id))
        XCTAssertFalse(profile.isEditableBy(nil, selectedMemberID: owner.id))
    }
    func testFieldValidationMatchesServerLimits() {
        XCTAssertNil(draft.problem)
        XCTAssertNotNil(ProfileDetailsInput(displayName:"A",bio:"",location:"").problem)
        XCTAssertNotNil(ProfileDetailsInput(displayName:"Valid",bio:String(repeating:"😀",count:81),location:"").problem)
        XCTAssertNotNil(ProfileDetailsInput(displayName:"Valid",bio:"",location:"123 https://invalid.example").problem)
        XCTAssertNil(ProfileDetailsInput(displayName:"Valid",bio:"",location:"").problem)
    }
    @MainActor func testOwnProfileWritesUseExistingProtectedEndpoints() async throws {
        let client = api("ok")
        try await client.updateOwnProfile("owner-profile", details:draft)
        try await client.uploadOwnProfilePhoto("owner-profile", jpeg:Data([0xff,0xd8,0xff,0xd9]))
        try await client.removeOwnProfilePhoto("owner-profile")
    }
    @MainActor func testWrongAccountRestrictedAccountAndInvalidPhotoNeverMutate() async {
        for site in ["wrong","restricted"] {
            let client = api(site)
            do { try await client.updateOwnProfile("owner-profile", details:draft); XCTFail("Should not save") }
            catch { XCTAssertEqual((error as? APIError)?.status,403) }
            do { try await client.uploadOwnProfilePhoto("owner-profile", jpeg:Data([0xff,0xd8,0xff,0xd9])); XCTFail("Should not upload") }
            catch { XCTAssertEqual((error as? APIError)?.status,403) }
            do { try await client.removeOwnProfilePhoto("owner-profile"); XCTFail("Should not remove") }
            catch { XCTAssertEqual((error as? APIError)?.status,403) }
        }
        do { try await api("ok").uploadOwnProfilePhoto("owner-profile",jpeg:Data([1,2,3])); XCTFail("Should reject invalid image") }
        catch { XCTAssertEqual((error as? APIError)?.status,400) }
    }
    @MainActor func testRejectedWritesNotReportedAsSaved() async {
        let client = api("deny")
        do { try await client.updateOwnProfile("owner-profile",details:draft); XCTFail("Must propagate rejection") }
        catch { XCTAssertEqual((error as? APIError)?.status,403) }
        do { try await client.uploadOwnProfilePhoto("owner-profile",jpeg:Data([0xff,0xd8,0xff,0xd9])); XCTFail("Must propagate rejection") }
        catch { XCTAssertEqual((error as? APIError)?.status,429) }
    }
}
