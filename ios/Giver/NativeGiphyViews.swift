import SwiftUI
import AVKit
import UIKit

struct NativeGiphyCredit: View {
    var body: some View {
        Image("GiphyCredit").resizable().scaledToFit().frame(width: 150, height: 20)
            .padding(5).background(.black, in: RoundedRectangle(cornerRadius: 4))
            .accessibilityLabel("Powered by GIPHY")
    }
}

struct NativeGiphyAttribution: View {
    let gif: GiphyItem
    var body: some View {
        if let creator = gif.creator {
            Text("GIPHY: " + creator).font(.caption2).foregroundStyle(GiverColors.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
        if let source = gif.sourceHost {
            Text("Source: " + source).font(.caption2).foregroundStyle(GiverColors.muted)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct NativeGiphyStill: View {
    let url: URL?
    let client: NativeGiphyClient
    var label: String = "GIF preview"
    @State private var image: UIImage?
    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFit().accessibilityLabel(label) }
            else { Color.clear.overlay(Image(systemName: "photo").foregroundStyle(GiverColors.muted)).accessibilityLabel(label) }
        }
        .task(id: url) {
            image = nil
            guard let url, let data = try? await client.image(url), !Task.isCancelled else { return }
            image = UIImage(data: data)
        }
        .onDisappear { image = nil }
    }
}

struct NativeGIFPicker: View {
    let api: GiverAPI
    let select: (GiphyItem) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""
    @State private var term = ""
    @State private var gifs: [GiphyItem] = []
    @State private var loading = true
    @State private var errorText: String?
    @State private var refreshID = UUID()
    private let client = NativeGiphyClient.shared
    private let columns = [GridItem(.flexible()), GridItem(.flexible())]

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack {
                        TextField("Search GIFs", text: $query).textFieldStyle(.roundedBorder)
                            .submitLabel(.search).onSubmit(search)
                            .onChange(of: query) { _, value in if value.count > 50 { query = String(value.prefix(50)) } }
                        Button("Search", action: search)
                    }
                    if term.isEmpty { Text("Trending").font(.caption).foregroundStyle(GiverColors.muted) }
                    if loading { ProgressView("Loading GIFs…") }
                    if let errorText {
                        Text(errorText).foregroundStyle(.red)
                        Button("Try again") { refreshID = UUID() }
                    } else if !loading && gifs.isEmpty { Text("No GIFs found.") }
                    LazyVGrid(columns: columns, spacing: 8) {
                        ForEach(gifs) { gif in
                            Button {
                                select(gif)
                                dismiss()
                            } label: {
                                VStack(alignment: .leading, spacing: 3) {
                                    NativeGiphyStill(url: gif.thumbnail, client: client, label: gif.accessibleDescription)
                                        .frame(height: 116).frame(maxWidth: .infinity)
                                        .background(GiverColors.soft).clipShape(RoundedRectangle(cornerRadius: 8))
                                    NativeGiphyAttribution(gif: gif)
                                }
                            }.buttonStyle(.plain)
                                .accessibilityLabel([gif.accessibleDescription, gif.attribution].compactMap { $0 }.joined(separator: ", "))
                        }
                    }
                }.padding(16)
            }
            .safeAreaInset(edge: .bottom) { NativeGiphyCredit().padding(6) }
            .navigationTitle("GIFs")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
            .task(id: refreshID) { await load() }
            .onDisappear { gifs = [] }
        }
    }
    private func search() {
        term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        refreshID = UUID()
    }
    private func load() async {
        let requested = refreshID
        loading = true; errorText = nil; gifs = []
        defer { if requested == refreshID && !Task.isCancelled { loading = false } }
        do {
            let config = try await api.nativeGiphyConfig()
            guard let key = config.pickerKey, !key.isEmpty, let feedKey = config.feedKey, !feedKey.isEmpty, feedKey != key else { throw GiphyNativeError.unavailable }
            let result = try await client.search(term, key: key)
            guard requested == refreshID, !Task.isCancelled else { return }
            gifs = result
        } catch {
            if requested == refreshID && !Task.isCancelled {
                errorText = (error as? GiphyNativeError)?.localizedDescription ?? "GIF search could not load. Please try again."
            }
        }
    }
}

private struct GIFPlayerView: UIViewRepresentable {
    let url: URL
    let playing: Bool
    final class Coordinator {
        let player = AVQueuePlayer()
        var looper: AVPlayerLooper?
        var current: URL?
    }
    final class PlayerSurface: UIView {
        override class var layerClass: AnyClass { AVPlayerLayer.self }
        var playerLayer: AVPlayerLayer { layer as! AVPlayerLayer }
    }
    func makeCoordinator() -> Coordinator { Coordinator() }
    func makeUIView(context: Context) -> PlayerSurface {
        let view = PlayerSurface()
        view.playerLayer.videoGravity = .resizeAspect
        view.playerLayer.player = context.coordinator.player
        return view
    }
    func updateUIView(_ uiView: PlayerSurface, context: Context) {
        let coordinator = context.coordinator
        if coordinator.current != url {
            coordinator.player.pause()
            coordinator.looper = nil
            coordinator.player.removeAllItems()
            coordinator.player.isMuted = true
            let asset = AVURLAsset(url: url, options: [AVURLAssetHTTPCookiesKey: []])
            coordinator.looper = AVPlayerLooper(player: coordinator.player, templateItem: AVPlayerItem(asset: asset))
            coordinator.current = url
        }
        if playing { coordinator.player.play() } else { coordinator.player.pause() }
    }
    static func dismantleUIView(_ uiView: PlayerSurface, coordinator: Coordinator) {
        coordinator.player.pause()
        coordinator.looper = nil
        coordinator.player.removeAllItems()
        uiView.playerLayer.player = nil
    }
}

struct NativeGiphyAttachment: View {
    let api: GiverAPI
    let id: String
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase
    @State private var gif: GiphyItem?
    @State private var choice: Bool?
    @State private var failed = false
    @State private var visible = false
    private let client = NativeGiphyClient.shared
    private var wantsPlayback: Bool { choice ?? !reduceMotion }
    private var playing: Bool { visible && phase == .active && wantsPlayback }
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let gif {
                if playing, let clip = gif.clip {
                    GIFPlayerView(url: clip, playing: playing).frame(height: 220)
                        .background(GiverColors.soft)
                        .accessibilityLabel(gif.accessibleDescription)
                } else {
                    NativeGiphyStill(url: gif.still ?? gif.thumbnail, client: client, label: gif.accessibleDescription)
                        .frame(height: 160).frame(maxWidth: .infinity)
                }
                if gif.clip != nil { Button(wantsPlayback ? "Pause GIF" : "Play GIF") { choice = !wantsPlayback }.font(.caption) }
                NativeGiphyAttribution(gif: gif)
            } else if failed {
                Text("GIF unavailable").font(.caption).foregroundStyle(GiverColors.muted)
            } else {
                ProgressView("Loading GIF…").font(.caption)
            }
            NativeGiphyCredit()
        }
        .task(id: id) {
            gif = nil; failed = false; choice = nil; visible = true
            do {
                let config = try await api.nativeGiphyConfig()
                guard let key = config.feedKey, !key.isEmpty, key != config.pickerKey else { throw GiphyNativeError.unavailable }
                let result = try await client.item(id, key: key)
                guard !Task.isCancelled else { return }
                gif = result; failed = result == nil
            } catch { if !Task.isCancelled { failed = true } }
        }
        .onChange(of: reduceMotion) { _, _ in choice = nil }
        .onDisappear { visible = false; gif = nil; choice = nil }
    }
}
