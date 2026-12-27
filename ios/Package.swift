// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "GiverCore",
    platforms: [.macOS(.v13), .iOS(.v17)],
    targets: [
        .target(name: "GiverCore", path: "Giver", exclude: ["GiverApp.swift", "NativeGiphyViews.swift", "GiverSupportViews.swift", "GiverAgeViews.swift", "GiverMentionViews.swift", "YouTubeInlineViews.swift", "SocialVideoInlineViews.swift", "SafeShareConversionPanel.swift", "NativePush.swift", "Giver.entitlements", "PrivacyInfo.xcprivacy", "Assets.xcassets"], sources: ["GiverAPI.swift", "NativeGiphyClient.swift", "GiverSupport.swift", "YouTubeLink.swift", "SocialVideo.swift", "PublicShareProtection.swift", "GiverMention.swift", "GiverTabletLayout.swift"]),
        .testTarget(name: "GiverCoreTests", dependencies: ["GiverCore"], path: "Tests")
    ]
)
