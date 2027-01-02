import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

enum GiverVideoLimits {
    static let maxDurationSeconds = 60
    static let maxUploadBytes = 20 * 1024 * 1024
}

// Shared Foundation-only import policy, compiled by both the iOS app and
// GiverCore's independent Swift package. The server still validates animation,
// dimensions, time, decoded bytes, storage, review and visibility.
struct NativeComposerGIFDraft: Equatable {
    static let maxBytes = 4 * 1024 * 1024
    let data: Data
    var rights = false
    var uploadedID: String?
    static func acceptsOriginal(_ data: Data) -> Bool {
        data.count <= maxBytes && hasGIFHeader(data)
    }
    static func hasGIFHeader(_ data: Data) -> Bool {
        let header = Data(data.prefix(6))
        return header == Data("GIF87a".utf8) || header == Data("GIF89a".utf8)
    }
}

struct Member: Decodable, Identifiable {
    let id, handle, displayName: String
    let avatarColor, avatarUrl, followStatus, province, replyPolicy, dmPolicy, warningNote, role: String?
    let isAdmin: Bool?
    var visibility: String? = nil
    var mentionPolicy: String? = nil
    var hideFollowLists: Bool? = nil
    var searchIndexable: Bool? = nil
    let founderBadge: Bool?
    let agePolicy: AgePolicyState?
    var canModerate: Bool { role == "moderator" || isAdmin == true }
}
struct OwnPrivacyPreferences: Codable, Equatable, Sendable {
    var visibility, mentionPolicy, replyPolicy, dmPolicy: String
    var hideFollowLists, searchIndexable: Bool
    init?(member: Member) {
        guard let visibility = member.visibility, let mention = member.mentionPolicy,
              let reply = member.replyPolicy, let dm = member.dmPolicy,
              let hide = member.hideFollowLists, let index = member.searchIndexable else { return nil }
        self.visibility = visibility; mentionPolicy = mention; replyPolicy = reply; dmPolicy = dm
        hideFollowLists = hide; searchIndexable = index
        guard valid else { return nil }
    }
    var valid: Bool {
        ["public","approved"].contains(visibility) &&
        ["everyone","following","mentioned"].contains(mentionPolicy) &&
        ["everyone","following","mentioned"].contains(replyPolicy) &&
        ["everyone","following","off"].contains(dmPolicy)
    }
    struct Patch: Encodable {
        let visibility, mentionPolicy, replyPolicy, dmPolicy: String?
        let hideFollowLists, searchIndexable: Bool?
        init(before: OwnPrivacyPreferences, after: OwnPrivacyPreferences) {
            visibility = before.visibility == after.visibility ? nil : after.visibility
            mentionPolicy = before.mentionPolicy == after.mentionPolicy ? nil : after.mentionPolicy
            replyPolicy = before.replyPolicy == after.replyPolicy ? nil : after.replyPolicy
            dmPolicy = before.dmPolicy == after.dmPolicy ? nil : after.dmPolicy
            hideFollowLists = before.hideFollowLists == after.hideFollowLists ? nil : after.hideFollowLists
            searchIndexable = before.searchIndexable == after.searchIndexable ? nil : after.searchIndexable
        }
    }
}
struct PendingFollowRequest: Decodable, Identifiable, Sendable {
    let handle, displayName: String
    let avatarColor, avatarUrl: String?
    var id: String { handle }
}
private struct PendingFollowRequests: Decodable, Sendable { let requests: [PendingFollowRequest] }
struct MutedKeyword: Decodable, Identifiable, Sendable { let id, phrase: String }
private struct MutedKeywords: Decodable, Sendable { let keywords: [MutedKeyword] }
struct Viewer: Decodable { let user: Member?; let csrf: String }
struct SignupInput: Encodable {
    let handle, displayName, email, password: String
    let eligibility: String?
    init(handle: String, displayName: String, email: String, password: String, eligibility: String? = nil) {
        self.handle = handle; self.displayName = displayName; self.email = email; self.password = password; self.eligibility = eligibility
    }
}
enum AgeAccess: String, Decodable, Sendable, Equatable { case normal, declare, ineligible }
struct AgePolicyState: Decodable, Sendable, Equatable {
    let enabled: Bool
    let access: AgeAccess
    let canRedeclare: Bool
    var restricted: Bool { access != .normal }
}
struct AgePolicyAvailability: Decodable, Sendable { let enabled: Bool; let signupPaused: Bool? }
struct AgeDeclarationInput: Encodable { let eligibility: String }
struct AgeDeclarationResponse: Decodable, Sendable { let agePolicy: AgePolicyState }
struct NewRecoveryCodes: Decodable, Sendable { let recoveryCodes: [String] }
struct ResetPasswordInput: Encodable {
    let login, recoveryCode, password: String
}
struct SignupResult: Decodable {
    let user: Member
    let recoveryCodes: [String]
}
struct RecoveryResult: Decodable {
    let ok: Bool
    let message: String
}
struct Profile: Decodable {
    let id: String?
    let displayName, handle, bio: String
    let canView: Bool
    let followers, following: Int?
    let avatarUrl, avatarColor, followStatus, province: String?
    let muted: Bool?
    let founderBadge: Bool?
    let radar: Bool?
    let pinning: Bool?
    let pinnedPostId: String?
    func isEditableBy(_ viewer: Member?, selectedMemberID: String) -> Bool {
        guard let viewer else { return false }
        return canView && id == viewer.id && selectedMemberID == viewer.id && handle == viewer.handle && viewer.agePolicy?.restricted != true
    }
    func authorizesAlertActor(_ actor: Member) -> Bool {
        canView && id == actor.id && handle == actor.handle
    }
}
struct ProfileResponse: Decodable { let profile: Profile; let posts: [Post] }

