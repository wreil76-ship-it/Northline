import Foundation

/// Window-width policy rather than a fixed device model or screen orientation.
/// No user information is used here; narrow iPad windows and large accessibility
/// text keep the original horizontally scrollable navigation.
struct GiverTabletLayout {
    let isPad: Bool
    let width: CGFloat
    let accessibilityText: Bool

    var usesSidebar: Bool { isPad && width >= 820 && !accessibilityText }
    var sidebarWidth: CGFloat { 206 }
    var readingWidth: CGFloat { 860 }
}
