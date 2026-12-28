import Foundation
import XCTest
@testable import GiverCore

final class ContractTests: XCTestCase {
    func testGalleryOrderedAndLegacyOptional() throws {
        let raw = #"{"id":"post","body":"","author":{"id":"one","handle":"tester","displayName":"Test"},"likeCount":0,"replyCount":0,"photoIds":["a","b","c","d"]}"#
        let post = try JSONDecoder().decode(Post.self, from: Data(raw.utf8))
        XCTAssertEqual(post.photoIds, ["a","b","c","d"])
        let legacy = raw.replacingOccurrences(of: #","photoIds":["a","b","c","d"]"#, with: "")
        XCTAssertNil(try JSONDecoder().decode(Post.self, from: Data(legacy.utf8)).photoIds)
        XCTAssertNotEqual(post.mediaAccessFingerprint, try JSONDecoder().decode(Post.self, from: Data(legacy.utf8)).mediaAccessFingerprint)
    }

    func testFeedDecodesWebPayload() throws {
        let data = Data("""
        {"posts":[{"id":"post1","body":"Hi","author":{"id":"one","handle":"tester","displayName":"Test"},
        "giphyId":null,"mediaId":null,"boostedBy":null,"likeCount":2,"replyCount":1}]}
        """.utf8)
        let feed = try JSONDecoder().decode(Feed.self, from: data)
        XCTAssertEqual(feed.posts.first?.author.handle, "tester")
        XCTAssertEqual(feed.posts.first?.replyCount, 1)
    }

    func testReportTargetsAndCategoryValues() throws {
        let input = ReportInput(targetType: "profile", category: ReportCategory.doxxing.rawValue,
                                details: "Test note", postId: nil, handle: "tester")
        let decoded = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: String])
        XCTAssertEqual(decoded, ["targetType": "profile", "category": "doxxing", "details": "Test note", "handle": "tester"])
        XCTAssertEqual(Set(ReportCategory.allCases.map(\.rawValue)), ["doxxing", "harassment", "threats", "impersonation", "spam", "hate", "sexual_content", "nonconsensual_intimate_imagery", "graphic_violence"])
    }

    func testReportStatusAndModeratorNote() throws {
        let data = Data("""
        {"reports":[{"id":"r1","category":"threats","status":"resolved","target_type":"post",
        "target_handle":"tester","outcome":"removed","moderator_note":"Thanks for the report."}]}
        """.utf8)
        let report = try XCTUnwrap(JSONDecoder().decode(Reports.self, from: data).reports.first)
        XCTAssertEqual(report.status, "resolved")
        XCTAssertEqual(report.outcome, "removed")
        XCTAssertNotNil(report.moderator_note)
    }

    func testSignedOutViewerDecodes() throws {
        let data = Data(#"{"user":null,"csrf":"test-csrf"}"#.utf8)
        XCTAssertNil(try JSONDecoder().decode(Viewer.self, from: data).user)
    }
}

extension ContractTests {
    func testCurrentFeedFieldsAndCampfireOrdering() throws {
        let raw = """
        {"posts":[
          {"id":"a","body":"A","createdAt":"2026-12-22T06:00:00.123Z","author":{"id":"1","handle":"alpha","displayName":"Alpha","avatarColor":"#333333","followStatus":"accepted"},"likeCount":1,"replyCount":2,"boostCount":3,"viewCount":42,"reaction":"love","mediaKind":"image","contextNote":{"body":"Context","sourceUrl":"https://example.com/note"}},
          {"id":"b","body":"B","createdAt":"2026-12-22T05:00:00.000Z","author":{"id":"1","handle":"alpha","displayName":"Alpha"},"likeCount":0,"replyCount":0},
          {"id":"c","body":"C","createdAt":"2026-12-22T04:00:00.000Z","author":{"id":"2","handle":"bravo","displayName":"Bravo"},"likeCount":0,"replyCount":0}
        ]}
        """
        let posts = try JSONDecoder().decode(Feed.self, from: Data(raw.utf8)).posts
        XCTAssertEqual(posts.first?.viewCount, 42)
        XCTAssertEqual(posts.first?.author.followStatus, "accepted")
        XCTAssertEqual(posts.first?.contextNote?.sourceUrl, "https://example.com/note")
        let now = try XCTUnwrap(parsePostDate("2026-12-22T07:00:00.000Z"))
        XCTAssertEqual(orderCampfire(posts, seen: [], now: now).map(\.id), ["a", "c", "b"])
        XCTAssertEqual(orderCampfire(posts, seen: ["a"], now: now).map(\.id), ["b", "c", "a"])
    }
    func testAlertsAndInboxContracts() throws {
        let alerts = ##"{"items":[{"id":"n","kind":"reply","postId":"p","handle":"test","displayName":"Test","avatarColor":"#000000","avatarUrl":null,"createdAt":"2026-12-21T00:00:00Z","unread":true}],"through":"2026-12-22T00:00:00.123456Z"}"##
        let inbox = try JSONDecoder().decode(AlertInbox.self, from: Data(alerts.utf8))
        XCTAssertTrue(try XCTUnwrap(inbox.items.first).unread)
        XCTAssertEqual(inbox.items.first?.action, "replied to your post")
        let thread = #"{"canSend":false,"older":false,"messages":[{"id":"m","body":"Hello","outgoing":false,"unread":true,"createdAt":"2026-12-21T00:00:00Z"}]}"#
        let response = try JSONDecoder().decode(DMThread.self, from: Data(thread.utf8))
        XCTAssertFalse(response.canSend)
        XCTAssertEqual(response.messages.first?.unread, true)
    }
}

