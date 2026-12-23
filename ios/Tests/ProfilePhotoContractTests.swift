import Foundation
import XCTest
@testable import GiverCore

private final class ProfilePhotoContractProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "profile-photo.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        var status = 200
        var mime = "application/json"
        var data = Data()
        let handle = url.lastPathComponent
        let path = "/api/avatars/" + handle + "?v=current"
        if request.httpMethod == "GET", url.path.hasPrefix("/api/users/") {
            if ["blocked","suspended","deleted"].contains(handle) {
                status = 404
                data = Data(#"{"error":"Account not found."}"#.utf8)
            } else {
                let photo: Any = handle == "empty" ? NSNull() : path as Any
                data = try! JSONSerialization.data(withJSONObject: ["profile":["handle":handle,"displayName":handle,"bio":"","canView":handle != "private","avatarUrl":photo],"posts":[]])
            }
        } else if url.path == "/api/avatars/public" || url.path == "/api/avatars/approved" {
            XCTAssertEqual(url.query,"v=current")
            XCTAssertEqual(request.value(forHTTPHeaderField:"Accept"),"image/*")
            mime = "image/webp"
            data = Data([1,2,3])
        } else if url.path == "/api/avatars/revoked" {
            status = 404
        } else {
            XCTFail("Unauthorized avatar request: \(url)")
            status = 400
        }
        let response = HTTPURLResponse(url:url,statusCode:status,httpVersion:nil,headerFields:["Content-Type":mime,"Cache-Control":"private, no-store"])!
        client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed)
        client?.urlProtocol(self,didLoad:data)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}
final class ProfilePhotoContractTests: XCTestCase {
    @MainActor func testProfileEnlargementChecksCurrentAuthorizationAndIdentity() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [ProfilePhotoContractProtocol.self]
        let api = GiverAPI(base:URL(string:"https://profile-photo.example.invalid")!,configuration:config)
        for handle in ["public","approved"] {
            let bytes = try await api.profilePhotoData(handle:handle,expectedPath:"/api/avatars/"+handle+"?v=current")
            XCTAssertEqual(bytes,Data([1,2,3]))
        }
        for handle in ["private","blocked","suspended","deleted","empty","revoked"] {
            do {
                _ = try await api.profilePhotoData(handle:handle,expectedPath:"/api/avatars/"+handle+"?v=current")
                XCTFail("Unavailable profile should not enlarge: \(handle)")
            } catch {}
        }
        do {
            _ = try await api.profilePhotoData(handle:"public",expectedPath:"/api/avatars/public?v=old")
            XCTFail("Changed profile photo should not enlarge an old image")
        } catch {}
        do {
            _ = try await api.profilePhotoData(handle:"public",expectedPath:"https://elsewhere.invalid/avatar")
            XCTFail("External photo must not be requested")
        } catch {}
    }
}
