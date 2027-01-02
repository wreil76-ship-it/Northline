import SwiftUI
import AVKit
import UIKit
import ImageIO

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

// Community assets are authenticated, first-party WebP. Decode one bounded
// frame at a time off the main actor, never a whole expanded frame array.
private actor CommunityWebPFrames {
    let count: Int
    private let source: CGImageSource
    private let maximumDimension: Int
    init?(data:Data,kind:CommunityAssetKind) {
        guard CommunityPostAttachment.validBytes(data),
              let source=CGImageSourceCreateWithData(data as CFData,[kCGImageSourceShouldCache:false] as CFDictionary) else { return nil }
        let count=CGImageSourceGetCount(source)
        guard (1...(kind == .gif ? 64 : 1)).contains(count) else { return nil }
        self.count=count; self.source=source; maximumDimension=kind.maximumDimension
    }
    func frame(at index:Int) -> (image:CGImage,seconds:Double)? {
        guard (0..<count).contains(index),
              let properties=CGImageSourceCopyPropertiesAtIndex(source,index,nil) as? [CFString:Any],
              let width=properties[kCGImagePropertyPixelWidth] as? Int,
              let height=properties[kCGImagePropertyPixelHeight] as? Int,
              (1...maximumDimension).contains(width), (1...maximumDimension).contains(height),
              let image=CGImageSourceCreateImageAtIndex(source,index,[kCGImageSourceShouldCache:false] as CFDictionary),
              (1...maximumDimension).contains(image.width), (1...maximumDimension).contains(image.height),
              let pixels=CGContext(data:nil,width:image.width,height:image.height,bitsPerComponent:8,
                  bytesPerRow:0,space:CGColorSpaceCreateDeviceRGB(),
                  bitmapInfo:CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        // Force decode on the serialized actor. The displayed CGImage has its
        // own bounded bitmap, rather than retaining ImageIO's possibly lazy
        // shared source while a later animated frame is being decoded.
        pixels.draw(image,in:CGRect(x:0,y:0,width:image.width,height:image.height))
        guard let detached=pixels.makeImage() else { return nil }
        let metadata=properties[kCGImagePropertyWebPDictionary] as? [CFString:Any]
        let global=CGImageSourceCopyProperties(source,nil) as? [CFString:Any]
        let webp=global?[kCGImagePropertyWebPDictionary] as? [CFString:Any]
        let frameInfo=webp?[kCGImagePropertyWebPFrameInfoArray] as? [[CFString:Any]]
        let info=frameInfo.flatMap { $0.indices.contains(index) ? $0[index] : nil }
        let delay=(metadata?[kCGImagePropertyWebPUnclampedDelayTime] as? Double) ??
                  (info?[kCGImagePropertyWebPUnclampedDelayTime] as? Double) ??
                  (metadata?[kCGImagePropertyWebPDelayTime] as? Double) ??
                  (info?[kCGImagePropertyWebPDelayTime] as? Double) ?? 0.1
        return (detached,delay.isFinite ? min(1,max(0.04,delay)) : 0.1)
    }
}
struct NativeCommunityAttachment: View {
    let api: GiverAPI
    let attachment: CommunityPostAttachment
    let allowAutomatic: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase
    @State private var visible=false
    @State private var inViewport=false
    @State private var requested=false
    @State private var choice:Bool?
    @State private var failed=false
    @State private var reporting=false
    @State private var reported=false
    @State private var decoder:CommunityWebPFrames?
    @State private var frameCount=0
    @State private var image:UIImage?
    @State private var stillImage:UIImage?
    @State private var frameIndex=0
    @State private var requestID=UUID()
    private var effectiveReduceMotion:Bool {
        #if DEBUG
        // The two isolated preview test modes deliberately represent the two
        // motion settings, regardless of the CI host's accessibility preset.
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-community-media") {
            return ProcessInfo.processInfo.arguments.contains("--giver-preview-community-reduced-motion")
        }
        #endif
        return reduceMotion
    }
    private var active:Bool { visible && inViewport && phase == .active && !reporting && !reported }
    private var canLoad:Bool { active && (requested || (allowAutomatic && attachment.approved)) }
    private var wantsPlayback:Bool { choice ?? !effectiveReduceMotion }
    private var playing:Bool {
        active && allowAutomatic && attachment.kind == .gif && frameCount > 1 && wantsPlayback
    }
    private var loadKey:String { canLoad ? requestID.uuidString : "" }
    private var playbackKey:String { playing ? requestID.uuidString : "" }
    private var label:String { attachment.asset.title.isEmpty ? "Community " + attachment.kind.label : attachment.asset.title }
    private var accessiblePlayback:String {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-community-media") {
            return playing ? "Playing frame \(frameIndex) of \(frameCount)" : "Still frame \(frameIndex) of \(frameCount)"
        }
        #endif
        return playing ? "Playing" : "Still"
    }
    var body:some View {
        VStack(alignment:.leading,spacing:4) {
            if !reported {
                Group {
                    if let image {
                        Image(uiImage:image).resizable().scaledToFit()
                            .accessibilityLabel(label).accessibilityValue(accessiblePlayback)
                            .accessibilityIdentifier("community-asset-" + attachment.asset.id)
                    } else if failed {
                        Button("Retry " + attachment.kind.label) { requested=true; failed=false; requestID=UUID() }
                            .accessibilityIdentifier("community-retry-" + attachment.asset.id)
                    } else if canLoad {
                        ProgressView().accessibilityLabel("Loading " + attachment.kind.label)
                    } else {
                        Button("Show " + attachment.kind.label) { requested=true; requestID=UUID() }
                    }
                }
                .frame(maxWidth:.infinity)
                .frame(height:min(attachment.kind == .gif ? 260 : 320,
                                  max(96,240 * CGFloat(attachment.asset.height) / CGFloat(attachment.asset.width))))
                .background(GiverColors.soft).clipShape(RoundedRectangle(cornerRadius:10))
                .background(GeometryReader { geometry in
                    let rect=geometry.frame(in:.global)
                    Color.clear.onAppear { measure(rect) }
                        .onChange(of:rect) { _,value in measure(value) }
                })
                HStack(spacing:12) {
                    if frameCount > 1 && attachment.kind == .gif {
                        Button { choice = !wantsPlayback } label: {
                            Text(wantsPlayback ? "Pause GIF" : "Play GIF")
                                .foregroundStyle(GiverColors.accent)
                                .frame(minWidth:44,minHeight:44)
                                .contentShape(Rectangle())
                        }.buttonStyle(.plain)
                            .accessibilityIdentifier("community-toggle-" + attachment.asset.id)
                    }
                    if let by=attachment.asset.uploadedBy { Text("Uploaded by @" + by).foregroundStyle(GiverColors.muted) }
                    Spacer(minLength:0)
                    Button { reporting=true } label: {
                        Image(systemName:"flag").frame(minWidth:44,minHeight:44)
                    }.buttonStyle(.plain).accessibilityLabel("Report this " + attachment.kind.label)
                }.font(.caption)
                if !attachment.approved {
                    Text("Awaiting review. Other members cannot see this " + attachment.kind.label + " yet.")
                        .font(.caption).foregroundStyle(GiverColors.muted)
                }
                if failed { Text(attachment.kind.label + " unavailable or could not load.").font(.caption).foregroundStyle(GiverColors.muted) }
            } else { Text(attachment.kind.label + " reported.").font(.caption).foregroundStyle(GiverColors.muted) }
        }
        .task(id:loadKey) { await load() }
        .task(id:playbackKey) { await play() }
        .onAppear { visible=true }
        .onDisappear { visible=false; reset() }
        .onChange(of:phase) { _,value in if value != .active { reset() } }
        .onChange(of:effectiveReduceMotion) { _,value in choice=nil; if value { image=stillImage; frameIndex=0 } }
        .sheet(isPresented:$reporting) {
            CommunityAssetReportScreen(api:api,attachment:attachment) {
                reported=true; reset()
            }
        }
    }
    private func measure(_ rect:CGRect) {
        // Account for the current active window, not a cached screen size.
        let windows=UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            .filter { $0.activationState == .foregroundActive }.flatMap { $0.windows }
        let bounds=windows.first(where:{ $0.isKeyWindow })?.bounds ?? UIScreen.main.bounds
        let intersection=rect.intersection(bounds)
        inViewport = !intersection.isNull && intersection.height >= min(rect.height, 24) && intersection.width > 0
    }
    private func reset() {
        requestID=UUID(); requested=false; choice=nil; decoder=nil; image=nil; stillImage=nil; frameCount=0; failed=false; frameIndex=0
    }
    private func load() async {
        guard canLoad, decoder == nil, !failed else { return }
        let id=requestID
        do {
            let data=try await api.communityAssetData(attachment)
            guard !Task.isCancelled,canLoad,requestID == id else { return }
            guard let decoded=CommunityWebPFrames(data:data,kind:attachment.kind),
                  let first=await decoded.frame(at:0) else { throw URLError(.cannotDecodeContentData) }
            guard !Task.isCancelled,canLoad,requestID == id else { return }
            let photo=UIImage(cgImage:first.image)
            stillImage=photo; image=photo; frameIndex=0
            decoder=decoded; frameCount=decoded.count
        } catch { if !Task.isCancelled,requestID == id { failed=true } }
    }
    private func play() async {
        guard playing,let decoder else {
            image=stillImage; frameIndex=0; return
        }
        let id=requestID
        var index=0
        while !Task.isCancelled && playing && requestID == id {
            guard let frame=await decoder.frame(at:index) else {
                if !Task.isCancelled,requestID == id { frameCount=1; image=stillImage; frameIndex=0 }
                return
            }
            guard !Task.isCancelled,playing,requestID == id else { return }
            image=UIImage(cgImage:frame.image); frameIndex=index
            do { try await Task.sleep(nanoseconds:UInt64(frame.seconds*1_000_000_000)) } catch { return }
            index=(index+1)%frameCount
        }
    }
}
private struct CommunityAssetReportScreen: View {
    let api:GiverAPI
    let attachment:CommunityPostAttachment
    let onReported:()->Void
    @Environment(\.dismiss) private var dismiss
    @State private var category=""
    @State private var waiting=false
    @State private var error:String?
    var body:some View {
        NavigationStack {
            Form {
                Picker("Reason",selection:$category) {
                    Text("Choose a reason").tag("")
                    Text("Child Safety / Sexual Exploitation").tag("child_safety")
                    ForEach(ReportCategory.allCases) { Text($0.title).tag($0.rawValue) }
                }.disabled(waiting)
                if category == "child_safety" {
                    Text("Report this existing attachment only. Do not copy, download or forward suspected abusive material.").font(.footnote)
                }
                if let error { Text(error).foregroundStyle(.red) }
            }.navigationTitle("Report " + attachment.kind.label)
                .toolbar {
                    ToolbarItem(placement:.cancellationAction) { Button("Cancel") { dismiss() }.disabled(waiting) }
                    ToolbarItem(placement:.confirmationAction) {
                        Button(waiting ? "Sending…" : "Send") {
                            waiting=true; error=nil
                            Task {
                                defer { waiting=false }
                                do { try await api.reportCommunityAsset(attachment,category:category); onReported(); dismiss() }
                                catch { self.error=error.localizedDescription }
                            }
                        }.disabled(category.isEmpty || waiting)
                    }
                }.interactiveDismissDisabled(waiting)
        }
    }
}