// Keep the profile editor payload separate from account/privacy settings.
// Limits match the server's UTF-16 string bounds.
struct ProfileDetailsInput: Encodable, Equatable {
    var displayName, bio, location: String
    func normalized() -> ProfileDetailsInput {
        func clean(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }
        return .init(displayName: clean(displayName), bio: clean(bio), location: clean(location))
    }
    var problem: String? {
        let value = normalized()
        if !(2...50).contains(value.displayName.utf16.count) { return "Enter a display name of 2–50 characters." }
        if value.bio.utf16.count > 160 { return "Bio must be 160 characters or fewer." }
        if !value.location.isEmpty && (value.location.utf16.count > 40 ||
            value.location.range(of: #"^[\p{L}\p{N}][\p{L}\p{N} .,'’-]{0,39}$"#, options: .regularExpression) == nil) {
            return "Use a short city, region, or country name."
        }
        return nil
    }
}
struct ProfileAvatarReceipt: Decodable {
    let avatarId, avatarUrl: String?
    let metadataStripped: Bool?
    let ok: Bool?
}

enum FollowListDirection: String, CaseIterable, Identifiable, Sendable {
    case following, followers
    var id: String { rawValue }
    var title: String { self == .following ? "Crew" : "Crowd" }
    var emptyMessage: String { self == .following ? "No visible accounts followed yet." : "No visible followers yet." }
}
struct FollowListResponse: Decodable { let members: [Member]; let page: Int; let hasNext: Bool }
struct Feed: Decodable { let posts: [Post] }
enum NewsRegion: String, CaseIterable, Identifiable, Sendable {
    case canada, world
    var id: String { rawValue }
    var label: String { self == .canada ? "🇨🇦 Canada" : "🌎 World" }
}
struct NewsArticle: Decodable, Identifiable, Sendable {
    let title, source, url, publishedAt: String
    var id: String { url }
    var externalURL: URL? {
        guard let parts = URLComponents(string: url), parts.scheme == "https",
              parts.user == nil, parts.password == nil, parts.port == nil,
              parts.query == nil, parts.fragment == nil,
              let host = parts.host?.lowercased(), parts.path.count >= 10, let target = parts.url else { return nil }
        let normalized = host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
        let allowed = ["cbc.ca","ctvnews.ca","globalnews.ca","thestar.com","theglobeandmail.com","citynews.ca","nationalpost.com","cp24.com","tsn.ca","reuters.com","apnews.com","bbc.com","bbc.co.uk","france24.com","dw.com","aljazeera.com","theguardian.com","abc.net.au","thehindu.com","canberratimes.com.au"]
        guard allowed.contains(normalized),
              parts.path.range(of: "(?:^|/)(?:redirect|out|login|signin|signup|account|search|auth|oauth)(?:/|$)", options: [.regularExpression,.caseInsensitive]) == nil else { return nil }
        return target
    }
}
struct NewsStory: Decodable, Sendable { let articles: [NewsArticle]; let outletCount: Int }
struct TrendingNewsResponse: Decodable, Sendable { let stories: [NewsStory]; let updatedAt: String?; let stale, unavailable: Bool }
struct Cabin: Decodable, Identifiable {
    let id, name, description, icon: String
    let joined: Bool
    static func validID(_ id: String) -> Bool {
        id.count <= 48 && id.range(of: "^[a-z0-9]+(?:-[a-z0-9]+)*$", options: .regularExpression) != nil
    }
}
struct CabinDirectoryResponse: Decodable { let cabins: [Cabin] }
struct CabinFeedResponse: Decodable { let cabin: Cabin; let posts: [Post] }
struct CabinMembershipResponse: Decodable { let cabin: Cabin }
/// Only reconstruct the official Apple single-track iframe from the same
/// canonical public song or album-track link accepted by the website.
struct AppleMusicEmbed: Equatable, Sendable {
    let source: URL
    let frame: URL
    init?(_ raw: String) {
        guard raw.utf16.count <= 500, let parts=URLComponents(string:raw),
              parts.scheme?.lowercased() == "https", parts.host?.lowercased() == "music.apple.com",
              parts.user == nil,parts.password == nil,parts.port == nil,parts.fragment == nil,
              !(parts.percentEncodedHost?.contains("%") ?? true), let source=parts.url else{return nil}
        let path=parts.percentEncodedPath
        let pattern = #"^/([a-z]{2})/(song|album)/((?:[A-Za-z0-9._-]|%[0-9A-Fa-f]{2}){1,150})/([0-9]{4,20})$"#
        guard let expression=try? NSRegularExpression(pattern:pattern),
              let match=expression.firstMatch(in:path,range:NSRange(path.startIndex...,in:path)),
              match.range.length == (path as NSString).length,
              let typeRange=Range(match.range(at:2),in:path),let slugRange=Range(match.range(at:3),in:path),
              let slug=String(path[slugRange]).removingPercentEncoding,!slug.isEmpty,slug != ".",slug != "..",
              !slug.unicodeScalars.contains(where:{"/\\?#%".unicodeScalars.contains($0) || $0.value < 32 || $0.value == 127}) else{return nil}
        let type=String(path[typeRange]),entries=parts.queryItems ?? []
        var embed=URLComponents()
        embed.scheme="https"; embed.host="embed.music.apple.com"; embed.percentEncodedPath=path
        if type == "song" { guard entries.isEmpty else{return nil} }
        else {
            guard entries.count == 1,entries[0].name == "i",let track=entries[0].value,
                  track.range(of:"^[0-9]{4,20}$",options:.regularExpression) != nil else{return nil}
            embed.queryItems=[.init(name:"i",value:track)]
        }
        guard let frame=embed.url else{return nil}
        self.source=source; self.frame=frame
    }
    static let shellURL=URL(string:"https://joingiver.ca/native-jukebox-player")!
    var playerHTML:String {
        let src=frame.absoluteString.replacingOccurrences(of:"&",with:"&amp;")
        return """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        <meta name="referrer" content="no-referrer">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src https://embed.music.apple.com; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
        <style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block;background:transparent}</style>
        </head><body><iframe title="Apple Music embedded player" src="\(src)" referrerpolicy="no-referrer"
        sandbox="allow-scripts allow-same-origin allow-forms" allow="encrypted-media; autoplay 'none'"></iframe></body></html>
        """
    }
    func allowsChildNavigation(_ url:URL)->Bool {
        if url.absoluteString == "about:blank" {return true}
        guard let parts=URLComponents(url:url,resolvingAgainstBaseURL:false),parts.scheme == "https",parts.host == "embed.music.apple.com",parts.user == nil,parts.password == nil,parts.port == nil,parts.fragment == nil else{return false}
        return url.absoluteString == frame.absoluteString
    }
}
enum JukeboxPresenceAction:String,Encodable,Sendable,Equatable {case heartbeat,leave}
struct JukeboxPresenceInput:Encodable,Sendable {
    let tabId:String
    let sequence:Int
    let action:JukeboxPresenceAction
    var valid:Bool {
        tabId.range(of:"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89aAbB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$",options:.regularExpression) != nil &&
        sequence > 0 && sequence <= 9_007_199_254_740_991
    }
}
struct JukeboxPresenceReceipt:Decodable,Sendable {let activeCount:Int}
struct JukeboxTrack: Decodable, Identifiable {
    let title, artist, link, provider, startsAt, endsAt: String
    let post: Post
    var id: String { post.id }
    static func authorizedLink(_ link: String) -> URL? {
        guard let parts = URLComponents(string:link), parts.scheme == "https",
              parts.user == nil, parts.password == nil, parts.port == nil,
              let host = parts.host?.lowercased(), let url = parts.url else { return nil }
        let providers = ["www.youtube.com","open.spotify.com","soundcloud.com","music.apple.com"]
        guard providers.contains(host) || host.range(of:"^[a-z0-9-]+\\.bandcamp\\.com$",options:.regularExpression) != nil else { return nil }
        return url
    }
    var externalURL: URL? {
        guard let url=Self.authorizedLink(link) else{return nil}
        return NativeProviderHandoff.linkDestination(url)
    }
    var validDiscussionTrack:Bool {
        UUID(uuidString:post.id) != nil && post.cabinId == "music" && post.replyToId == nil && post.hidden != true && post.removed != true
    }
    var appleEmbed:AppleMusicEmbed? {
        guard provider == "Apple Music",validDiscussionTrack else{return nil}
        return AppleMusicEmbed(link)
    }
    var appleKey:String { post.id + "|" + link }
}
enum JukeboxDiscussionPolicy {
    static func matchesTrack(_ post:Post,id:String)->Bool {
        post.id == id && post.cabinId == "music" && post.replyToId == nil && post.hidden != true && post.removed != true
    }
    static func directReplies(_ replies:[Post],id:String)->[Post] {
        replies.filter{$0.replyToId == id && $0.cabinId == "music" && $0.removed != true}
    }
}
struct JukeboxResponse: Decodable { let cabin: Cabin; let tracks: [JukeboxTrack]; let serverTime: String }
enum MediaReviewState: Equatable {
    case ordinary, pending, rejected, unavailable
    init(_ status: String?) {
        switch status {
        case nil, "approved": self = .ordinary
        case "pending": self = .pending
        case "rejected": self = .rejected
        default: self = .unavailable // don't reveal future or unknown held states
        }
    }
    var isHeld: Bool { self == .pending || self == .rejected }
    var notice: String? {
        switch self {
        case .ordinary: return nil
        case .pending: return "Attachment awaiting safety review."
        case .rejected: return "Attachment not approved for sharing."
        case .unavailable: return "Attachment unavailable."
        }
    }
    func permittedPhotos(_ ids:[String]?,isOwner:Bool) -> [String]? {
        guard let ids,(1...4).contains(ids.count),Set(ids.map{$0.lowercased()}).count == ids.count,
              ids.allSatisfy({UUID(uuidString:$0) != nil}) else { return nil }
        switch self {
        case .ordinary:return ids
        case .pending,.rejected:return isOwner ? ids : nil
        case .unavailable:return nil
        }
    }
    func permittedID(_ id: String?, isOwner: Bool) -> String? {
        guard let id, UUID(uuidString: id) != nil else { return nil }
        switch self {
        case .ordinary: return id
        case .pending, .rejected: return isOwner ? id : nil
        case .unavailable: return nil
        }
    }
}
enum PostReaction: String, CaseIterable {
    case like, love, laugh, wow, sad, cheer, angry, skull
    var title: String { rawValue.capitalized }
    var emoji: String {
        switch self {
        case .like: return "👍"
        case .love: return "❤️"
        case .laugh: return "😂"
        case .wow: return "😮"
        case .sad: return "😢"
        case .cheer: return "🙌"
        case .angry: return "😡"
        case .skull: return "💀"
        }
    }
}
struct PostReactionSnapshot: Equatable {
    let selection: String?
    let total: Int
    let counts: [String: Int]?
    var known: PostReaction? { selection.flatMap(PostReaction.init(rawValue:)) }
    var emoji: String { known?.emoji ?? (selection == nil ? "👍" : "•") }
    var title: String { known?.title ?? (selection == nil ? "Like" : "Other reaction") }
    var accessibilityLabel: String { "\(title), \(max(0,total)) total reactions" + (selection == nil ? "" : ", selected") }
    func menuLabel(_ choice: PostReaction) -> String {
        let count = counts.map { " · \(max(0,$0[choice.rawValue] ?? 0))" } ?? ""
        return choice.emoji + " " + choice.title + count + (selection == choice.rawValue ? " (selected)" : "")
    }
    func toggled(_ choice: PostReaction) -> String? { selection == choice.rawValue ? nil : choice.rawValue }
}
// First-party community attachments are not GIPHY IDs or ordinary media.
enum CommunityAssetKind: String, CaseIterable, Hashable, Sendable {
    case gif, meme
    var label: String { self == .gif ? "GIF" : "meme" }
    var maximumDimension: Int { self == .gif ? 320 : 640 }
}
struct CommunityPostAsset: Decodable, Equatable, Sendable {
    let id, title, status: String
    let width, height: Int
    let uploadedBy, kind: String?
    func valid(for type: CommunityAssetKind) -> Bool {
        UUID(uuidString:id) != nil && (status == "approved" || status == "pending") &&
        (1...type.maximumDimension).contains(width) && (1...type.maximumDimension).contains(height) &&
        (type == .gif ? (kind == nil || kind == "gif") : kind == "meme")
    }
    var fingerprint: [String?] { [id,title,status,String(width),String(height),uploadedBy,kind] }
}
// The search endpoint returns approved, publicly listed assets only, with
// no review status or original bytes. Do not treat general own-library rows
// or user-supplied URLs as selectable search results.
struct CommunityBrowseAttachment: Equatable, Sendable, Identifiable {
    let asset: CommunityPostAsset
    let kind: CommunityAssetKind
    let accountID:String
    var id: String { asset.id }
    var valid: Bool { UUID(uuidString:accountID) != nil && asset.status == "approved" && asset.valid(for:kind) }
    func authorizedPath(base: URL) -> URL? {
        guard valid else { return nil }
        var parts=URLComponents(url:base,resolvingAgainstBaseURL:false)
        parts?.path="/api/community-gifs/" + asset.id
        parts?.queryItems=[.init(name:"browse",value:"1"),.init(name:"kind",value:kind.rawValue)]
        return parts?.url
    }
}
private struct CommunitySearchItem: Decodable, Sendable {
    let id, title: String
    let width, height: Int
    let uploadedBy, kind, status: String?
    func approved(for requested:CommunityAssetKind,accountID:String) -> CommunityBrowseAttachment? {
        // v96's search response omits status. An explicitly non-approved
        // future status must fail closed rather than being normalized.
        guard status == nil || status == "approved", !title.isEmpty,
              title.unicodeScalars.count <= 45,
              uploadedBy == nil || uploadedBy?.range(of:"^[a-z0-9._]{3,20}$",options:.regularExpression) != nil else { return nil }
        let asset=CommunityPostAsset(id:id,title:title,status:"approved",width:width,height:height,uploadedBy:uploadedBy,kind:kind)
        let result=CommunityBrowseAttachment(asset:asset,kind:requested,accountID:accountID)
        return result.valid ? result : nil
    }
}
struct CommunityPostAttachment: Equatable, Sendable {
    let asset: CommunityPostAsset
    let kind: CommunityAssetKind
    let postID: String
    var approved: Bool { asset.status == "approved" }
    static func permitted(gif:CommunityPostAsset?,meme:CommunityPostAsset?,postID:String,isOwner:Bool) -> Self? {
        guard UUID(uuidString:postID) != nil else { return nil }
        let candidate: (CommunityPostAsset,CommunityAssetKind)
        switch (gif,meme) {
        case (let asset?,nil): candidate=(asset,.gif)
        case (nil,let asset?): candidate=(asset,.meme)
        default: return nil
        }
        guard candidate.0.valid(for:candidate.1), candidate.0.status == "approved" || isOwner else { return nil }
        return Self(asset:candidate.0,kind:candidate.1,postID:postID)
    }
    func authorizedPath(base:URL) -> URL? {
        guard UUID(uuidString:postID) != nil, asset.valid(for:kind) else { return nil }
        var parts=URLComponents(url:base,resolvingAgainstBaseURL:false)
        parts?.path="/api/community-gifs/" + asset.id
        parts?.queryItems=[.init(name:"post",value:postID),.init(name:"kind",value:kind.rawValue)]
        return parts?.url
    }
    // The authenticated endpoint serves normalized WebP (not original GIF bytes).
    static func validBytes(_ data:Data) -> Bool {
        data.count >= 12 && data.count <= 256 * 1024 &&
        data.prefix(4).elementsEqual("RIFF".utf8) && data.dropFirst(8).prefix(4).elementsEqual("WEBP".utf8)
    }
}
struct Post: Decodable, Identifiable {
    let id, body: String
    let author: Member
    let giphyId, mediaId, boostedBy: String?
    let communityGif, communityMeme: CommunityPostAsset?
    let cabinId, cabinName: String?
    let photoIds: [String]?
    let mediaReviewStatus: String?
    let likeCount, replyCount: Int
    let reactionCounts: [String:Int]?
    let createdAt, mediaKind, reaction, province, replyToId: String?
    var reactionSnapshot: PostReactionSnapshot { .init(selection:reaction,total:likeCount,counts:reactionCounts) }
    // A permalink is an opaque canonical post ID, never text, provider URL,
    // account details, session token or a grant of access. Server /p/:id
    // independently requires the recipient's current authorized session.
    var canonicalPermalink: String? {
        guard hidden == false, removed == false, let piiFlags, piiFlags.isEmpty,
              mediaReviewState == .ordinary, let uuid = UUID(uuidString:id) else { return nil }
        return "https://joingiver.ca/p/" + uuid.uuidString.lowercased()
    }
    let editedAt, editUntil: String?
    func canRepairPublicLink(viewerID: String) -> Bool {
        viewerID == author.id && hidden != true && removed != true && UUID(uuidString:id) != nil &&
        PublicShareProtection.inspect(body).text.contains(PublicShareProtection.placeholder)
    }
    func canEdit(viewerID: String, now: Date = Date()) -> Bool {
        guard viewerID == author.id, hidden != true, removed != true, let deadline = parsePostDate(editUntil) else { return false }
        return deadline > now
    }
    let boostCount, viewCount: Int?
    let boosted, bookmarked, hidden, removed: Bool?
    let piiFlags: [String]?
    let contextNote: ContextNote?
    let canSuggestNote: Bool?
    let quote: QuotedPost?
    var mediaReviewState: MediaReviewState { MediaReviewState(mediaReviewStatus) }
    // Screen refresh must revoke any previously displayed attachment if the server redacts it.
    var mediaAccessFingerprint: [String?] {
        let textPolicy: [String?] = [body, piiFlags?.sorted().joined(separator:","), quote?.body]
        let mediaPolicy:[String?] = [editedAt, quote?.editedAt, mediaId, mediaKind, mediaReviewStatus, hidden.map { String($0) }, removed.map { String($0) },
         quote?.id, quote?.mediaId, quote?.mediaKind, quote?.mediaReviewStatus,
         quote?.unavailable.map { String($0) }, quote?.hidden.map { String($0) }, quote?.removed.map { String($0) },
         photoIds?.joined(separator: ","), quote?.photoIds?.joined(separator: ",")]
        let ownCommunity = (communityGif?.fingerprint ?? []) + (communityMeme?.fingerprint ?? [])
        let quotedCommunity = (quote?.communityGif?.fingerprint ?? []) + (quote?.communityMeme?.fingerprint ?? [])
        return textPolicy + mediaPolicy + ownCommunity + quotedCommunity
    }
    func permittedCommunityAttachment(viewerID:String) -> CommunityPostAttachment? {
        guard hidden == false, removed == false else { return nil }
        return .permitted(gif:communityGif,meme:communityMeme,postID:id,isOwner:author.id == viewerID)
    }
    func permittedPhotoIDs(viewerID:String) -> [String]? {
        guard removed != true,hidden != true else { return nil }
        return mediaReviewState.permittedPhotos(photoIds,isOwner:author.id == viewerID)
    }
    func permittedMediaID(viewerID: String) -> String? {
        guard removed != true, hidden != true else { return nil }
        return mediaReviewState.permittedID(mediaId, isOwner: author.id == viewerID)
    }
    var originalQuoteNavigationID: String? {
        guard removed != true, hidden != true else { return nil }
        return quote?.originalNavigationID
    }

}
struct QuotedPost: Decodable {
    let id, body, authorHandle, authorName: String
    let editedAt: String?
    let unavailable, removed, hidden: Bool?
    let cabinId, cabinName: String?
    let authorFounderBadge: Bool?
    let mediaId, mediaKind, mediaReviewStatus: String?
    let communityGif, communityMeme: CommunityPostAsset?
    let photoIds: [String]?
    func permittedCommunityAttachment(viewerHandle:String) -> CommunityPostAttachment? {
        guard originalNavigationID != nil else { return nil }
        return .permitted(gif:communityGif,meme:communityMeme,postID:id,isOwner:authorHandle == viewerHandle)
    }
    var mediaReviewState: MediaReviewState { MediaReviewState(mediaReviewStatus) }
    func permittedPhotoIDs(viewerHandle:String) -> [String]? {
        guard originalNavigationID != nil else { return nil }
        return mediaReviewState.permittedPhotos(photoIds,isOwner:authorHandle == viewerHandle)
    }
    func permittedPrivatePreviewID(viewerHandle: String) -> String? {
        guard originalNavigationID != nil, mediaReviewState.isHeld else { return nil }
        // The server returns a held ID only to its uploader. This extra exact
        // owner check never grants access; media delivery reauthorizes each read.
        return mediaReviewState.permittedID(mediaId, isOwner: authorHandle == viewerHandle)
    }
    // Require explicit visible flags. A legacy or redacted quote never supplies a route.
    var originalNavigationID: String? {
        guard unavailable == false, removed == false, hidden == false,
              UUID(uuidString: id) != nil else { return nil }
        return id
    }
}
struct ContextNote: Decodable { let body, sourceUrl: String? }
/// Ordered, server-authorized photo IDs for one visible post or quote.
/// Never invent adjacent IDs, wrap past bounds or combine different posts.
struct PhotoGallerySelection: Equatable, Sendable {
    let ids: [String]
    private(set) var index: Int
    init?(ids: [String], index: Int) {
        guard (2...4).contains(ids.count), ids.indices.contains(index),
              Set(ids.map { $0.lowercased() }).count == ids.count,
              ids.allSatisfy({UUID(uuidString:$0) != nil}) else { return nil }
        self.ids = ids; self.index = index
    }
    var currentID: String { ids[index] }
    var canGoPrevious: Bool { index > 0 }
    var canGoNext: Bool { index + 1 < ids.count }
    @discardableResult mutating func move(by direction: Int) -> Bool {
        guard direction == -1 || direction == 1, ids.indices.contains(index + direction) else { return false }
        index += direction; return true
    }
}
struct PostResponse: Decodable { let post: Post }
struct PublicLinkRepairPreview: Decodable {
    let url, ticket: String
    var verifiedURL: URL? {
        PublicShareProtection.verifiedCanonical(url,provider:.facebook) ??
        PublicShareProtection.verifiedCanonical(url,provider:.tiktok)
    }
    var validTicket: Bool {
        ticket.utf8.count == 43 && ticket.utf8.allSatisfy { (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95 }
    }
}
struct ThreadResponse: Decodable { let post: Post; let parent: Post?; let replies: [Post] }
struct FollowResponse: Decodable { let status: String? }
struct MuteResponse: Decodable { let muted: Bool }
struct SearchResponse: Decodable { let people: [Member]; let posts: [Post] }
struct CanadianTopic: Decodable, Identifiable {
    let tag: String
    var id: String { tag }
}
struct CanadianDiscoveryResponse: Decodable {
    let tags: [CanadianTopic]
    let people: [Member]
}
struct AlertEntry: Decodable, Identifiable {
    let id, kind, handle, displayName, createdAt: String
    let postId: String?
    let avatarUrl, avatarColor, reaction: String?
    var unread: Bool
    let readToken, moderationType: String?
    let founderBadge: Bool?
    private let actorProfile: Member?
    private let actorFollowSupported: Bool
    private enum ActorKeys: String, CodingKey { case followStatus }
    enum CodingKeys: String, CodingKey {
        case id, kind, postId, handle, displayName, createdAt, avatarUrl, avatarColor, reaction, unread, founderBadge, actorProfile, readToken, moderationType
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        kind = try c.decode(String.self, forKey: .kind)
        postId = try c.decodeIfPresent(String.self, forKey: .postId)
        createdAt = try c.decode(String.self, forKey: .createdAt)
        unread = try c.decodeIfPresent(Bool.self, forKey: .unread) ?? false
        readToken = try c.decodeIfPresent(String.self, forKey: .readToken)
        moderationType = try c.decodeIfPresent(String.self, forKey: .moderationType)
        handle = try c.decodeIfPresent(String.self, forKey: .handle) ?? ""
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName) ?? "A member"
        avatarUrl = try c.decodeIfPresent(String.self, forKey: .avatarUrl)
        avatarColor = try c.decodeIfPresent(String.self, forKey: .avatarColor)
        reaction = try c.decodeIfPresent(String.self, forKey: .reaction)
        founderBadge = try c.decodeIfPresent(Bool.self, forKey: .founderBadge)
        actorProfile = try? c.decode(Member.self, forKey: .actorProfile)
        actorFollowSupported = (try? c.nestedContainer(keyedBy: ActorKeys.self, forKey: .actorProfile).contains(.followStatus)) ?? false
    }
    var authorizedActor: Member? {
        guard kind != "approval", kind != "review_needed", let actorProfile, actorProfile.handle == handle,
              actorProfile.handle.range(of: "^[a-z0-9._]{3,20}$", options: .regularExpression) != nil,
              UUID(uuidString: actorProfile.id) != nil else { return nil }
        return actorProfile
    }
    var followActor: Member? { actorFollowSupported ? authorizedActor : nil }
    var conversationID: String? {
        guard kind != "follower", kind != "approval", kind != "review_needed", let postId, UUID(uuidString: postId) != nil else { return nil }
        return postId
    }
    var followerDestination: Member? { kind == "follower" ? authorizedActor : nil }
    private var moderationLabel: String {
        switch moderationType { case "gif": return "GIF"; case "meme": return "meme"; case "context_note": return "Context Note"; default:return "submission" }
    }
    var moderationPath: String? {
        guard kind == "approval" || kind == "review_needed" else { return nil }
        if moderationType == "context_note" { return kind == "approval" ? "/safety" : "/context-review" }
        guard let moderationType, moderationType == "gif" || moderationType == "meme" else { return nil }
        return kind == "approval" ? "/community-gifs?kind=" + moderationType + "&mine=1" : "/moderation/community-gifs?kind=" + moderationType
    }
    var validReadToken: String? {
        guard unread, let readToken, readToken.range(of: "^[0-9a-f]{64}$", options: .regularExpression) != nil else { return nil }
        return readToken
    }
    var action: String {
        switch kind {
        case "reply": return "replied to your post"
        case "mention": return "mentioned you"
        case "boost": return "boosted your post"
        case "follower": return "followed you"
        case "radar": return "posted · On my radar"
        case "approval": return "Your " + moderationLabel + " was approved"
        case "review_needed": return "A " + moderationLabel + " needs review"
        case "reaction":
            if reaction == "like" { return "liked your post" }
            if let value = reaction.flatMap(PostReaction.init(rawValue:)), value == .angry || value == .skull { return "reacted to your post " + value.emoji }
            return "reacted to your post"
        default: return "reacted to your post"
        }
    }
}
struct AlertInbox: Decodable { let items: [AlertEntry]; let through: String }
struct AlertCount: Decodable { let unread: Int }
struct PushPreferences: Codable, Equatable, Sendable {
    var dm, reply, follower: Bool
    var radar: Bool? = nil
    static let off = PushPreferences(dm: false, reply: false, follower: false)
    var enabled: Bool { dm || reply || follower || radar == true }
}
struct PushStatus: Decodable, Sendable { let available: Bool; let environment: String?; let preferences: PushPreferences }
struct PushRegistration: Encodable {
    let memberId, environment: String
    let token: String?
    let dm, reply, follower: Bool
    var radar: Bool? = nil
}
struct DMCount: Decodable { let unreadConversations: Int }
struct DMEntry: Decodable, Identifiable {
    let handle, displayName, updatedAt: String
    let avatarUrl, avatarColor: String?
    let unread: Bool
    let founderBadge: Bool?
    var id: String { handle }
}
struct DMInbox: Decodable { let conversations: [DMEntry] }
struct DMMessage: Decodable, Identifiable { let id, body, createdAt: String; let outgoing: Bool; let unread: Bool? }
struct DMPeer: Decodable { let handle, displayName: String; let founderBadge: Bool? }
struct DMThread: Decodable { let canSend, older: Bool; let messages: [DMMessage]; let person: DMPeer? }
struct MediaResponse: Decodable { let id: String }
struct ViewCount: Decodable { let viewCount: Int }
struct ModReport: Decodable, Identifiable {
    let id, category, status, details, reporter_handle: String
    let target_handle, post_body, post_id, media_id, media_mime, message_evidence, outcome: String?
    let extra_photo_ids: [String]?
    let post_removed: Bool?
    let target_type, created_at, resolved_at, moderator_note: String?
    let post_hidden: Bool?
    let pii_flags: [String]?
}
struct ModQueueCounts: Decodable { let open, reviewing, closed, urgent: Int }
struct ModQueue: Decodable {
    let reports: [ModReport]
    let counts: ModQueueCounts?
    let hasMore: Bool?
    let page: Int?
}
struct ReviewNote: Decodable, Identifiable {
    let id, body, source_url, post_id, post_body, post_handle, status: String
    let conflict: Bool
}
struct ReviewQueue: Decodable { let notes: [ReviewNote]; let hasMore: Bool }
struct Reports: Decodable { let reports: [SafetyReport] }
struct SafetyReport: Decodable, Identifiable {
    let id, category, status: String
    let target_type: String
    let target_handle, outcome, moderator_note: String?
}
struct AdminStats: Decodable {
    let totalMembers, signups24h, signups7d, signups30d, totalPosts, openReports: Int
}
struct AdminSignup: Decodable, Identifiable {
    let day: String
    let signups: Int
    var id: String { day }
}
struct AdminMember: Decodable, Identifiable {
    let handle, displayName, joinedAt, status: String
    let avatarColor, avatarUrl: String?
    let postCount: Int
    let isSelf: Bool
    var id: String { handle }
    enum CodingKeys: String, CodingKey { case handle, displayName, joinedAt, status, avatarColor, avatarUrl, postCount; case isSelf = "self" }
}
struct AdminReport: Decodable, Identifiable {
    let id, category, status, targetType, reporterHandle, createdAt: String
    let targetHandle: String?
}
struct AdminOverview: Decodable {
    let stats: AdminStats
    let dailySignups: [AdminSignup]
    let reports: [AdminReport]
}
struct AdminMembers: Decodable {
    let members: [AdminMember]
    let total, page, pageSize: Int
}
struct AdminModerator: Decodable, Identifiable {
    let handle: String
    let suspended: Bool
    var id: String { handle }
}
struct AdminModerators: Decodable { let moderators: [AdminModerator] }
struct AdminMutationResponse: Decodable { let ok: Bool; let handle: String; let status, role: String? }
struct Reply: Decodable { let ok: Bool? }
struct ReportInput: Encodable {
    let targetType, category, details: String
    let postId, handle: String?
}
enum ReportCategory: String, CaseIterable, Identifiable {
    case doxxing, harassment, threats, hate, impersonation, spam
    case sexualContent = "sexual_content"
    case nonconsensualIntimateImagery = "nonconsensual_intimate_imagery"
    case graphicViolence = "graphic_violence"
    var id: String { rawValue }
    var title: String {
        switch self {
        case .doxxing: return "Doxxing / Personal Info Exposure"
        case .harassment: return "Targeted Harassment / Pile-on"
        case .threats: return "Threats / Violence"
        case .hate: return "Hate Speech / Discrimination"
        case .sexualContent: return "Explicit Sexual Content"
        case .nonconsensualIntimateImagery: return "Nonconsensual Intimate Imagery"
        case .graphicViolence: return "Graphic Violence"
        case .impersonation: return "Impersonation"
        case .spam: return "Spam / Bot"
        }
    }
    var priorityReview: Bool { [.threats, .doxxing, .nonconsensualIntimateImagery, .graphicViolence].contains(self) }
    static func title(for value: String) -> String { Self(rawValue: value)?.title ?? value.capitalized }
}
func parsePostDate(_ value: String?) -> Date? {
    guard let value else { return nil }
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = f.date(from: value) { return date }
    f.formatOptions = [.withInternetDateTime]
    return f.date(from: value)
}
// Compact, whole-minute alert ages avoid the continuously updating relative timer.
func alertTimestampLabel(_ date: Date, now: Date) -> String {
    let minutes = Int(max(0, now.timeIntervalSince(date)) / 60)
    if minutes == 0 { return "Just now" }
    if minutes < 60 { return "\(minutes)m ago" }
    let hours = minutes / 60
    if hours < 24 { return "\(hours)h ago" }
    return "\(hours / 24)d ago"
}
func orderCampfire(_ posts: [Post], seen: Set<String>, now: Date = Date()) -> [Post] {
    let threshold = now.addingTimeInterval(-604800)
    var fresh: [Post] = []; var rest: [Post] = []
    for post in posts {
        if !seen.contains(post.id), let date = parsePostDate(post.createdAt), date > threshold { fresh.append(post) }
        else { rest.append(post) }
    }
    var ordered: [Post] = []
    while !fresh.isEmpty {
        let last = ordered.last?.author.handle
        let index = fresh.prefix(4).firstIndex { $0.author.handle != last } ?? 0
        ordered.append(fresh.remove(at: index))
    }
    return ordered + rest
}
enum FeedTab: String, CaseIterable, Identifiable {
    case latest, following, campfire
    var label: String { self == .campfire ? "The Campfire" : rawValue.capitalized }
    var id: String { rawValue }
}
struct APIError: LocalizedError {
    let status: Int
    let message: String
    let piiFlags: [String]
    init(status:Int,message:String,piiFlags:[String] = []) {
        self.status = status; self.message = message; self.piiFlags = piiFlags
    }
    var errorDescription: String? { message }
    var requiresPiiConfirmation: Bool {
        status == 409 && !piiFlags.isEmpty && piiFlags.allSatisfy { ["phone","sin","address"].contains($0) }
    }
}
private struct ServerError: Decodable { let error: String; let piiFlags: [String]? }
private final class NoRedirects: NSObject, URLSessionTaskDelegate, Sendable {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

@MainActor final class GiverAPI {
    nonisolated static let production = URL(string: "https://joingiver.ca")!
    private let base: URL
    private let session: URLSession
    private var csrf: String?
    // Share identical in-flight image loads only; never cache private responses.
    private struct PendingImage {
        let id: UUID
        let task: Task<Data, Error>
        var waiters: Set<UUID>
    }
    private var pendingImages: [URL: PendingImage] = [:]
    private var sessionGeneration = UUID()
    private var viewerID: String?
    private var viewerAgeAccess: AgeAccess?
    private var recordedViews: Set<String> = []
    private var recordingViews: Set<String> = []

