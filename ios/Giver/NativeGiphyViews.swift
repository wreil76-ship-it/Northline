import SwiftUI
import AVKit
import UIKit
import ImageIO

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
private enum NativeCommunitySource {
    case post(CommunityPostAttachment), library(CommunityBrowseAttachment)
    var asset:CommunityPostAsset { switch self { case .post(let value):return value.asset; case .library(let value):return value.asset } }
    var kind:CommunityAssetKind { switch self { case .post(let value):return value.kind; case .library(let value):return value.kind } }
    var approved:Bool { asset.status == "approved" }
    @MainActor func data(api:GiverAPI) async throws -> Data {
        switch self { case .post(let value):return try await api.communityAssetData(value)
        case .library(let value):return try await api.communityBrowseData(value) }
    }
    @MainActor func report(api:GiverAPI,category:String) async throws {
        switch self { case .post(let value):try await api.reportCommunityAsset(value,category:category)
        case .library(let value):try await api.reportCommunityBrowseAsset(value,category:category) }
    }
}
struct NativeCommunityAttachment: View {
    let api: GiverAPI
    private let attachment: NativeCommunitySource
    let allowAutomatic: Bool
    private let onReported: () -> Void
    init(api:GiverAPI,attachment:CommunityPostAttachment,allowAutomatic:Bool) {
        self.api=api; self.attachment = .post(attachment); self.allowAutomatic=allowAutomatic; self.onReported={}
    }
    init(api:GiverAPI,libraryAsset:CommunityBrowseAttachment,onReported:@escaping ()->Void) {
        self.api=api; self.attachment = .library(libraryAsset); self.allowAutomatic=true; self.onReported=onReported
    }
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
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-community-media") || ProcessInfo.processInfo.arguments.contains("--giver-preview-community-picker") {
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
        if ProcessInfo.processInfo.arguments.contains("--giver-preview-community-media") || ProcessInfo.processInfo.arguments.contains("--giver-preview-community-picker") {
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
                reported=true; reset(); onReported()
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
            let data=try await attachment.data(api:api)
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
    let attachment:NativeCommunitySource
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
                                do { try await attachment.report(api:api,category:category); onReported(); dismiss() }
                                catch { self.error=error.localizedDescription }
                            }
                        }.disabled(category.isEmpty || waiting)
                    }
                }.interactiveDismissDisabled(waiting)
        }
    }
}

// Only approved first-party community media. No provider, external browser,
// original file download, automatic upload, or background search.
struct NativeCommunityPicker: View {
    @ObservedObject var model:AppModel
    let accountID:String
    let onAttach:(CommunityBrowseAttachment)->Void
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var kind:CommunityAssetKind = .gif
    @State private var query=""
    @FocusState private var searchFocused:Bool
    @State private var submittedQuery=""
    @State private var requestID=UUID()
    @State private var items:[CommunityBrowseAttachment]=[]
    @State private var reportedIDs=Set<String>()
    @State private var loading=true
    @State private var error:String?
    private struct SearchRequest:Equatable { let kind:CommunityAssetKind; let term:String; let id:UUID }
    private var request:SearchRequest { .init(kind:kind,term:submittedQuery,id:requestID) }
    private var eligible:Bool { model.member?.id == accountID && model.member?.agePolicy?.restricted != true }
    var body:some View {
        NavigationStack {
            VStack(spacing:12) {
                Picker("Community media",selection:$kind) {
                    Text("GIFs").tag(CommunityAssetKind.gif)
                    Text("Memes").tag(CommunityAssetKind.meme)
                }.pickerStyle(.segmented).accessibilityIdentifier("community-picker-kind")
                HStack {
                    TextField("Search community media",text:$query)
                        .textFieldStyle(.roundedBorder).submitLabel(.search).focused($searchFocused)
                        .accessibilityIdentifier("community-picker-query")
                        .onSubmit(search)
                    Button("Search",action:search).accessibilityIdentifier("community-picker-search")
                        .disabled(query.unicodeScalars.count > 45 || !eligible)
                }
                ScrollView {
                    LazyVStack(alignment:.leading,spacing:16) {
                        if loading { ProgressView("Loading community media…") }
                        else if let error { Text(error).foregroundStyle(GiverColors.muted).accessibilityIdentifier("community-picker-error") }
                        else if items.isEmpty { Text("No approved community media found.").foregroundStyle(GiverColors.muted) }
                        if eligible && !loading {
                            ForEach(items.filter { $0.kind == kind }) { item in
                                VStack(alignment:.leading,spacing:8) {
                                    Text(item.asset.title).font(.headline)
                                    NativeCommunityAttachment(api:model.api,libraryAsset:item) { _ = reportedIDs.insert(item.id) }
                                    if !reportedIDs.contains(item.id) { Button {
                                        guard eligible, phase == .active, item.kind == kind, item.valid,
                                              items.contains(item), !reportedIDs.contains(item.id), !loading else { return }
                                        onAttach(item); dismiss()
                                    } label: {
                                        Text("Attach " + item.asset.title).frame(maxWidth:.infinity,minHeight:44)
                                            .contentShape(Rectangle())
                                    }.buttonStyle(.borderedProminent).tint(GiverColors.accent)
                                        .accessibilityIdentifier("attach-community-" + item.id) }
                                }.padding(12).background(GiverColors.panel,in:RoundedRectangle(cornerRadius:12))
                            }
                        }
                    }
                }
            }.padding(16).background(GiverColors.bg)
                .navigationTitle("Community GIFs and memes").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement:.cancellationAction) { Button("Close") { dismiss() } } }
        }
        .task(id:request) { await load(request) }
        .onChange(of:kind) { _,_ in searchFocused=false }
        .onChange(of:model.member?.id) { _,_ in if !eligible { items=[];dismiss() } }
        .onChange(of:model.member?.agePolicy?.access) { _,_ in if !eligible { items=[];dismiss() } }
    }
    private func search() {
        guard eligible, query.unicodeScalars.count <= 45 else { return }
        searchFocused=false;items=[]; loading=true; error=nil; submittedQuery=query; requestID=UUID()
    }
    private func load(_ value:SearchRequest) async {
        items=[]; loading=true; error=nil
        guard eligible else { loading=false; return }
        do {
            let results=try await model.api.searchCommunityAssets(value.term,kind:value.kind,accountID:accountID)
            guard !Task.isCancelled,eligible,value == request else { return }
            items=results.filter { !reportedIDs.contains($0.id) }; loading=false
        } catch {
            guard !Task.isCancelled,eligible,value == request else { return }
            items=[]; loading=false; self.error=error.localizedDescription
        }
    }
}
