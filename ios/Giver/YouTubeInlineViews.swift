import SwiftUI

/// This is a link, not a player. No provider resource is loaded in this view.
struct NativeProviderHandoffView: View {
    let destination: NativeProviderHandoff
    var music = false
    @Environment(\.openURL) private var openURL
    #if DEBUG
    @State private var fixtureOpened: String?
    #endif
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                #if DEBUG
                if ProcessInfo.processInfo.arguments.contains("--giver-preview") {
                    fixtureOpened = destination.url.absoluteString
                    return
                }
                #endif
                openURL(destination.url)
            } label: {
                Label((music ? "Listen on " : "Open on ") + destination.service + " ↗", systemImage: "arrow.up.right.square")
                    .frame(minHeight: 44)
            }
            .buttonStyle(.bordered)
            .accessibilityIdentifier("native-provider-handoff-" + destination.service)
            .accessibilityHint("Leaves Giv’er and opens the external service")
            Text("External service opens only when you choose.").font(.caption2)
                .foregroundStyle(GiverColors.muted)
            #if DEBUG
            if let fixtureOpened {
                Text(fixtureOpened).accessibilityIdentifier("native-provider-fixture-opened")
            }
            #endif
        }
    }
}