    private func invalidateSessionWork() {
        sessionGeneration = UUID()
        for pending in pendingImages.values { pending.task.cancel() }
        pendingImages.removeAll()
        recordedViews.removeAll()
        recordingViews.removeAll()
    }

    init(base: URL = GiverAPI.production, configuration: URLSessionConfiguration = .default) {
        self.base = base
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 25
        configuration.timeoutIntervalForResource = 150
        session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }

    func viewer() async throws -> Member? {
        let result: Viewer = try await read("/api/me")
        if viewerID != result.user?.id || viewerAgeAccess != result.user?.agePolicy?.access {
            invalidateSessionWork()
            viewerID = result.user?.id
            viewerAgeAccess = result.user?.agePolicy?.access
        }
        csrf = result.csrf
        return result.user
    }
    func signIn(login: String, password: String) async throws -> Member {
        invalidateSessionWork()
        viewerID = nil
        let _: Reply = try await write("/api/auth/login", ["login": login, "password": password], protected: false)
        guard let member = try await viewer() else {
            throw APIError(status: 401, message: "Sign in could not be completed.")
        }
        return member
    }
    func signUp(handle: String, displayName: String, email: String, password: String, eligibility: String? = nil) async throws -> SignupResult {
        // The live website owns validation, rate limits, and suspension checks.
        let result: SignupResult = try await write("/api/auth/signup", SignupInput(
            handle: handle, displayName: displayName, email: email, password: password, eligibility: eligibility
        ), protected: false)
        invalidateSessionWork()
        viewerID = result.user.id
        viewerAgeAccess = result.user.agePolicy?.access
        csrf = nil
        return result
    }
    func agePolicyAvailable() async throws -> Bool {
        let result: AgePolicyAvailability = try await read("/api/age/policy")
        if result.signupPaused == true { throw APIError(status: 503, message: "New registrations are paused while age eligibility is unavailable.") }
        return result.enabled
    }
    func declareAge(eligibility: String) async throws -> Member {
        let _: AgeDeclarationResponse = try await write("/api/age/declaration", AgeDeclarationInput(eligibility: eligibility))
        invalidateSessionWork()
        guard let member = try await viewer() else { throw APIError(status: 401, message: "Sign in again.") }
        return member
    }
    func regenerateOwnRecoveryCodes(password: String) async throws -> [String] {
        let result: NewRecoveryCodes = try await write("/api/recovery-codes", ["password": password])
        return result.recoveryCodes
    }
    func emailRecoveryAvailable() async throws -> Bool {
        let state: EmailRecoveryAvailability = try await read("/api/auth/forgot")
        return state.available
    }
    func requestEmailReset(email: String) async throws -> String {
        let result: EmailRecoveryResult = try await write("/api/auth/forgot",
            EmailRecoveryInput(email: email.trimmingCharacters(in: .whitespacesAndNewlines)), protected: false)
        guard result.ok else { throw APIError(status: 400, message: "Could not request a reset link. Try again later.") }
        // The backend intentionally does not confirm whether an account exists
        // or whether its email was deliverable. Preserve its generic response.
        return result.message
    }
    func resetPassword(login: String, recoveryCode: String, password: String) async throws -> String {
        let result: RecoveryResult = try await write("/api/auth/reset", ResetPasswordInput(
            login: login, recoveryCode: recoveryCode, password: password
        ), protected: false)
        guard result.ok else { throw APIError(status: 400, message: "Password reset could not be completed.") }
        invalidateSessionWork()
        viewerID = nil
        csrf = nil
        return result.message
    }
    func signOut() async throws {
        let _: Reply = try await write("/api/auth/logout", [String: String]())
        invalidateSessionWork()
        viewerID = nil
        csrf = nil
    }
    func deleteAccount(ownerID: String, password: String, confirmed: Bool) async throws {
        guard confirmed, !password.isEmpty, password.utf16.count <= 128 else {
            throw APIError(status:400,message:"Enter your current password and confirm permanent deletion.")
        }
        guard let current = try await viewer() else { throw APIError(status:401,message:"Sign in to continue.") }
        guard current.id == ownerID else { throw APIError(status:403,message:"Your account changed. Sign in again.") }
        struct Input: Encodable { let password: String; let confirmed: Bool }
        let reply: Reply = try await write("/api/account",Input(password:password,confirmed:true),method:"DELETE")
        guard reply.ok == true else { throw URLError(.badServerResponse) }
        invalidateSessionWork()
        viewerID = nil
        csrf = nil
    }
    func profile(_ handle: String, tab: String = "posts") async throws -> ProfileResponse {
        try validateHandle(handle)
        return try await read("/api/users/\(handle)", query: [.init(name: "tab", value: tab)])
    }
    // The caller must be editing the authenticated account. Recheck the viewer
    // before every mutation, and never expose a target handle in a write path.
    private func beginOwnProfileChange(_ ownerID: String) async throws -> (Member, UUID) {
        guard let current = try await viewer(), current.id == ownerID,
              current.agePolicy?.restricted != true else {
            throw APIError(status: 403, message: "Only your own eligible account can edit its profile.")
        }
        try Task.checkCancellation()
        return (current, sessionGeneration)
    }

