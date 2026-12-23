import Foundation

struct MentionSuggestion: Decodable, Sendable, Identifiable, Equatable {
    let handle, displayName: String
    var id: String { handle }
    var valid: Bool { handle.range(of: "^[a-z0-9._]{3,20}$", options: .regularExpression) != nil }
}

struct MentionResponse: Decodable, Sendable { let people: [MentionSuggestion] }

struct MentionDraft: Equatable {
    let range: NSRange
    let query: String

    static func current(in text: String, selection: NSRange) -> MentionDraft? {
        let ns = text as NSString
        guard selection.length == 0, selection.location != NSNotFound,
              selection.location <= ns.length, Range(selection, in: text) != nil else { return nil }
        let before = ns.substring(to: selection.location)
        let pattern = #"(?<![\p{L}\p{N}\p{M}_@./:+%=-])@([a-z0-9._]{1,20})$"#
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
              let match = regex.firstMatch(in: before, range: NSRange(location: 0, length: (before as NSString).length)),
              let queryRange = Range(match.range(at: 1), in: before) else { return nil }
        let previous = ns.substring(to: match.range.location).split(whereSeparator: \.isWhitespace).last.map(String.init) ?? ""
        if !previous.isEmpty, match.range.location > 0,
           let char = ns.substring(to: match.range.location).last, !char.isWhitespace,
           previous.range(of: #"(?:https?://|www\.|(?:(?:m|music)\.)?youtube\.com[/?#]|youtu\.be/)"#,
                          options: [.regularExpression, .caseInsensitive]) != nil { return nil }
        let suffix = ns.substring(from: selection.location)
        let suffixSize = suffix.range(of: #"^[a-z0-9._]*"#, options: [.regularExpression, .caseInsensitive])
            .map { (String(suffix[$0]) as NSString).length } ?? 0
        guard match.range.length - 1 + suffixSize <= 20 else { return nil }
        return MentionDraft(range: NSRange(location: match.range.location, length: match.range.length + suffixSize),
                            query: before[queryRange].lowercased())
    }

    func completing(_ text: String, with handle: String) -> (body: String, caret: NSRange)? {
        guard handle.range(of: "^[a-z0-9._]{3,20}$", options: .regularExpression) != nil,
              let target = Range(range, in: text) else { return nil }
        let after = text[target.upperBound...]
        let insertion = "@" + handle + (after.isEmpty ? " " : "")
        let updated = String(text[..<target.lowerBound]) + insertion + String(after)
        guard (updated as NSString).length <= 2000 else { return nil }
        return (updated, NSRange(location: range.location + (insertion as NSString).length, length: 0))
    }
}

// Recognize explicit tags, never email fragments or substrings of web links.
func nativeMentionRanges(_ text: String) -> [(range: NSRange, handle: String)] {
    let pattern = #"(?<![\p{L}\p{N}\p{M}_@./:+%=-])(?:https?://|www\.|(?:(?:m|music)\.)?youtube\.com(?=[/?#])|youtu\.be(?=/))[^\s<>"'“”‘’\\]+|(?<![\p{L}\p{N}\p{M}_@./:+%=-])@[a-z0-9._]{3,20}(?![a-z0-9._])"#
    guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return [] }
    let ns = text as NSString
    return regex.matches(in: text, range: NSRange(location: 0, length: ns.length)).compactMap {
        let token = ns.substring(with: $0.range)
        return token.hasPrefix("@") ? ($0.range, String(token.dropFirst()).lowercased()) : nil
    }
}

func mentionProfileHandle(_ url: URL) -> String? {
    guard url.scheme == "giver-mention", url.host == "profile", url.query == nil, url.fragment == nil else { return nil }
    let handle = String(url.path.dropFirst())
    return handle.range(of: "^[a-z0-9._]{3,20}$", options: .regularExpression) != nil ? handle : nil
}