extension ContractTests {
    func testReplyThreadCarriesOriginalPost() throws {
        let raw = """
        {"post":{"id":"reply","replyToId":"root","body":"Reply","author":{"id":"a","handle":"peer","displayName":"Peer"},"likeCount":0,"replyCount":0},"parent":{"id":"root","body":"Original","author":{"id":"b","handle":"owner","displayName":"Owner"},"likeCount":0,"replyCount":1},"replies":[]}
        """
        let thread = try JSONDecoder().decode(ThreadResponse.self, from: Data(raw.utf8))
        XCTAssertEqual(thread.post.replyToId, thread.parent?.id)
        XCTAssertEqual(thread.parent?.body, "Original")
        let old = raw.replacingOccurrences(of: #","parent":{"id":"root","body":"Original","author":{"id":"b","handle":"owner","displayName":"Owner"},"likeCount":0,"replyCount":1}"#, with: "")
        XCTAssertNil(try JSONDecoder().decode(ThreadResponse.self, from: Data(old.utf8)).parent)
    }
}

extension ContractTests {
    func testStaffCapabilityAndReportContract() throws {
        let noAccess = Data(#"{"id":"a","handle":"test","displayName":"Test","role":"user","isAdmin":false}"#.utf8)
        XCTAssertFalse(try JSONDecoder().decode(Member.self, from:noAccess).canModerate)
        let moderator = Data(#"{"id":"a","handle":"test","displayName":"Test","role":"moderator"}"#.utf8)
        XCTAssertTrue(try JSONDecoder().decode(Member.self, from:moderator).canModerate)
        let owner = Data(#"{"id":"a","handle":"test","displayName":"Test","role":"user","isAdmin":true}"#.utf8)
        XCTAssertTrue(try JSONDecoder().decode(Member.self, from:owner).canModerate)
        let queue = #"{"reports":[{"id":"1","category":"harassment","status":"open","details":"","reporter_handle":"tester","target_handle":"other","message_evidence":"Synthetic reported text"}]}"#
        let report = try XCTUnwrap(JSONDecoder().decode(ModQueue.self, from:Data(queue.utf8)).reports.first)
        XCTAssertEqual(report.message_evidence,"Synthetic reported text")
        XCTAssertNil(report.post_id)
    }
}

extension ContractTests {
    func testOwnerOnlyAdminContracts() throws {
        let moderator = Data(#"{"id":"a","handle":"mod","displayName":"Mod","role":"moderator","isAdmin":false}"#.utf8)
        let regular = Data(#"{"id":"b","handle":"normal","displayName":"Normal","role":"user"}"#.utf8)
        let owner = Data(#"{"id":"c","handle":"owner","displayName":"Owner","role":"user","isAdmin":true}"#.utf8)
        XCTAssertNotEqual(try JSONDecoder().decode(Member.self, from: moderator).isAdmin, true)
        XCTAssertNotEqual(try JSONDecoder().decode(Member.self, from: regular).isAdmin, true)
        XCTAssertEqual(try JSONDecoder().decode(Member.self, from: owner).isAdmin, true)
        let raw = #"{"stats":{"totalMembers":42,"signups24h":5,"signups7d":14,"signups30d":20,"totalPosts":80,"openReports":1},"dailySignups":[{"day":"2026-12-22","signups":5}],"reports":[{"id":"report1","category":"spam","status":"open","targetType":"message","reporterHandle":"peer","targetHandle":null,"createdAt":"2026-12-22T00:00:00Z"}]}"#
        let overview = try JSONDecoder().decode(AdminOverview.self, from: Data(raw.utf8))
        XCTAssertEqual(overview.stats.totalMembers, 42)
        XCTAssertEqual(overview.dailySignups.first?.signups, 5)
        XCTAssertNil(overview.reports.first?.targetHandle)
        let people = ##"{"members":[{"handle":"owner","displayName":"Owner","avatarColor":"#112233","avatarUrl":null,"joinedAt":"2026-12-22T00:00:00Z","postCount":7,"status":"active","self":true},{"handle":"peer","displayName":"Peer","avatarColor":null,"avatarUrl":null,"joinedAt":"2026-12-22T00:00:00Z","postCount":1,"status":"suspended","self":false}],"total":2,"page":1,"pageSize":20}"##
        let members = try JSONDecoder().decode(AdminMembers.self, from: Data(people.utf8))
        XCTAssertTrue(try XCTUnwrap(members.members.first).isSelf)
        XCTAssertEqual(members.members.last?.status, "suspended")
        let roles = #"{"moderators":[{"handle":"peer","suspended":false}]}"#
        XCTAssertEqual(try JSONDecoder().decode(AdminModerators.self, from:Data(roles.utf8)).moderators.first?.handle,"peer")
        let response = #"{"ok":true,"handle":"peer","status":"suspended"}"#
        XCTAssertEqual(try JSONDecoder().decode(AdminMutationResponse.self, from:Data(response.utf8)).status,"suspended")
    }
}

extension ContractTests {
    func testSignupAndResetPayloadsMatchWebsite() throws {
        let signup = SignupInput(handle: "newmember", displayName: "New Member", email: "example@example.invalid", password: "synthetic123")
        let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(signup)) as? [String: String])
        XCTAssertEqual(Set(payload.keys), ["handle", "displayName", "email", "password"])
        let reset = ResetPasswordInput(login: "newmember", recoveryCode: "test-code", password: "replacement123")
        let resetPayload = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(reset)) as? [String: String])
        XCTAssertEqual(Set(resetPayload.keys), ["login", "recoveryCode", "password"])
    }
    func testSignupReturnsMemberAndRecoveryCodes() throws {
        let raw = #"{"user":{"id":"synthetic","handle":"newmember","displayName":"New Member","role":"user"},"recoveryCodes":["TEST-CODE-1","TEST-CODE-2"]}"#
        let result = try JSONDecoder().decode(SignupResult.self, from: Data(raw.utf8))
        XCTAssertEqual(result.user.handle, "newmember")
        XCTAssertEqual(result.recoveryCodes, ["TEST-CODE-1", "TEST-CODE-2"])
        XCTAssertFalse(result.user.canModerate)
    }
    func testRecoveryResult() throws {
        let raw = #"{"ok":true,"message":"Your password is updated. Sign in with the new password."}"#
        let result = try JSONDecoder().decode(RecoveryResult.self, from: Data(raw.utf8))
        XCTAssertTrue(result.ok)
        XCTAssertTrue(result.message.contains("Sign in"))
    }
}


extension ContractTests {
    func testNativeGIFRatingsAndExactMediaOrigin() throws {
        let raw = #"{"id":"Abc1234","title":"Test","rating":"pg-13","images":{"fixed_width_still":{"url":"https://media1.giphy.com/media/test/100_s.gif?cid=abc"},"fixed_width":{"mp4":"https://media1.giphy.com/media/test/100.mp4?cid=abc"}}}"#
        let gif = try JSONDecoder().decode(GiphyItem.self, from: Data(raw.utf8))
        XCTAssertTrue(gif.allowed)
        XCTAssertEqual(gif.still?.absoluteString, "https://media1.giphy.com/media/test/100_s.gif?cid=abc")
        XCTAssertNotNil(gif.clip)
        for value in ["http://media1.giphy.com/a.gif", "https://media1.giphy.com.evil.invalid/a", "https://evil@media1.giphy.com/a", "https://media1.giphy.com:444/a", "file:///tmp/a"] {
            XCTAssertNil(GiphyItem.mediaURL(value))
        }
        let unsafe = raw.replacingOccurrences(of: "pg-13", with: "r")
        XCTAssertFalse(try JSONDecoder().decode(GiphyItem.self, from: Data(unsafe.utf8)).allowed)
        XCTAssertFalse(GiphyItem.validID("../bad"))
    }
    func testNativeGIFSearchPreservesInputAndSeparateConfig() throws {
        let request = try XCTUnwrap(NativeGiphyClient.requestURL(path: "/v1/gifs/search", key: "synthetic-key", query: [.init(name:"rating", value:"pg-13"), .init(name:"q", value:"hi & eh?")]))
        let parts = try XCTUnwrap(URLComponents(url: request, resolvingAgainstBaseURL: false))
        XCTAssertEqual(parts.host, "api.giphy.com")
        XCTAssertEqual(parts.queryItems?.first(where: { $0.name == "q" })?.value, "hi & eh?")
        XCTAssertEqual(parts.queryItems?.first(where: { $0.name == "rating" })?.value, "pg-13")
        let legacy = try JSONDecoder().decode(GiphyNativeConfig.self, from: Data(#"{"key":"web-key"}"#.utf8))
        XCTAssertNil(legacy.pickerKey)
        XCTAssertNil(legacy.feedKey)
    }
}


// A synthetic transport proves repeated app navigation does not make duplicate
// view writes or cache images after a request. No live account is touched.
private final class PerformanceProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var counts: [String: Int] = [:]
    static func reset() { lock.lock(); defer { lock.unlock() }; counts = [:] }
    static func count(_ path: String) -> Int { lock.lock(); defer { lock.unlock() }; return counts[path, default: 0] }
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "perf.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        let path = url.path
        Self.lock.lock(); Self.counts[path, default: 0] += 1; Self.lock.unlock()
        let content: String
        let mime: String
        if path == "/api/me" {
            content = #"{"user":{"id":"synthetic","handle":"tester","displayName":"Tester"},"csrf":"test-csrf"}"#; mime = "application/json"
        } else if path.hasSuffix("/view") {
            content = #"{"viewCount":3}"#; mime = "application/json"
        } else if path.hasPrefix("/api/avatars/") {
            content = "synthetic image bytes"; mime = "image/png"
        } else { content = #"{"ok":true}"#; mime = "application/json" }
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type":mime])!
        // Delay the test transport so two view loads overlap deterministically.
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.12) { [self] in
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(content.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }
    override func stopLoading() {}
}

extension ContractTests {
    @MainActor func testOneViewWritePerPostPerSession() async throws {
        PerformanceProtocol.reset()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PerformanceProtocol.self]
        let api = GiverAPI(base: URL(string:"https://perf.example.invalid")!, configuration: configuration)
        _ = try await api.viewer()
        let id = "11111111-1111-4111-8111-111111111111"
        let first = try await api.viewedOnce(id)
        let repeated = try await api.viewedOnce(id)
        XCTAssertEqual(first, 3)
        XCTAssertNil(repeated)
        XCTAssertEqual(PerformanceProtocol.count("/api/posts/"+id+"/view"), 1)
        try await api.signOut()
        _ = try await api.viewer()
        let nextSession = try await api.viewedOnce(id)
        XCTAssertEqual(nextSession, 3)
        XCTAssertEqual(PerformanceProtocol.count("/api/posts/"+id+"/view"), 2)
    }
    @MainActor func testConcurrentImageLoadsShareNetworkRequestButDoNotCache() async throws {
        PerformanceProtocol.reset()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PerformanceProtocol.self]
        let api = GiverAPI(base: URL(string:"https://perf.example.invalid")!, configuration: configuration)
        let path = "/api/avatars/tester"
        async let first = api.imageData(path:path)
        async let second = api.imageData(path:path)
        let (a,b) = try await (first,second)
        XCTAssertEqual(a,b)
        XCTAssertEqual(PerformanceProtocol.count(path), 1)
        _ = try await api.imageData(path:path)
        XCTAssertEqual(PerformanceProtocol.count(path), 2)
    }
}


extension ContractTests {
    func testGiphyCreatorAndSourceAttributionOnlyWhenProvided() throws {
        let raw = #"{"id":"Abc1234","rating":"g","title":"Title","alt_text":"Accessible description","username":"top","user":{"username":"creator","display_name":"Creator name"},"source_post_url":"https://source.example.org/path?x=1","source_tld":"other.example.org"}"#
        let gif = try JSONDecoder().decode(GiphyItem.self, from: Data(raw.utf8))
        XCTAssertEqual(gif.creator, "@creator")
        XCTAssertEqual(gif.sourceHost, "source.example.org")
        XCTAssertEqual(gif.attribution, "GIPHY: @creator · Source: source.example.org")
        XCTAssertEqual(gif.accessibleDescription, "Accessible description")
        let fallback = try JSONDecoder().decode(GiphyItem.self, from: Data(#"{"id":"Abc1234","rating":"g","username":"top","source_tld":"example.org"}"#.utf8))
        XCTAssertEqual(fallback.attribution, "GIPHY: @top · Source: example.org")
        let missing = try JSONDecoder().decode(GiphyItem.self, from: Data(#"{"id":"Abc1234","rating":"g","source":"javascript:alert(1)"}"#.utf8))
        XCTAssertNil(missing.attribution)
    }
}


extension ContractTests {
    func testWelcomeChoicesOnlySelectFeedAndSharedLocationFilter() {
        XCTAssertEqual(WelcomeDiscoveryChoice.canadianCampfire.feedTab, .campfire)
        XCTAssertTrue(WelcomeDiscoveryChoice.canadianCampfire.canadaOnly)
        XCTAssertEqual(WelcomeDiscoveryChoice.anywhere.feedTab, .latest)
        XCTAssertFalse(WelcomeDiscoveryChoice.anywhere.canadaOnly)
    }
    func testFeedbackDraftOnlyIncludesTypedTextAndOptionalVersion() {
        let draft = GiverFeedbackDraft(category: .bug, details: "  Tap is slow.  ", appVersion: nil)
        XCTAssertTrue(draft.isValid)
        XCTAssertEqual(draft.body, "Tap is slow.")
        XCTAssertEqual(draft.subject, "Giv’er iPhone feedback: Report a bug")
        XCTAssertTrue(draft.copyText.hasPrefix("To: " + GiverFeedbackDraft.recipient))
        let detailed = GiverFeedbackDraft(category: .idea, details: "Feature", appVersion: "0.1.0 (test)")
        XCTAssertEqual(detailed.body, "Feature\n\nApp version: 0.1.0 (test)")
        XCTAssertFalse(GiverFeedbackDraft(category: .other, details: " ", appVersion: nil).isValid)
        XCTAssertFalse(GiverFeedbackDraft(category: .other, details: String(repeating: "x", count: 2001), appVersion: nil).isValid)
    }
    func testEmailRecoveryOnlyEncodesAddressAndAcceptsGenericResponse() throws {
        let input = EmailRecoveryInput(email: "test@example.invalid")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: JSONEncoder().encode(input)) as? [String: String])
        XCTAssertEqual(body, ["email": "test@example.invalid"])
        let result = try JSONDecoder().decode(EmailRecoveryResult.self, from: Data(#"{"ok":true,"message":"If an eligible account uses that address, a link will arrive shortly."}"#.utf8))
        XCTAssertTrue(result.ok)
        XCTAssertTrue(result.message.hasPrefix("If"))
        XCTAssertFalse(try JSONDecoder().decode(EmailRecoveryAvailability.self, from: Data(#"{"available":false}"#.utf8)).available)
    }
}


private final class EmailRecoveryContractProtocol: URLProtocol {
    private static let lock = NSLock()
    private static var requests: [(String, String, String?, Data?)] = []
    static func reset() { lock.lock(); defer { lock.unlock() }; requests = [] }
    static func captured() -> [(String, String, String?, Data?)] { lock.lock(); defer { lock.unlock() }; return requests }
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "recovery.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        var body = request.httpBody
        if body == nil, let stream = request.httpBodyStream {
            stream.open(); defer { stream.close() }
            var bytes = [UInt8](repeating: 0, count: 1024)
            var read = Data()
            while stream.hasBytesAvailable {
                let n = stream.read(&bytes, maxLength: bytes.count)
                if n <= 0 { break }
                read.append(contentsOf: bytes.prefix(n))
            }
            body = read
        }
        Self.lock.lock()
        Self.requests.append((request.httpMethod ?? "", url.path, request.value(forHTTPHeaderField: "Origin"), body))
        Self.lock.unlock()
        let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "application/json"])!
        let payload = request.httpMethod == "POST" ? #"{"ok":true,"message":"If an eligible account uses that address, a link will arrive shortly."}"# : #"{"available":true}"#
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

extension ContractTests {
    @MainActor func testEmailRecoveryEntryMakesOnlyExpectedAnonymousRequests() async throws {
        EmailRecoveryContractProtocol.reset()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [EmailRecoveryContractProtocol.self]
        let api = GiverAPI(base: URL(string: "https://recovery.example.invalid")!, configuration: configuration)
        let available = try await api.emailRecoveryAvailable()
        XCTAssertTrue(available)
        let notice = try await api.requestEmailReset(email: "  synthetic@example.invalid ")
        XCTAssertEqual(notice, "If an eligible account uses that address, a link will arrive shortly.")
        let requests = EmailRecoveryContractProtocol.captured()
        XCTAssertEqual(requests.count, 2)
        XCTAssertEqual(requests.map { $0.0 }, ["GET", "POST"])
        XCTAssertEqual(requests.map { $0.1 }, ["/api/auth/forgot", "/api/auth/forgot"])
        XCTAssertEqual(requests[1].2, "https://recovery.example.invalid")
        let body = try XCTUnwrap(requests[1].3)
        let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: body) as? [String: String])
        XCTAssertEqual(payload, ["email": "synthetic@example.invalid"])
    }
}


private final class FollowListContractProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "follow-list.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        var status = 200
        let payload: String
        if request.httpMethod != "GET" || request.value(forHTTPHeaderField: "Accept") != "application/json" {
            status = 400; payload = #"{"error":"Expected JSON GET"}"#
        } else if url.path == "/api/users/tester/following" && url.query == "page=2" {
            payload = ##"{"members":[{"id":"demo-one","handle":"memberone","displayName":"Member One","avatarColor":"#123456","avatarUrl":"/api/avatars/memberone"}],"page":2,"hasNext":true}"##
        } else if url.path == "/api/users/tester/followers" && url.query == "page=1" {
            payload = #"{"members":[],"page":1,"hasNext":false}"#
        } else {
            status = 404; payload = #"{"error":"List not found."}"#
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: ["Content-Type":"application/json", "Cache-Control":"private, no-store"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

extension ContractTests {
    @MainActor func testNativeCrewAndCrowdJSONAndPrivateDenial() async throws {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [FollowListContractProtocol.self]
        let api = GiverAPI(base: URL(string: "https://follow-list.example.invalid")!, configuration: configuration)
        XCTAssertEqual(FollowListDirection.following.title, "Crew")
        XCTAssertEqual(FollowListDirection.followers.title, "Crowd")
        let crew = try await api.followList("tester", direction: .following, page: 2)
        XCTAssertTrue(crew.hasNext)
        XCTAssertEqual(crew.page, 2)
        XCTAssertEqual(crew.members.first?.id, "demo-one")
        XCTAssertEqual(crew.members.first?.handle, "memberone")
        XCTAssertEqual(crew.members.first?.displayName, "Member One")
        XCTAssertEqual(crew.members.first?.avatarUrl, "/api/avatars/memberone")
        let crowd = try await api.followList("tester", direction: .followers)
        XCTAssertTrue(crowd.members.isEmpty)
        XCTAssertFalse(crowd.hasNext)
        do {
            _ = try await api.followList("private", direction: .followers)
            XCTFail("Hidden list must not return members")
        } catch let error as APIError { XCTAssertEqual(error.status, 404) }
        do {
            _ = try await api.followList("tester", direction: .followers, page: 1001)
            XCTFail("Out of range page must be rejected")
        } catch let error as APIError { XCTAssertEqual(error.status, 400) }
    }
}


private final class InlineReplyProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "inline-reply.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        var status = 200
        var payload = #"{"ok":true}"#
        if url.path == "/api/me" {
            payload = #"{"csrf":"fixture-only","photoGallery":true,"user":{"id":"viewer","handle":"viewer","displayName":"Viewer"}}"#
        } else if url.path == "/api/posts" && request.httpMethod == "POST" {
            var body = request.httpBody
            if body == nil, let stream = request.httpBodyStream {
                stream.open(); defer { stream.close() }
                var data = Data(), bytes = [UInt8](repeating: 0, count: 1024)
                while stream.hasBytesAvailable {
                    let n = stream.read(&bytes, maxLength: bytes.count)
                    if n <= 0 { break }
                    data.append(contentsOf: bytes.prefix(n))
                }
                body = data
            }
            let object = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
            let fields = object.compactMapValues { $0 as? String }
            let valid = fields["replyToId"] == "clicked-post" && fields["quoteOfId"] == nil &&
                fields["replyControl"] == "everyone" &&
                request.value(forHTTPHeaderField: "X-CSRF-Token") == "fixture-only"
            if !valid { status = 400; payload = #"{"error":"Wrong reply target or missing authorization"}"# }
            else if fields["body"] == "blocked" { status = 403; payload = #"{"error":"Reply not allowed"}"# }
            else if fields["body"] == "text" && fields["giphyId"] == nil && fields["mediaId"] == nil {}
            else if fields["body"] == "" && fields["giphyId"] == "Abc123" && fields["mediaId"] == nil {}
            else if fields["body"] == "" && fields["mediaId"] == "uploaded-media" && fields["giphyId"] == nil {}
            else if fields["body"] == "gallery", fields["mediaId"] == nil, fields["giphyId"] == nil, let photos = object["photoIds"] as? [String], photos == ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003", "00000000-0000-4000-8000-000000000004"] {}
            else { status = 400; payload = #"{"error":"Wrong attachment fields"}"# }
        } else {
            status = 404; payload = #"{"error":"Unexpected endpoint"}"#
        }
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: ["Content-Type":"application/json"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

extension ContractTests {
    @MainActor func testInlineReplyUsesClickedTargetAndPreservesAttachmentsAndPermissionErrors() async throws {
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [InlineReplyProtocol.self]
        let api = GiverAPI(base: URL(string: "https://inline-reply.example.invalid")!, configuration: config)
        try await api.publish("text", replyControl: "everyone", replyToId: "clicked-post")
        try await api.publish("gallery", replyControl: "everyone", replyToId: "clicked-post", photoIds: ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "00000000-0000-4000-8000-000000000003", "00000000-0000-4000-8000-000000000004"])
        try await api.publish("", replyControl: "everyone", replyToId: "clicked-post", giphyId: "Abc123")
        try await api.publish("", replyControl: "everyone", mediaId: "uploaded-media", replyToId: "clicked-post")
        do {
            try await api.publish("blocked", replyControl: "everyone", replyToId: "clicked-post")
            XCTFail("Rejected reply must retain an error")
        } catch let error as APIError { XCTAssertEqual(error.status, 403) }
    }
}


extension ContractTests {
    func testFounderBadgeUsesServerBooleanAcrossMemberSurfacesAndLegacyMissingField() throws {
        let decode = JSONDecoder()
        let member = #"{"id":"one","handle":"founder","displayName":"Founding Member","founderBadge":true}"#
        XCTAssertEqual(try decode.decode(Member.self, from: Data(member.utf8)).founderBadge, true)
        XCTAssertEqual(try decode.decode(Member.self, from: Data(member.replacingOccurrences(of: "true", with: "false").utf8)).founderBadge, false)
        XCTAssertNil(try decode.decode(Member.self, from: Data(member.replacingOccurrences(of: #","founderBadge":true"#, with: "").utf8)).founderBadge)
        let profile = #"{"displayName":"Founder","handle":"founder","bio":"","canView":true,"founderBadge":true}"#
        XCTAssertEqual(try decode.decode(Profile.self, from: Data(profile.utf8)).founderBadge, true)
        let list = #"{"members":["# + member + #"],"page":1,"hasNext":false}"#
        XCTAssertEqual(try decode.decode(FollowListResponse.self, from: Data(list.utf8)).members.first?.founderBadge, true)
        let quote = #"{"id":"quote","body":"Hi","authorHandle":"founder","authorName":"Founder","authorFounderBadge":true}"#
        XCTAssertEqual(try decode.decode(QuotedPost.self, from: Data(quote.utf8)).authorFounderBadge, true)
        let entry = #"{"id":"alert","kind":"reply","postId":"p","handle":"founder","displayName":"Founder","createdAt":"now","unread":true,"founderBadge":true}"#
        XCTAssertEqual(try decode.decode(AlertEntry.self, from: Data(entry.utf8)).founderBadge, true)
        let dm = #"{"handle":"founder","displayName":"Founder","updatedAt":"now","unread":true,"founderBadge":false}"#
        XCTAssertEqual(try decode.decode(DMEntry.self, from: Data(dm.utf8)).founderBadge, false)
        let thread = #"{"person":{"handle":"founder","displayName":"Founder","founderBadge":true},"messages":[],"canSend":true,"older":false}"#
        XCTAssertEqual(try decode.decode(DMThread.self, from: Data(thread.utf8)).person?.founderBadge, true)
        let legacy = #"{"messages":[],"canSend":true,"older":false}"#
        XCTAssertNil(try decode.decode(DMThread.self, from: Data(legacy.utf8)).person?.founderBadge)
    }
}


private final class QuoteOriginalProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "quoted-original.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        let target = "00000000-0000-4000-8000-000000000002"
        let allowed = request.httpMethod == "GET" && url.path == "/api/posts/"+target
        let response = HTTPURLResponse(url: url, statusCode: allowed ? 200 : 404, httpVersion: nil, headerFields: ["Content-Type":"application/json"])!
        let payload = allowed
            ? #"{"post":{"id":"00000000-0000-4000-8000-000000000002","body":"Original post","author":{"id":"a","handle":"original","displayName":"Original"},"likeCount":0,"replyCount":0},"replies":[]}"#
            : #"{"error":"Unexpected quote target"}"#
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

extension ContractTests {
    @MainActor func testQuotedOriginalOnlyRoutesToExplicitVisibleUUIDAndFetchesOriginal() async throws {
        let decoder = JSONDecoder()
        let visible = #"{"id":"00000000-0000-4000-8000-000000000002","body":"Original post","authorHandle":"original","authorName":"Original","unavailable":false,"removed":false,"hidden":false}"#
        let quote = try decoder.decode(QuotedPost.self, from: Data(visible.utf8))
        let target = try XCTUnwrap(quote.originalNavigationID)
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [QuoteOriginalProtocol.self]
        let api = GiverAPI(base: URL(string: "https://quoted-original.example.invalid")!, configuration: config)
        let thread = try await api.thread(target)
        XCTAssertEqual(thread.post.id, target)
        XCTAssertEqual(thread.post.body, "Original post")
        for key in ["unavailable", "removed", "hidden"] {
            let redacted = visible.replacingOccurrences(of: "\"" + key + "\":false", with: "\"" + key + "\":true")
            let unknown = visible.replacingOccurrences(of: ",\"" + key + "\":false", with: "")
            XCTAssertNil(try decoder.decode(QuotedPost.self, from: Data(redacted.utf8)).originalNavigationID)
            XCTAssertNil(try decoder.decode(QuotedPost.self, from: Data(unknown.utf8)).originalNavigationID)
        }
        let malformed = visible.replacingOccurrences(of: target, with: "../api/private")
        XCTAssertNil(try decoder.decode(QuotedPost.self, from: Data(malformed.utf8)).originalNavigationID)
        let outer = #"{"id":"quote","body":"Quote","author":{"id":"b","handle":"quoting","displayName":"Quoting"},"likeCount":0,"replyCount":0,"hidden":true,"quote":"# + visible + "}"
        XCTAssertNil(try decoder.decode(Post.self, from: Data(outer.utf8)).originalQuoteNavigationID)
    }
}


private final class HeldMediaContractProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "held-media.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        let allowed = request.httpMethod == "GET" && url.path == "/api/media/00000000-0000-4000-8000-000000000008"
        let response = HTTPURLResponse(url: url, statusCode: allowed ? 200 : 404, httpVersion: nil,
            headerFields: ["Content-Type":"image/png","Cache-Control":"private, no-store"])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data([1,2,3]))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

extension ContractTests {
    @MainActor func testMediaReviewRedactionAuthorPreviewAndLegacyCompatibility() async throws {
        let uuid = "00000000-0000-4000-8000-000000000008"
        let decoder = JSONDecoder()
        let ordinary = #"{"id":"posts","body":"Text remains","author":{"id":"owner","handle":"owner","displayName":"Owner"},"likeCount":0,"replyCount":0,"mediaId":"00000000-0000-4000-8000-000000000008","mediaKind":"image","giphyId":"abc123"}"#
        let legacy = try decoder.decode(Post.self, from: Data(ordinary.utf8))
        XCTAssertEqual(legacy.permittedMediaID(viewerID: "other"), uuid)
        XCTAssertEqual(legacy.mediaReviewState, .ordinary)
        XCTAssertNil(legacy.mediaReviewState.notice)
        let pendingJSON = String(ordinary.dropLast()) + #","mediaReviewStatus":"pending"}"#
        let pending = try decoder.decode(Post.self, from: Data(pendingJSON.utf8))
        XCTAssertEqual(pending.mediaReviewState, .pending)
        XCTAssertEqual(pending.permittedMediaID(viewerID: "owner"), uuid)
        XCTAssertNil(pending.permittedMediaID(viewerID: "other"))
        XCTAssertEqual(pending.giphyId, "abc123")
        XCTAssertEqual(pending.body, "Text remains")
        let redactedJSON = pendingJSON.replacingOccurrences(of: #""mediaId":"00000000-0000-4000-8000-000000000008""#, with: #""mediaId":null"#)
        let redacted = try decoder.decode(Post.self, from: Data(redactedJSON.utf8))
        XCTAssertNil(redacted.mediaId)
        XCTAssertNil(redacted.permittedMediaID(viewerID: "owner"))
        XCTAssertNotEqual(pending.mediaAccessFingerprint, redacted.mediaAccessFingerprint)
        let rejected = try decoder.decode(Post.self, from: Data(pendingJSON.replacingOccurrences(of: "pending", with: "rejected").utf8))
        XCTAssertEqual(rejected.mediaReviewState, .rejected)
        XCTAssertNotNil(rejected.mediaReviewState.notice)
        XCTAssertNil(rejected.permittedMediaID(viewerID: "other"))
        XCTAssertEqual(rejected.permittedMediaID(viewerID: "owner"), uuid)
        let hidden = try decoder.decode(Post.self, from: Data((String(pendingJSON.dropLast()) + #","hidden":true}"#).utf8))
        XCTAssertNil(hidden.permittedMediaID(viewerID: "owner"))
        let unknown = try decoder.decode(Post.self, from: Data(pendingJSON.replacingOccurrences(of: "pending", with: "unexpected").utf8))
        XCTAssertNil(unknown.permittedMediaID(viewerID: "owner"))
        let quote = #"{"id":"00000000-0000-4000-8000-000000000002","body":"Quoted text","authorHandle":"owner","authorName":"Owner","hidden":false,"removed":false,"unavailable":false,"mediaId":"00000000-0000-4000-8000-000000000008","mediaKind":"image","mediaReviewStatus":"pending"}"#
        let quoted = try decoder.decode(QuotedPost.self, from: Data(quote.utf8))
        XCTAssertEqual(quoted.permittedPrivatePreviewID(viewerHandle: "owner"), uuid)
        XCTAssertNil(quoted.permittedPrivatePreviewID(viewerHandle: "other"))
        XCTAssertEqual(quoted.originalNavigationID, "00000000-0000-4000-8000-000000000002")
        let unavailable = try decoder.decode(QuotedPost.self, from: Data(quote.replacingOccurrences(of: #""unavailable":false"#, with: #""unavailable":true"#).utf8))
        XCTAssertNil(unavailable.permittedPrivatePreviewID(viewerHandle: "owner"))
        // The ordinary viewer has no permitted route; uploader's normal endpoint
        // still reauthorizes a private read. No staff bypass or production data.
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [HeldMediaContractProtocol.self]
        let api = GiverAPI(base: URL(string: "https://held-media.example.invalid")!, configuration: config)
        let allowed = try XCTUnwrap(pending.permittedMediaID(viewerID: "owner"))
        let bytes = try await api.imageData(path: "/api/media/"+allowed)
        XCTAssertEqual(bytes, Data([1,2,3]))
    }
}


private final class AlertActorProfileProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { request.url?.host == "alert-actor.example.invalid" }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        guard let url = request.url else { return }
        let allowed = request.httpMethod == "GET" && url.path == "/api/users/visibleactor"
        let response = HTTPURLResponse(url: url, statusCode: allowed ? 200 : 404, httpVersion: nil, headerFields: ["Content-Type":"application/json"])!
        let payload = allowed
            ? #"{"profile":{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor","displayName":"Actor","bio":"","canView":true},"posts":[]}"#
            : #"{"error":"Account not found."}"#
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(payload.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

extension ContractTests {
    @MainActor func testNotificationActorSeparateFromConversationAndCurrentProfileAccess() async throws {
        let d = JSONDecoder()
        let raw = #"{"id":"alert","kind":"reaction","reaction":"like","postId":"00000000-0000-4000-8000-000000000001","handle":"visibleactor","displayName":"Actor","createdAt":"now","unread":true,"actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor","displayName":"Actor"}}"#
        let alert = try d.decode(AlertEntry.self, from: Data(raw.utf8))
        let actor = try XCTUnwrap(alert.authorizedActor)
        XCTAssertEqual(actor.handle, "visibleactor")
        XCTAssertEqual(alert.action, "liked your post")
        XCTAssertEqual(alert.conversationID, "00000000-0000-4000-8000-000000000001")
        let config = URLSessionConfiguration.ephemeral
        config.protocolClasses = [AlertActorProfileProtocol.self]
        let api = GiverAPI(base: URL(string:"https://alert-actor.example.invalid")!, configuration: config)
        let profile = try await api.profile(actor.handle)
        XCTAssertTrue(profile.profile.authorizesAlertActor(actor))
        let privateProfile = #"{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor","displayName":"Actor","bio":"","canView":false}"#
        XCTAssertFalse(try d.decode(Profile.self, from: Data(privateProfile.utf8)).authorizesAlertActor(actor))
        let reused = privateProfile.replacingOccurrences(of:"false",with:"true").replacingOccurrences(of:actor.id,with:"00000000-0000-4000-8000-000000000006")
        XCTAssertFalse(try d.decode(Profile.self, from: Data(reused.utf8)).authorizesAlertActor(actor))
        let legacy = #"{"id":"alert","kind":"reaction","postId":"00000000-0000-4000-8000-000000000001","handle":"visibleactor","displayName":"Actor","createdAt":"now","unread":true}"#
        XCTAssertNil(try d.decode(AlertEntry.self, from: Data(legacy.utf8)).authorizedActor)
        let redacted = #"{"id":"opaque","kind":"reaction","postId":"00000000-0000-4000-8000-000000000001","createdAt":"now","actorProfile":null}"#
        let anon = try d.decode(AlertEntry.self, from: Data(redacted.utf8))
        XCTAssertNil(anon.authorizedActor)
        XCTAssertEqual(anon.displayName,"A member")
        XCTAssertNotNil(anon.conversationID)
        let incomplete = String(legacy.dropLast()) + #","actorProfile":{"handle":"visibleactor"}}"#
        XCTAssertNil(try d.decode(AlertEntry.self, from: Data(incomplete.utf8)).authorizedActor)
        let mismatch = raw.replacingOccurrences(of: #""actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"visibleactor""#, with: #""actorProfile":{"id":"00000000-0000-4000-8000-000000000005","handle":"otheractor""#)
        XCTAssertNil(try d.decode(AlertEntry.self, from: Data(mismatch.utf8)).authorizedActor)
    }
}

extension ContractTests {
    func testExpandedReactionsDecodeNewOldAndUnknownValues() throws {
        XCTAssertEqual(PostReaction.allCases.map(\.rawValue), ["like","love","laugh","wow","sad","cheer","angry","skull"])
        XCTAssertEqual(PostReaction.angry.emoji,"😡")
        XCTAssertEqual(PostReaction.skull.emoji,"💀")
        let base = ["id":"p","body":"synthetic","author":["id":"a","handle":"tester","displayName":"Test"],"replyCount":0,"likeCount":7] as [String:Any]
        func decode(_ extra: [String:Any]) throws -> PostReactionSnapshot {
            try JSONDecoder().decode(Post.self,from:JSONSerialization.data(withJSONObject:base.merging(extra){_,new in new})).reactionSnapshot
        }
        let new = try decode(["reaction":"angry","reactionCounts":["angry":1,"skull":2,"future":4]])
        XCTAssertEqual(new.total,7); XCTAssertEqual(new.emoji,"😡"); XCTAssertTrue(new.accessibilityLabel.contains("selected"))
        XCTAssertEqual(new.menuLabel(.angry),"😡 Angry · 1 (selected)"); XCTAssertNil(new.toggled(.angry)); XCTAssertEqual(new.toggled(.skull),"skull")
        let legacy = try decode(["reaction":"love"])
        XCTAssertNil(legacy.counts); XCTAssertEqual(legacy.total,7); XCTAssertEqual(legacy.menuLabel(.love),"❤️ Love (selected)")
        let unknown = try decode(["reaction":"future","reactionCounts":["future":7]])
        XCTAssertNil(unknown.known); XCTAssertEqual(unknown.emoji,"•"); XCTAssertEqual(unknown.total,7)
        let none = try decode([:]); XCTAssertNil(none.selection); XCTAssertEqual(none.emoji,"👍")
    }
}