    func ownPrivacyPreferences(_ ownerID: String) async throws -> OwnPrivacyPreferences {
        let (viewer, _) = try await beginOwnProfileChange(ownerID)
        guard let settings = OwnPrivacyPreferences(member:viewer) else { throw APIError(status:503,message:"Privacy preferences are unavailable. Try again or use the website.") }
        return settings
    }

    func updateOwnPrivacy(_ ownerID: String, original: OwnPrivacyPreferences, updated: OwnPrivacyPreferences) async throws -> Member {
        guard original.valid, updated.valid else { throw APIError(status:400,message:"Choose valid privacy preferences.") }
        let (viewer, generation) = try await beginOwnProfileChange(ownerID)
        guard let current = OwnPrivacyPreferences(member:viewer), current == original else {
            throw APIError(status:409,message:"Your privacy settings changed. Reload them before saving.")
        }
        if original != updated {
            let result: Reply = try await write("/api/me", OwnPrivacyPreferences.Patch(before:original,after:updated), method:"PATCH")
            guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
            guard result.ok == true else { throw APIError(status:500,message:"Could not verify privacy update.") }
        }
        guard let fresh = try await self.viewer(), fresh.id == ownerID, fresh.agePolicy?.restricted != true,
              generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard OwnPrivacyPreferences(member:fresh) == updated else {
            throw APIError(status:409,message:"Your privacy settings changed. Reload them before saving.")
        }
        return fresh
    }
    func pendingFollowRequests(_ ownerID: String) async throws -> [PendingFollowRequest] {
        let (_,generation) = try await beginOwnProfileChange(ownerID)
        let response: PendingFollowRequests = try await read("/api/requests")
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        return response.requests.filter { request in
            do { try validateHandle(request.handle); return true } catch { return false }
        }
    }
    func resolveFollowRequest(_ ownerID: String, handle: String, approve: Bool) async throws {
        try validateHandle(handle)
        let (current,generation) = try await beginOwnProfileChange(ownerID)
        guard current.handle != handle else { throw APIError(status:400,message:"Choose another account.") }
        let receipt: Reply = try await write("/api/users/\(handle)/relate", ["action":approve ? "approve" : "deny"])
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        guard receipt.ok == true else { throw APIError(status:500,message:"Could not verify request update.") }
    }
    func mutedKeywords(_ ownerID: String) async throws -> [MutedKeyword] {
        let (_,generation) = try await beginOwnProfileChange(ownerID)
        let result: MutedKeywords = try await read("/api/keywords")
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        return result.keywords.filter { UUID(uuidString:$0.id) != nil }
    }
    func addMutedKeyword(_ ownerID: String, phrase: String) async throws {
        let normalized = phrase.trimmingCharacters(in:.whitespacesAndNewlines)
        guard (2...40).contains(normalized.utf16.count) else { throw APIError(status:400,message:"Enter a word or phrase 2 to 40 characters.") }
        let (_,generation) = try await beginOwnProfileChange(ownerID)
        let result: Reply = try await write("/api/keywords",["phrase":normalized])
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        guard result.ok == true else { throw APIError(status:500,message:"Could not verify muted keyword.") }
    }
    func removeMutedKeyword(_ ownerID: String, id: String) async throws {
        try validateID(id)
        let (_,generation) = try await beginOwnProfileChange(ownerID)
        let result: Reply = try await write("/api/keywords",[String:String](),method:"DELETE",query:[.init(name:"id",value:id)])
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        guard result.ok == true else { throw APIError(status:500,message:"Could not verify muted keyword removal.") }
    }
    func blockVisibleProfile(_ ownerID: String, target: Member) async throws {
        try validateHandle(target.handle)
        let (current,generation) = try await beginOwnProfileChange(ownerID)
        guard current.id != target.id, current.handle != target.handle else { throw APIError(status:400,message:"Choose another account.") }
        let visible = try await profile(target.handle)
        guard generation == sessionGeneration, viewerID == ownerID, visible.profile.id == target.id,
              visible.profile.handle == target.handle, !Task.isCancelled else { throw CancellationError() }
        struct Receipt: Decodable { let blocked: Bool }
        let result: Receipt = try await write("/api/users/\(target.handle)/relate",["action":"block"])
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        guard result.blocked else { throw APIError(status:500,message:"Could not verify block.") }
    }
    func reportVisibleProfile(_ ownerID: String, target: Member, category: ReportCategory, details: String) async throws {
        try validateHandle(target.handle)
        let (current,generation) = try await beginOwnProfileChange(ownerID)
        guard current.id != target.id, current.handle != target.handle else { throw APIError(status:400,message:"Choose another account.") }
        let visible = try await profile(target.handle)
        guard generation == sessionGeneration, viewerID == ownerID, visible.profile.id == target.id,
              visible.profile.canView, !Task.isCancelled else { throw CancellationError() }
        try await report(ReportInput(targetType:"profile",category:category.rawValue,details:String(details.prefix(500)),postId:nil,handle:target.handle))
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
    }

