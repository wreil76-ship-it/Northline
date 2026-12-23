import Foundation

enum WelcomeDiscoveryChoice: Equatable {
    case canadianCampfire
    case anywhere
    var feedTab: FeedTab { self == .canadianCampfire ? .campfire : .latest }
    var canadaOnly: Bool { self == .canadianCampfire }
}

struct EmailRecoveryAvailability: Decodable, Sendable { let available: Bool }
struct EmailRecoveryInput: Encodable { let email: String }
struct EmailRecoveryResult: Decodable, Sendable { let ok: Bool; let message: String }

enum FeedbackCategory: String, CaseIterable, Identifiable {
    case bug = "Report a bug"
    case idea = "Suggest an improvement"
    case other = "Other feedback"
    var id: String { rawValue }
}

struct GiverFeedbackDraft: Identifiable {
    // This is already Giv'er's published support address.
    static let recipient = "wreil76@gmail.com"
    let id = UUID()
    let category: FeedbackCategory
    let details: String
    let appVersion: String?
    var subject: String { "Giv’er iPhone feedback: " + category.rawValue }
    var body: String {
        let core = details.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let appVersion, !appVersion.isEmpty else { return core }
        return core + "\n\nApp version: " + appVersion
    }
    var copyText: String {
        "To: " + Self.recipient + "\nSubject: " + subject + "\n\n" + body
    }
    var isValid: Bool { !details.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && details.count <= 2000 }
}