    func updateOwnProfile(_ ownerID: String, details: ProfileDetailsInput) async throws {
        if let problem = details.problem { throw APIError(status: 400, message: problem) }
        let (_, generation) = try await beginOwnProfileChange(ownerID)
        let result: Reply = try await write("/api/me", details.normalized(), method: "PATCH")
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        guard result.ok == true else { throw APIError(status: 500, message: "Could not confirm profile changes.") }
    }

    func uploadOwnProfilePhoto(_ ownerID: String, jpeg: Data) async throws {
        guard jpeg.starts(with: [0xff, 0xd8]), jpeg.count <= 4 * 1024 * 1024 else {
            throw APIError(status: 400, message: "Choose a prepared JPEG image 4 MB or smaller.")
        }
        let (current, generation) = try await beginOwnProfileChange(ownerID)
        guard let csrf else { throw APIError(status: 401, message: "Sign in to continue.") }
        let boundary = "Giver-" + UUID().uuidString
        var body = Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"profile.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".utf8)
        body.append(jpeg)
        body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        var request = URLRequest(url: base.appendingPathComponent("api/me/avatar"))
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(base.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
        let (bytes, response) = try await session.data(for: request)
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 401 { self.csrf = nil; invalidateSessionWork(); viewerID = nil }
            throw APIError(status: http.statusCode, message: (try? JSONDecoder().decode(ServerError.self, from: bytes))?.error ?? "Could not save profile picture.")
        }
        let receipt = try JSONDecoder().decode(ProfileAvatarReceipt.self, from: bytes)
        guard receipt.metadataStripped == true, let id = receipt.avatarId, UUID(uuidString: id) != nil,
              receipt.avatarUrl == "/api/avatars/" + current.handle + "?v=" + id else {
            throw APIError(status: 500, message: "Could not confirm the new profile picture. Check your profile before retrying.")
        }
    }

    func removeOwnProfilePhoto(_ ownerID: String) async throws {
        let (_, generation) = try await beginOwnProfileChange(ownerID)
        let result: ProfileAvatarReceipt = try await write("/api/me/avatar", [String: String](), method: "DELETE")
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        guard result.ok == true, result.avatarId == nil, result.avatarUrl == nil else {
            throw APIError(status: 500, message: "Could not confirm profile picture removal.")
        }
    }

    // Revalidate profile authorization and avatar identity before enlarging.
    func profilePhotoData(handle: String, expectedPath: String) async throws -> Data {
        let generation = sessionGeneration
        let current = try await profile(handle)
        guard generation == sessionGeneration, !Task.isCancelled,
              current.profile.canView, current.profile.avatarUrl == expectedPath,
              expectedPath.hasPrefix("/api/avatars/") else {
            throw APIError(status: 404, message: "Profile photo unavailable.")
        }
        let bytes = try await imageData(path: expectedPath)
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        return bytes
    }
    func followList(_ handle: String, direction: FollowListDirection, page: Int = 1) async throws -> FollowListResponse {
        try validateHandle(handle)
        guard (1...1000).contains(page) else { throw APIError(status: 400, message: "Invalid list page.") }
        let generation = sessionGeneration
        let result: FollowListResponse = try await read("/api/users/\(handle)/\(direction.rawValue)", query: [.init(name: "page", value: String(page))])
        guard generation == sessionGeneration else { throw CancellationError() }
        guard result.page == page else { throw URLError(.cannotDecodeContentData) }
        return result
    }
    func convertPrivateShare(_ video: SocialVideo, memberID: String, consent: Bool) async throws -> URL? {
        // Viewing consent never authorizes opaque link resolution. The author
        // must explicitly confirm this exact short URL from their public draft.
        guard consent, video.short, video.provider == .facebook || video.provider == .tiktok else { return nil }
        try Task.checkCancellation()
        if csrf == nil { _ = try await viewer() }
        guard viewerID == memberID, viewerAgeAccess != .declare, viewerAgeAccess != .ineligible else {
            throw APIError(status: 403, message: "Sign in to continue.")
        }
        let generation = sessionGeneration
        struct Input: Encodable { let url: String; let consent: Bool }
        let response: SocialShareResolution = try await write("/api/share/convert", Input(url:video.url.absoluteString,consent:true))
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        return PublicShareProtection.verifiedCanonical(response.url,provider:video.provider)
    }

    func previewPublicLinkRepair(post: Post, memberID: String, consent: Bool) async throws -> PublicLinkRepairPreview? {
        guard consent, post.canRepairPublicLink(viewerID:memberID) else { return nil }
        try Task.checkCancellation()
        if csrf == nil { _ = try await viewer() }
        guard viewerID == memberID, viewerAgeAccess != .declare, viewerAgeAccess != .ineligible else {
            throw APIError(status:403,message:"Sign in to continue.")
        }
        let generation = sessionGeneration
        struct Input: Encodable { let action: String; let consent: Bool }
        let result: PublicLinkRepairPreview = try await write("/api/posts/\(post.id)/repair-link", Input(action:"preview",consent:true))
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard result.verifiedURL != nil, result.validTicket else { return nil }
        return result
    }
    func confirmPublicLinkRepair(post: Post, memberID: String, preview: PublicLinkRepairPreview) async throws -> Post {
        guard post.canRepairPublicLink(viewerID:memberID), preview.validTicket, let clean = preview.verifiedURL else {
            throw APIError(status:400,message:"Repair unavailable.")
        }
        try Task.checkCancellation()
        if csrf == nil { _ = try await viewer() }
        guard viewerID == memberID, viewerAgeAccess != .declare, viewerAgeAccess != .ineligible else {
            throw APIError(status:403,message:"Sign in to continue.")
        }
        let generation = sessionGeneration
        struct Input: Encodable { let action: String; let ticket: String }
        let result: PostResponse = try await write("/api/posts/\(post.id)/repair-link", Input(action:"confirm",ticket:preview.ticket))
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard result.post.id == post.id, result.post.author.id == memberID, result.post.hidden != true,
              result.post.removed != true, !PublicShareProtection.inspect(result.post.body).blocked,
              result.post.body.contains(clean.absoluteString) else { throw URLError(.cannotDecodeContentData) }
        return result.post
    }

    private func protectedPublicText(_ text: String) throws -> String {
        let protected = PublicShareProtection.inspect(text)
        guard !protected.blocked else { throw APIError(status:422,message:PublicShareProtection.warning) }
        return protected.text
    }
    // Old callers cannot re-enable provider transport or retrieve keys.
    func youtubeEmbedsEnabled() async throws -> Bool { false }
    func youtubeEligibility(_ video: YouTubeVideo) async throws -> Bool { false }
    func nativeGiphyConfig() async throws -> GiphyNativeConfig {
        throw APIError(status: 403, message: "External GIF service is not available in the native app.")
    }
    func feed(_ tab: FeedTab, canadaOnly: Bool = false, location: String = "") async throws -> [Post] {
        var query = [URLQueryItem(name: "tab", value: tab == .campfire ? "latest" : tab.rawValue)]
        if canadaOnly { query.append(URLQueryItem(name: "scope", value: "canada")) }
        if !location.isEmpty { query.append(URLQueryItem(name: "location", value: location)) }
        let result: Feed = try await read("/api/feed", query: query)
        return result.posts.filter { $0.cabinId == nil }
    }
    func trendingNews(_ region: NewsRegion) async throws -> TrendingNewsResponse {
        let generation = sessionGeneration
        let result: TrendingNewsResponse = try await read("/api/news", query: [.init(name: "region", value: region.rawValue)])
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        return result
    }
    func jukebox() async throws -> JukeboxResponse {
        let generation = sessionGeneration
        let result: JukeboxResponse = try await read("/api/jukebox")
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard result.cabin.id == "music" else { throw URLError(.cannotDecodeContentData) }
        return result
    }
    func jukeboxPresence(memberID:String,input:JukeboxPresenceInput) async throws -> Int {
        guard input.valid else{throw APIError(status:400,message:"Invalid Jukebox presence request.")}
        try Task.checkCancellation()
        if csrf == nil {_ = try await viewer()}
        guard viewerID == memberID,viewerAgeAccess != .declare,viewerAgeAccess != .ineligible else {
            throw APIError(status:403,message:"Sign in to continue.")
        }
        let generation=sessionGeneration
        let result:JukeboxPresenceReceipt=try await write("/api/jukebox/presence",input)
        guard generation == sessionGeneration,viewerID == memberID,!Task.isCancelled else{throw CancellationError()}
        guard (0...4096).contains(result.activeCount) else{throw URLError(.cannotDecodeContentData)}
        return result.activeCount
    }
    func queueSong(title:String,artist:String,link:String,comment:String) async throws {
        let title = try protectedPublicText(title), artist = try protectedPublicText(artist)
        let link = try protectedPublicText(link), comment = try protectedPublicText(comment)
        // The server validates approved track paths, canonical identity and schedule.
        // This endpoint has no fallback to normal posting or playback.
        if csrf == nil { _ = try await viewer() }
        let generation = sessionGeneration
        struct Input: Encodable { let title,artist,link,comment: String }
        let result: PostResponse = try await write("/api/jukebox",Input(title:title,artist:artist,link:link,comment:comment))
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard result.post.cabinId == "music" else { throw URLError(.cannotDecodeContentData) }
    }
    func cabins() async throws -> [Cabin] {
        let generation = sessionGeneration
        let result: CabinDirectoryResponse = try await read("/api/cabins")
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        return result.cabins.filter { Cabin.validID($0.id) }
    }
    func cabinFeed(_ id: String) async throws -> CabinFeedResponse {
        guard Cabin.validID(id) else { throw APIError(status: 400, message: "Invalid Cabin.") }
        let generation = sessionGeneration
        let result: CabinFeedResponse = try await read("/api/cabins/\(id)")
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard result.cabin.id == id else { throw URLError(.cannotDecodeContentData) }
        return result
    }
    func setCabinMembership(_ id: String, joined: Bool) async throws -> Cabin {
        guard Cabin.validID(id) else { throw APIError(status: 400, message: "Invalid Cabin.") }
        if csrf == nil { _ = try await viewer() }
        let generation = sessionGeneration
        let result: CabinMembershipResponse = try await write("/api/cabins/\(id)", [String: String](), method: joined ? "POST" : "DELETE")
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard result.cabin.id == id, result.cabin.joined == joined else { throw URLError(.cannotDecodeContentData) }
        return result.cabin
    }
    func publish(_ body: String, replyControl: String? = nil, mediaId: String? = nil,
                 replyToId: String? = nil, quoteOfId: String? = nil, giphyId: String? = nil, photoIds: [String]? = nil, cabinId: String? = nil, confirmPii: Bool = false, communityGifId: String? = nil, communityMemeId: String? = nil, communityOwnerID:String? = nil) async throws {
        let body = try protectedPublicText(body)
        if let problem = PostBodyLength.problem(body) { throw APIError(status: 400, message: problem) }
        guard giphyId == nil else { throw APIError(status: 400, message: "External GIF attachments are not available in the native app.") }
        if let cabinId {
            guard Cabin.validID(cabinId), replyToId == nil else { throw APIError(status: 400, message: "Choose a valid Cabin for a new post.") }
        }
        if communityGifId != nil || communityMemeId != nil {
            guard mediaId == nil, photoIds == nil, giphyId == nil,
                  communityGifId == nil || communityMemeId == nil else {
                throw APIError(status: 400, message: "Choose one GIF or meme with no other attachments.")
            }
            if let id=communityGifId ?? communityMemeId { try validateID(id) }
        }
        if let account=communityOwnerID {
            guard communityGifId != nil || communityMemeId != nil else { throw URLError(.badURL) }
            if csrf == nil { _ = try await viewer() }
            guard viewerID == account, viewerAgeAccess == nil || viewerAgeAccess == .normal else {
                throw APIError(status:403,message:"Your account changed. Select the community media again.")
            }
            try Task.checkCancellation()
        }
        if let photoIds {
            guard (1...4).contains(photoIds.count), Set(photoIds.map { $0.lowercased() }).count == photoIds.count, mediaId == nil, giphyId == nil else {
                throw APIError(status: 400, message: "Choose up to four photos, or one video or GIF.")
            }
            for id in photoIds { try validateID(id) }
            struct GalleryCapability: Decodable { let photoGallery: Bool? }
            let capability: GalleryCapability = try await read("/api/me")
            guard capability.photoGallery == true else { throw APIError(status: 503, message: "Multiple photos aren't available yet. Try one photo.") }
        }
        struct Input: Encodable {
            let body: String
            let replyControl, mediaId, replyToId, quoteOfId, giphyId: String?
            let photoIds: [String]?
            let confirmPii: Bool?
            let communityGifId, communityMemeId: String?
        }
        let payload = Input(body: body, replyControl: replyControl, mediaId: mediaId, replyToId: replyToId, quoteOfId: quoteOfId, giphyId: giphyId, photoIds: photoIds, confirmPii:confirmPii ? true : nil, communityGifId:communityGifId,communityMemeId:communityMemeId)
        if let cabinId {
            // No fallback to the regular composer if the server is older.
            if csrf == nil { _ = try await viewer() }
            let generation = sessionGeneration
            let result: PostResponse = try await write("/api/cabins/\(cabinId)/posts", payload)
            guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
            guard result.post.cabinId == cabinId else { throw URLError(.cannotDecodeContentData) }
        } else {
            let _: Reply = try await write("/api/posts", payload)
        }
    }
    func editOwnPost(_ post: Post, body: String, confirmPii: Bool = false) async throws -> Post {
        let body = try protectedPublicText(body)
        try validateID(post.id)
        if let problem = PostBodyLength.problem(body) { throw APIError(status: 400, message: problem) }
        if csrf == nil { _ = try await viewer() }
        let generation = sessionGeneration
        struct Input: Encodable {
            let body: String
            let expectedEditedAt: String?
            let confirmPii: Bool
            enum CodingKeys: String, CodingKey { case body, expectedEditedAt, confirmPii }
            func encode(to encoder: Encoder) throws {
                var values = encoder.container(keyedBy: CodingKeys.self)
                try values.encode(body, forKey: .body)
                if let expectedEditedAt { try values.encode(expectedEditedAt, forKey: .expectedEditedAt) }
                else { try values.encodeNil(forKey: .expectedEditedAt) }
                try values.encode(confirmPii, forKey: .confirmPii)
            }
        }
        let result: PostResponse = try await write("/api/posts/\(post.id)", Input(body: body, expectedEditedAt: post.editedAt, confirmPii: confirmPii))
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard result.post.id == post.id else { throw URLError(.cannotDecodeContentData) }
        return result.post
    }
    func deleteOwnPost(_ id: String) async throws {
        try validateID(id)
        if csrf == nil { _ = try await viewer() }
        let generation = sessionGeneration
        let result: Reply = try await write("/api/posts/\(id)", [String: String](), method: "DELETE")
        guard generation == sessionGeneration else { throw CancellationError() }
        guard result.ok == true else { throw URLError(.cannotDecodeContentData) }
    }
    func setMute(_ handle: String, muted: Bool) async throws -> Bool {
        try validateHandle(handle)
        if csrf == nil { _ = try await viewer() }
        let generation = sessionGeneration
        let result: MuteResponse = try await write("/api/users/\(handle)/relate", ["action": muted ? "mute" : "unmute"])
        guard generation == sessionGeneration else { throw CancellationError() }
        guard result.muted == muted else { throw URLError(.cannotDecodeContentData) }
        return result.muted
    }
    func setPinnedPost(_ id: String, pinned: Bool) async throws {
        try validateID(id)
        let generation = sessionGeneration
        let result: Reply = try await write("/api/posts/\(id)/pin", [String: String](), method: pinned ? "POST" : "DELETE")
        guard generation == sessionGeneration else { throw CancellationError() }
        guard result.ok == true else { throw URLError(.cannotDecodeContentData) }
    }
    func setRadar(_ handle: String, enabled: Bool) async throws {
        try validateHandle(handle)
        let generation = sessionGeneration
        struct RadarResponse: Decodable { let radar: Bool }
        let result: RadarResponse = try await write("/api/users/\(handle)/relate", ["action": enabled ? "radar-on" : "radar-off"])
        guard generation == sessionGeneration else { throw CancellationError() }
        guard result.radar == enabled else { throw URLError(.cannotDecodeContentData) }
    }
    func follow(_ handle: String, follow: Bool = true) async throws -> String? {
        try validateHandle(handle)
        let result: FollowResponse = try await write("/api/users/\(handle)/relate", ["action": follow ? "follow" : "unfollow"])
        return result.status
    }
    func followAlertActor(_ member: Member) async throws -> String {
        try validateID(member.id)
        try validateHandle(member.handle)
        let generation = sessionGeneration
        let result: FollowResponse = try await write("/api/users/\(member.handle)/relate", ["action": "follow", "notificationActorId": member.id])
        guard generation == sessionGeneration else { throw CancellationError() }
        guard let status = result.status, status == "accepted" || status == "pending" else { throw URLError(.cannotDecodeContentData) }
        return status
    }
    func react(_ id: String, action: String, reaction: String? = nil) async throws -> Post {
        try validateID(id)
        struct Input: Encodable {
            let action: String
            let reaction: String?
            enum CodingKeys: String, CodingKey { case action, reaction }
            func encode(to encoder: Encoder) throws {
                var values = encoder.container(keyedBy: CodingKeys.self)
                try values.encode(action, forKey: .action)
                if let reaction { try values.encode(reaction, forKey: .reaction) }
                else { try values.encodeNil(forKey: .reaction) }
            }
        }
        let result: PostResponse = try await write("/api/posts/\(id)/react", Input(action: action, reaction: reaction))
        return result.post
    }
    func thread(_ id: String) async throws -> ThreadResponse {
        try validateID(id)
        return try await read("/api/posts/\(id)")
    }
    func viewed(_ id: String) async throws -> Int {
        try validateID(id)
        let result: ViewCount = try await write("/api/posts/\(id)/view", [String: String]())
        return result.viewCount
    }
    // A viewer is counted once on the backend. Avoid repeat writes whenever
    // the same post card is recreated on another screen.
    func viewedOnce(_ id: String) async throws -> Int? {
        guard !recordedViews.contains(id), !recordingViews.contains(id) else { return nil }
        let generation = sessionGeneration
        recordingViews.insert(id)
        defer { if generation == sessionGeneration { recordingViews.remove(id) } }
        let total = try await viewed(id)
        guard generation == sessionGeneration else { throw CancellationError() }
        if recordedViews.count >= 1_024 { recordedViews.removeAll(keepingCapacity: true) }
        recordedViews.insert(id)
        return total
    }
    func search(_ q: String) async throws -> SearchResponse {
        try await read("/api/search", query: [.init(name: "q", value: q)])
    }
    func mentionSuggestions(_ query: String) async throws -> [MentionSuggestion] {
        guard query.range(of: "^[a-z0-9._]{1,20}$", options: [.regularExpression, .caseInsensitive]) != nil else { return [] }
        let generation = sessionGeneration
        let response: MentionResponse = try await read("/api/mentions", query: [.init(name: "q", value: query.lowercased())])
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        return Array(response.people.filter(\.valid).prefix(8))
    }
    func canadianDiscovery() async throws -> CanadianDiscoveryResponse {
        let generation = sessionGeneration
        let response: CanadianDiscoveryResponse = try await read("/api/discovery")
        guard generation == sessionGeneration else { throw CancellationError() }
        return response
    }
    func canadianTopic(_ tag: String) async throws -> [Post] {
        let generation = sessionGeneration
        let response: Feed = try await read("/api/discovery", query: [.init(name: "topic", value: tag)])
        guard generation == sessionGeneration else { throw CancellationError() }
        return response.posts
    }
    func saved() async throws -> [Post] {
        let result: Feed = try await read("/api/bookmarks")
        return result.posts
    }
    func pushStatus() async throws -> PushStatus { try await read("/api/push") }
    func setPushPreferences(_ preferences: PushPreferences, memberId: String, token: String?, environment: String) async throws {
        let _: Reply = try await write("/api/push", PushRegistration(memberId: memberId, environment: environment, token: token,
            dm: preferences.dm, reply: preferences.reply, follower: preferences.follower, radar: preferences.radar ?? false))
    }
    func alerts() async throws -> AlertInbox { try await read("/api/notifications", query: [.init(name: "followers", value: "1"), .init(name: "radar", value: "1"), .init(name: "moderation", value: "1")]) }
    func alertCount() async throws -> Int {
        let count: AlertCount = try await read("/api/notifications", query: [.init(name: "unread", value: "1"), .init(name: "followers", value: "1"), .init(name: "radar", value: "1"), .init(name: "moderation", value: "1")])
        return count.unread
    }
    func markAlerts(_ through: String, ownerID: String) async throws {
        try await markNotification(["through":through], ownerID:ownerID)
    }
    func markAlert(_ readToken: String, ownerID: String) async throws {
        guard readToken.range(of:"^[0-9a-f]{64}$",options:.regularExpression) != nil else {
            throw APIError(status:400,message:"Refresh notifications and try again.")
        }
        try await markNotification(["readToken":readToken], ownerID:ownerID)
    }
    private func markNotification(_ payload: [String:String], ownerID: String) async throws {
        if csrf == nil { _ = try await viewer() }
        guard viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        let generation = sessionGeneration
        let result: Reply = try await write("/api/notifications",payload,query:[.init(name:"followers",value:"1"),.init(name:"radar",value:"1"),.init(name:"moderation",value:"1")])
        guard generation == sessionGeneration, viewerID == ownerID, !Task.isCancelled else { throw CancellationError() }
        guard result.ok == true else { throw URLError(.cannotDecodeContentData) }
    }
    func dmCount() async throws -> Int {
        let count: DMCount = try await read("/api/dm-unread")
        return count.unreadConversations
    }
    func messages() async throws -> [DMEntry] {
        let inbox: DMInbox = try await read("/api/messages")
        return inbox.conversations
    }
    func conversation(_ handle: String) async throws -> DMThread {
        try validateHandle(handle)
        return try await read("/api/messages/\(handle)")
    }
    func sendMessage(_ handle: String, body: String) async throws {
        try validateHandle(handle)
        let _: Reply = try await write("/api/messages/\(handle)", ["body": body])
    }
    func markConversation(_ handle: String, through: String) async throws {
        try validateHandle(handle); try validateID(through)
        let _: Reply = try await write("/api/messages/\(handle)", ["through": through], method: "PATCH")
    }
    func reportMessage(_ id: String, category: String, details: String) async throws {
        try validateID(id)
        let _: Reply = try await write("/api/reports", ["targetType":"message", "messageId":id, "category":category, "details":details])
    }
    func suggestNote(_ id: String, body: String, source: String) async throws {
        let body = try protectedPublicText(body), source = try protectedPublicText(source)
        try validateID(id)
        let _: Reply = try await write("/api/context-notes", ["postId":id, "body":body, "sourceUrl":source])
    }
    func moderationQueue() async throws -> [ModReport] {
        let result: ModQueue = try await read("/api/moderation"); return result.reports
    }
    func moderationQueue(status: String, category: String, page: Int) async throws -> ModQueue {
        try await read("/api/moderation", query: [.init(name: "status", value: status), .init(name: "category", value: category), .init(name: "page", value: String(page))])
    }
    func moderate(_ id: String, action: String, note: String) async throws {
        try validateID(id)
        let _: Reply = try await write("/api/moderation/\(id)", ["action":action, "note":note])
    }
    func contextReview(status: String, page: Int) async throws -> ReviewQueue {
        try await read("/api/context-notes/review", query: [.init(name: "status", value: status), .init(name: "page", value: String(page))])
    }
    func reviewNote(_ id: String, action: String) async throws {
        try validateID(id)
        let _: Reply = try await write("/api/context-notes/review", ["id":id, "action":action])
    }
    func adminOverview() async throws -> AdminOverview {
        try await read("/api/admin/overview")
    }
    func adminMembers(query: String, status: String, page: Int) async throws -> AdminMembers {
        try await read("/api/admin/members", query: [.init(name: "q", value: query), .init(name: "status", value: status), .init(name: "page", value: String(page))])
    }
    func adminModerators() async throws -> [AdminModerator] {
        let result: AdminModerators = try await read("/api/admin/moderator")
        return result.moderators
    }
    func adminSetSuspended(_ handle: String, suspended: Bool) async throws {
        try validateHandle(handle)
        struct Input: Encodable { let handle: String; let suspended: Bool }
        let result: AdminMutationResponse = try await write("/api/admin/suspend", Input(handle:handle, suspended:suspended))
        guard result.ok, result.handle == handle, result.status == (suspended ? "suspended" : "active") else {
            throw APIError(status:500,message:"Could not verify the account status change.")
        }
    }
    func adminSetModerator(_ handle: String, grant: Bool) async throws {
        try validateHandle(handle)
        let role = grant ? "moderator" : "user"
        let result: AdminMutationResponse = try await write("/api/admin/moderator", ["handle":handle, "role":role])
        guard result.ok, result.handle == handle, result.role == role else {
            throw APIError(status:500,message:"Could not verify the moderator role change.")
        }
    }
    func videoData(id: String, reportID: String? = nil) async throws -> Data {
        try validateID(id)
        let path = base.appendingPathComponent("api").appendingPathComponent("media").appendingPathComponent(id)
        guard var parts = URLComponents(url: path, resolvingAgainstBaseURL: false) else { throw URLError(.badURL) }
        if let reportID { try validateID(reportID); parts.queryItems = [.init(name:"report", value:reportID)] }
        guard let url = parts.url else { throw URLError(.badURL) }
        let (data, response) = try await session.data(from: url)
        guard let response = response as? HTTPURLResponse, response.statusCode == 200,
            response.mimeType == "video/mp4", !data.isEmpty, data.count <= 25 * 1024 * 1024 else { throw URLError(.cannotDecodeContentData) }
        return data
    }
    func uploadVideo(_ data: Data) async throws -> String {
        guard !data.isEmpty, data.count <= GiverVideoLimits.maxUploadBytes else {
            throw APIError(status: 413, message: "Videos must be 20 MB or smaller.")
        }
        if csrf == nil { _ = try await viewer() }
        guard let csrf else { throw APIError(status: 401, message: "Sign in to continue.") }
        var request = URLRequest(url: base.appendingPathComponent("api").appendingPathComponent("videos"))
        request.httpMethod = "POST"; request.httpBody = data
        request.timeoutInterval = 120
        request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(base.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
        let (responseData, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 401 { self.csrf = nil }
            throw APIError(status: http.statusCode, message: (try? JSONDecoder().decode(ServerError.self, from: responseData))?.error ?? "Could not upload video.")
        }
        return try JSONDecoder().decode(MediaResponse.self, from: responseData).id
    }
    func setDMPolicy(_ value: String) async throws {
        let _: Reply = try await write("/api/me", ["dmPolicy": value], method: "PATCH")
    }
    func imageData(path: String) async throws -> Data {
        guard path.hasPrefix("/api/avatars/") || path.hasPrefix("/api/media/"),
              let url = URL(string: path, relativeTo: base)?.absoluteURL,
              url.scheme == base.scheme, url.host == base.host, url.port == base.port else {
            throw URLError(.badURL)
        }
        return try await authenticatedImageData(url:url, community:false)
    }
    // Explicit member-initiated search. The server authorizes and filters by
    // review, public account, block/mute, keywords, kind and current safety hold.
    func searchCommunityAssets(_ query:String, kind:CommunityAssetKind, accountID:String) async throws -> [CommunityBrowseAttachment] {
        let term=query.precomposedStringWithCanonicalMapping.trimmingCharacters(in:.whitespacesAndNewlines)
        guard term.unicodeScalars.count <= 45, term.isEmpty || term.range(of:"^[\\p{L}\\p{M} ]+$",options:.regularExpression) != nil else {
            throw APIError(status:400,message:"Use a short search term with letters and spaces.")
        }
        if csrf == nil { _ = try await viewer() }
        guard viewerID == accountID, viewerAgeAccess == nil || viewerAgeAccess == .normal else {
            throw APIError(status:403,message:"Your account changed. Open the community picker again.")
        }
        try Task.checkCancellation()
        let generation=sessionGeneration
        struct Search: Encodable { let q,kind:String }
        struct Results: Decodable,Sendable { let items:[CommunitySearchItem] }
        let response:Results = try await write("/api/community-gifs",Search(q:term,kind:kind.rawValue))
        guard generation == sessionGeneration,viewerID == accountID,!Task.isCancelled else { throw CancellationError() }
        guard response.items.count <= 12 else { throw URLError(.cannotDecodeContentData) }
        var seen=Set<String>()
        return response.items.compactMap { item in
            guard let result=item.approved(for:kind,accountID:accountID), seen.insert(result.id.lowercased()).inserted else { return nil }
            return result
        }
    }
    func communityBrowseData(_ item:CommunityBrowseAttachment) async throws -> Data {
        guard viewerID == item.accountID, viewerAgeAccess == nil || viewerAgeAccess == .normal,
              let url=item.authorizedPath(base:base), url.scheme == base.scheme,
              url.host == base.host, url.port == base.port else { throw URLError(.badURL) }
        return try await authenticatedImageData(url:url,community:true)
    }
    func reportCommunityBrowseAsset(_ item:CommunityBrowseAttachment,category:String) async throws {
        guard item.valid, category == "child_safety" || ReportCategory(rawValue:category) != nil else { throw URLError(.badURL) }
        if csrf == nil { _ = try await viewer() }
        guard viewerID == item.accountID, viewerAgeAccess == nil || viewerAgeAccess == .normal else { throw CancellationError() }
        let generation=sessionGeneration
        let reply:Reply=try await write("/api/reports",["targetType":"community_gif","gifId":item.id,"kind":item.kind.rawValue,"category":category])
        guard generation == sessionGeneration,viewerID == item.accountID,!Task.isCancelled else { throw CancellationError() }
        guard reply.ok == true else { throw URLError(.badServerResponse) }
    }
    func communityAssetData(_ attachment:CommunityPostAttachment) async throws -> Data {
        guard let url=attachment.authorizedPath(base:base), url.scheme == base.scheme,
              url.host == base.host, url.port == base.port else { throw URLError(.badURL) }
        return try await authenticatedImageData(url:url,community:true)
    }
    func reportCommunityAsset(_ attachment:CommunityPostAttachment,category:String) async throws {
        guard attachment.authorizedPath(base:base) != nil,
              category == "child_safety" || ReportCategory(rawValue:category) != nil else { throw URLError(.badURL) }
        let reply:Reply = try await write("/api/reports", [
            "targetType":"community_gif","gifId":attachment.asset.id,"postId":attachment.postID,
            "kind":attachment.kind.rawValue,"category":category
        ])
        guard reply.ok == true else { throw URLError(.badServerResponse) }
    }
    private func authenticatedImageData(url:URL,community:Bool) async throws -> Data {
        try Task.checkCancellation()
        let generation = sessionGeneration
        let waiter = UUID()
        let pending: PendingImage
        if var existing = pendingImages[url] {
            existing.waiters.insert(waiter)
            pendingImages[url] = existing
            pending = existing
        } else {
            var request = URLRequest(url: url)
            request.setValue(community ? "image/webp" : "image/*", forHTTPHeaderField: "Accept")
            let task = Task(priority: .utility) { [session] in
                let (data, response) = try await session.data(for: request)
                guard let response = response as? HTTPURLResponse, response.statusCode == 200,
                      response.mimeType?.hasPrefix("image/") == true, data.count <= 8 * 1024 * 1024 else {
                    throw URLError(.cannotDecodeContentData)
                }
                if community && (response.mimeType != "image/webp" || !CommunityPostAttachment.validBytes(data)) {
                    throw URLError(.cannotDecodeContentData)
                }
                return data
            }
            pending = PendingImage(id: UUID(), task: task, waiters: [waiter])
            pendingImages[url] = pending
        }
        return try await withTaskCancellationHandler(operation: {
            defer { finishImageWaiter(url, requestID: pending.id, waiter: waiter, cancelled: false) }
            let data = try await pending.task.value
            guard generation == sessionGeneration else { throw CancellationError() }
            try Task.checkCancellation()
            return data
        }, onCancel: {
            Task { @MainActor in
                self.finishImageWaiter(url, requestID: pending.id, waiter: waiter, cancelled: true)
            }
        })
    }

    private func finishImageWaiter(_ url: URL, requestID: UUID, waiter: UUID, cancelled: Bool) {
        guard var current = pendingImages[url], current.id == requestID,
              current.waiters.remove(waiter) != nil else { return }
        if current.waiters.isEmpty {
            pendingImages.removeValue(forKey: url)
            if cancelled { current.task.cancel() }
        } else {
            pendingImages[url] = current
        }
    }
    // First-party, non-library GIF draft. Existing backend controls validation,
    // stripping, limits and independent review before other viewers can play it.
    func uploadPrivateGIF(_ data: Data, rights: Bool) async throws -> String {
        guard rights, NativeComposerGIFDraft.acceptsOriginal(data) else { throw APIError(status: 400, message: "Choose an original GIF up to 4 MiB and confirm sharing rights.") }
        if csrf == nil { _ = try await viewer() }
        guard let csrf else { throw APIError(status: 401, message: "Sign in to continue.") }
        let generation = sessionGeneration
        let boundary = "GiverGIF-" + UUID().uuidString
        var body = Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"attachment.gif\"\r\nContent-Type: image/gif\r\n\r\n".utf8)
        body.append(data); body.append(Data("\r\n".utf8))
        for (name,value) in [("kind","gif"),("rights","true"),("contribute","false"),("credit","false")] {
            body.append(Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
        }
        body.append(Data("--\(boundary)--\r\n".utf8))
        var request = URLRequest(url: base.appendingPathComponent("api/community-gifs"))
        request.httpMethod = "POST"; request.httpBody = body
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(base.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
        let (responseData,response) = try await session.data(for: request)
        guard generation == sessionGeneration, !Task.isCancelled else { throw CancellationError() }
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard http.statusCode == 201 else {
            throw APIError(status: http.statusCode, message: (try? JSONDecoder().decode(ServerError.self, from: responseData))?.error ?? "Could not upload GIF.")
        }
        struct UploadedGIF: Decodable { let id, reviewStatus: String }
        let result = try JSONDecoder().decode(UploadedGIF.self, from: responseData)
        guard result.reviewStatus == "pending" else { throw URLError(.cannotDecodeContentData) }
        try validateID(result.id)
        return result.id
    }
    func uploadPhoto(_ data: Data) async throws -> String {
        guard !data.isEmpty, data.count <= 4 * 1024 * 1024 else {
            throw APIError(status: 413, message: "Photos must be 4 MB or smaller.")
        }
        if csrf == nil { _ = try await viewer() }
        guard let csrf else { throw APIError(status: 401, message: "Sign in to continue.") }
        let boundary = "Giver-" + UUID().uuidString
        var body = Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"photo.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n".utf8)
        body.append(data); body.append(Data("\r\n--\(boundary)--\r\n".utf8))
        var request = URLRequest(url: base.appendingPathComponent("api/media"))
        request.httpMethod = "POST"; request.httpBody = body
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(base.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
        let (responseData, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(http.statusCode) else {
            throw APIError(status: http.statusCode, message: (try? JSONDecoder().decode(ServerError.self, from: responseData))?.error ?? "Could not upload photo.")
        }
        return try JSONDecoder().decode(MediaResponse.self, from: responseData).id
    }
    private func validateID(_ id: String) throws {
        guard UUID(uuidString: id) != nil else { throw APIError(status: 400, message: "Invalid reference.") }
    }
    func reports() async throws -> [SafetyReport] {
        let result: Reports = try await read("/api/reports")
        return result.reports
    }
    func report(_ input: ReportInput) async throws {
        let _: Reply = try await write("/api/reports", input)
    }
    func block(_ handle: String) async throws {
        try validateHandle(handle)
        let _: Reply = try await write("/api/users/\(handle)/relate", ["action": "block"])
    }
    private func validateHandle(_ handle: String) throws {
        guard handle.range(of: "^[a-z0-9._]{3,20}$", options: .regularExpression) != nil else {
            throw APIError(status: 400, message: "Invalid account handle.")
        }
    }
    private func read<T: Decodable & Sendable>(_ path: String, query: [URLQueryItem] = []) async throws -> T {
        try await send(path, query: query)
    }
    private func write<T: Decodable & Sendable, Payload: Encodable>(_ path: String, _ payload: Payload, protected: Bool = true, method: String = "POST", query: [URLQueryItem] = []) async throws -> T {
        if protected && csrf == nil { _ = try await viewer() }
        return try await send(path, query: query, body: JSONEncoder().encode(payload), protected: protected, method: method)
    }
    private func send<T: Decodable & Sendable>(_ path: String, query: [URLQueryItem] = [], body: Data? = nil,
                                     protected: Bool = false, method: String = "GET") async throws -> T {
        guard !path.hasPrefix("/api/giphy/"), !path.hasPrefix("/api/youtube/") else {
            throw APIError(status: 403, message: "Embedded media services are not available in the native app.")
        }
        guard var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else { throw URLError(.badURL) }
        parts.path = path
        parts.queryItems = query.isEmpty ? nil : query
        guard let url = parts.url else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let body {
            request.httpMethod = method
            request.httpBody = body
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue(base.absoluteString, forHTTPHeaderField: "Origin")
            if protected {
                guard let csrf else { throw APIError(status: 401, message: "Sign in to continue.") }
                request.setValue(csrf, forHTTPHeaderField: "X-CSRF-Token")
            }
        }
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        guard (200..<300).contains(http.statusCode) else {
            if http.statusCode == 401 {
                csrf = nil
                invalidateSessionWork()
                viewerID = nil
            }
            let failure = try? JSONDecoder().decode(ServerError.self,from:data)
            let message = failure?.error
            throw APIError(status: http.statusCode, message: message ?? "Giv’er couldn’t complete this request. Try again.", piiFlags:failure?.piiFlags ?? [])
        }
        // Decode feed/thread payloads off the main actor.
        let value = try await Task.detached(priority: .userInitiated) {
            try JSONDecoder().decode(T.self, from: data)
        }.value
        if body == nil { try Task.checkCancellation() }
        return value
    }
}
