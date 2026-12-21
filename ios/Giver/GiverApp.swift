import SwiftUI

@main struct GiverApp: App {
    var body: some Scene {
        WindowGroup { GiverRoot().tint(Color(red: 0.72, green: 0.16, blue: 0.19)) }
    }
}

@MainActor final class AppModel: ObservableObject {
    let api = GiverAPI()
    @Published var member: Member?
    @Published var starting = true
    @Published var notice: String?

    func restore() async {
        defer { starting = false }
        do { member = try await api.viewer() }
        catch { present(error) }
    }

    func present(_ error: Error) {
        if Task.isCancelled || (error as? URLError)?.code == .cancelled { return }
        if (error as? APIError)?.status == 401, member != nil {
            member = nil
            notice = "Your session expired. Please sign in again."
        } else {
            notice = error.localizedDescription
        }
    }
}

struct GiverRoot: View {
    @StateObject private var model = AppModel()
    var body: some View {
        Group {
            if model.starting {
                ProgressView("Connecting to Giv’er…")
            } else if let member = model.member {
                TabView {
                    NavigationStack { FeedScreen(model: model, member: member) }
                        .tabItem { Label("Home", systemImage: "house") }
                    NavigationStack { SafetyScreen(model: model) }
                        .tabItem { Label("Safety", systemImage: "shield") }
                    NavigationStack { AccountScreen(model: model, member: member) }
                        .tabItem { Label("Account", systemImage: "person.crop.circle") }
                }.id(member.id)
            } else {
                SignInScreen(model: model)
            }
        }
        .task { await model.restore() }
        .alert("Giv’er", isPresented: Binding(
            get: { model.notice != nil },
            set: { if !$0 { model.notice = nil } }
        )) { Button("OK") { model.notice = nil } } message: { Text(model.notice ?? "") }
    }
}

struct SignInScreen: View {
    @ObservedObject var model: AppModel
    @State private var login = ""
    @State private var password = ""
    @State private var waiting = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Image(systemName: "leaf.fill").font(.largeTitle).foregroundStyle(.tint)
                    Text("A Canadian town square").font(.title2.bold())
                    Text("Sign in with your existing Giv’er account.").foregroundStyle(.secondary)
                }
                Section("Sign in") {
                    TextField("Handle or email", text: $login)
                        .textContentType(.username)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("Password", text: $password).textContentType(.password)
                    Button(waiting ? "Signing in…" : "Sign in") {
                        waiting = true
                        Task {
                            defer { waiting = false }
                            do {
                                let member = try await model.api.signIn(login: login, password: password)
                                password = ""
                                model.member = member
                            } catch { model.present(error) }
                        }
                    }.disabled(waiting || login.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || password.isEmpty)
                }.disabled(waiting)
            }.navigationTitle("Giv’er")
        }
    }
}

struct FeedScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var tab: FeedTab = .latest
    @State private var posts: [Post] = []
    @State private var loading = true
    @State private var compose = false
    @State private var reportTarget: ReportTarget?
    @State private var blockTarget: Member?
    @State private var blocking = false
    @State private var generation = 0
    @State private var hiddenAuthors: Set<String> = []

    var body: some View {
        VStack(spacing: 0) {
            Picker("Feed", selection: $tab) {
                ForEach(FeedTab.allCases) { Text($0.rawValue.capitalized).tag($0) }
            }.pickerStyle(.segmented).padding()
            List {
                if loading && posts.isEmpty { ProgressView("Loading posts…") }
                if !loading && posts.isEmpty {
                    ContentUnavailableView("No posts yet", systemImage: "text.bubble",
                                           description: Text("Pull down to check for new posts."))
                }
                ForEach(posts) { post in
                    VStack(alignment: .leading, spacing: 9) {
                        HStack {
                            NavigationLink {
                                ProfileScreen(model: model, member: post.author)
                            } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(post.author.displayName).font(.headline)
                                    Text("@\(post.author.handle)").font(.subheadline).foregroundStyle(.secondary)
                                }
                            }.buttonStyle(.plain)
                            Spacer()
                            if member.id != post.author.id {
                                Menu {
                                    Button("Report post", systemImage: "flag") {
                                        reportTarget = ReportTarget(post: post, profile: false)
                                    }
                                    Button("Report account", systemImage: "flag") {
                                        reportTarget = ReportTarget(post: post, profile: true)
                                    }
                                    Button(role: .destructive) {
                                        blockTarget = post.author
                                    } label: { Label("Block @\(post.author.handle)", systemImage: "hand.raised") }
                                        .disabled(blocking)
                                } label: { Image(systemName: "ellipsis.circle").font(.title3).padding(6) }
                                    .accessibilityLabel("Safety actions for @\(post.author.handle)")
                            }
                        }
                        if !post.body.isEmpty { Text(post.body).textSelection(.enabled) }
                        if post.giphyId != nil || post.mediaId != nil {
                            Label(post.giphyId != nil ? "GIF available on the web" : "Image available on the web",
                                  systemImage: "photo").foregroundStyle(.secondary).font(.footnote)
                        }
                        Text("\(post.replyCount) replies · \(post.likeCount) reactions")
                            .font(.caption).foregroundStyle(.secondary)
                    }.padding(.vertical, 6)
                }
            }.listStyle(.plain).refreshable { await load(tab) }
        }
        .navigationTitle("Giv’er")
        .toolbar {
            Button("New post", systemImage: "square.and.pencil") { compose = true }
        }
        .task(id: tab) { await load(tab, clear: true) }
        .sheet(isPresented: $compose) {
            ComposeScreen(model: model) { Task { await load(tab) } }
        }
        .sheet(item: $reportTarget) { ReportScreen(model: model, target: $0) }
        .confirmationDialog("Block this account?", isPresented: Binding(
            get: { blockTarget != nil }, set: { if !$0 { blockTarget = nil } }
        ), presenting: blockTarget) { author in
            Button("Block @\(author.handle)", role: .destructive) {
                blocking = true
                Task {
                    defer { blocking = false }
                    do {
                        try await model.api.block(author.handle)
                        hiddenAuthors.insert(author.id)
                        posts.removeAll { $0.author.id == author.id }
                    } catch { model.present(error) }
                }
            }
        } message: { _ in Text("Blocking removes existing follow connections between you.") }
    }

    private func load(_ selection: FeedTab, clear: Bool = false) async {
        generation += 1
        let request = generation
        if clear { posts = [] }
        loading = true
        defer { if request == generation { loading = false } }
        do {
            let result = try await model.api.feed(selection)
            guard !Task.isCancelled, request == generation else { return }
            var seen = Set<String>()
            posts = result.filter { !hiddenAuthors.contains($0.author.id) && seen.insert($0.id).inserted }
        } catch {
            if request == generation { model.present(error) }
        }
    }
}

struct ComposeScreen: View {
    @ObservedObject var model: AppModel
    let didPublish: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var bodyText = ""
    @State private var waiting = false
    @State private var errorText: String?

    var body: some View {
        NavigationStack {
            Form {
                Section("Your post") {
                    TextEditor(text: $bodyText).frame(minHeight: 130).accessibilityLabel("Post text")
                    Text("\(bodyText.count) / 2000").foregroundStyle(.secondary)
                    if let errorText { Text(errorText).foregroundStyle(.red) }
                }.disabled(waiting)
                Section {
                    Text("If a post may contain private information, Giv’er asks you to edit it before trying again.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .navigationTitle("New post").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(waiting) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(waiting ? "Posting…" : "Full Send") {
                        waiting = true
                        Task {
                            defer { waiting = false }
                            do {
                                try await model.api.publish(bodyText)
                                didPublish()
                                dismiss()
                            } catch {
                                if (error as? APIError)?.status == 401 { dismiss(); model.present(error) }
                                else { errorText = error.localizedDescription }
                            }
                        }
                    }.disabled(waiting || bodyText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || bodyText.count > 2000)
                }
            }.interactiveDismissDisabled(waiting)
        }
    }
}

struct ReportTarget: Identifiable {
    let post: Post
    let profile: Bool
    var id: String { profile ? "profile:\(post.author.id)" : "post:\(post.id)" }
}

struct ReportScreen: View {
    @ObservedObject var model: AppModel
    let target: ReportTarget
    @Environment(\.dismiss) private var dismiss
    @State private var category: ReportCategory?
    @State private var details = ""
    @State private var waiting = false
    @State private var errorText: String?
    @State private var sent = false

    var body: some View {
        NavigationStack {
            Form {
                Section("Reporting") {
                    Text(target.profile ? "Account @\(target.post.author.handle)" : "Post by @\(target.post.author.handle)")
                    Picker("Reason", selection: $category) {
                        Text("Choose a reason").tag(ReportCategory?.none)
                        ForEach(ReportCategory.allCases) { Text($0.rawValue.capitalized).tag(Optional($0)) }
                    }
                    TextField("Details for the moderator (optional)", text: $details, axis: .vertical)
                    Text("Please don’t repeat someone’s private information in this field.").font(.footnote)
                }.disabled(waiting)
                if let errorText { Text(errorText).foregroundStyle(.red) }
            }
            .navigationTitle("Send a report").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(waiting) }
                ToolbarItem(placement: .confirmationAction) {
                    Button(waiting ? "Sending…" : "Send") {
                        guard let category else { return }
                        waiting = true
                        Task {
                            defer { waiting = false }
                            let input = ReportInput(targetType: target.profile ? "profile" : "post", category: category.rawValue,
                                                    details: details, postId: target.profile ? nil : target.post.id,
                                                    handle: target.profile ? target.post.author.handle : nil)
                            do { try await model.api.report(input); sent = true }
                            catch {
                                if (error as? APIError)?.status == 401 { dismiss(); model.present(error) }
                                else { errorText = error.localizedDescription }
                            }
                        }
                    }.disabled(category == nil || waiting || sent || details.count > 500)
                }
            }.interactiveDismissDisabled(waiting)
            .alert("Report sent", isPresented: $sent) {
                Button("Done") { dismiss() }
            } message: { Text("You can check its status in the Safety Center.") }
        }
    }
}

struct SafetyScreen: View {
    @ObservedObject var model: AppModel
    @State private var reports: [SafetyReport] = []
    @State private var loading = true

    var body: some View {
        List {
            Section("My reports") {
                if loading && reports.isEmpty { ProgressView("Loading reports…") }
                if !loading && reports.isEmpty { Text("No reports filed. Pull down to refresh.").foregroundStyle(.secondary) }
                ForEach(reports) { report in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(report.category.capitalized).font(.headline)
                        Text("\(report.target_type.capitalized) · \(report.status.capitalized)")
                            .foregroundStyle(.secondary)
                        if let outcome = report.outcome { Text("Outcome: \(outcome)") }
                        if let note = report.moderator_note { Text("Moderator note: \(note)") }
                    }
                }
            }
        }.navigationTitle("Safety Center").task { await load() }.refreshable { await load() }
    }

    private func load() async {
        defer { loading = false }
        do { reports = try await model.api.reports() }
        catch { model.present(error) }
    }
}

struct AccountScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var waiting = false
    @State private var showDelete = false
    var body: some View {
        Form {
            Section("Signed in") {
                NavigationLink {
                    ProfileScreen(model: model, member: member)
                } label: {
                    VStack(alignment: .leading) {
                        Text(member.displayName).font(.headline)
                        Text("@\(member.handle)").foregroundStyle(.secondary)
                    }
                }
            }
            Section {
                Button(waiting ? "Signing out…" : "Sign out", role: .destructive) {
                    waiting = true
                    Task {
                        defer { waiting = false }
                        do { try await model.api.signOut(); model.member = nil }
                        catch { model.present(error) }
                    }
                }.disabled(waiting)
            }
            Section("Account data") {
                Button("Delete account", role: .destructive) { showDelete = true }.disabled(waiting)
            }
        }.navigationTitle("Account")
            .sheet(isPresented: $showDelete) { DeleteAccountScreen(model: model, member: member) }
    }
}

struct ProfileScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @State private var data: ProfileResponse?
    @State private var failed = false

    var body: some View {
        List {
            Section {
                Text(member.displayName).font(.title.bold())
                Text("@\(member.handle)").foregroundStyle(.secondary)
                if let profile = data?.profile {
                    if !profile.bio.isEmpty { Text(profile.bio) }
                    if let following = profile.following, let followers = profile.followers {
                        Text("\(following) Crew · \(followers) Crowd").font(.subheadline)
                            .accessibilityLabel("Crew: \(following) accounts this person follows. Crowd: \(followers) accounts following this person.")
                    }
                    if !profile.canView { Label("Posts are private", systemImage: "lock") }
                } else if failed {
                    Button("Try again") { Task { await load() } }
                } else {
                    ProgressView("Loading profile…")
                }
            }
            if let data, data.profile.canView {
                Section("Posts") {
                    if data.posts.isEmpty { Text("No posts yet.").foregroundStyle(.secondary) }
                    ForEach(data.posts) { post in
                        if !post.body.isEmpty { Text(post.body) }
                        else { Label("Media post", systemImage: "photo") }
                    }
                }
            }
        }.navigationTitle("Profile").task { await load() }.refreshable { await load() }
    }

    private func load() async {
        failed = false
        do { data = try await model.api.profile(member.handle) }
        catch {
            failed = true
            model.present(error)
        }
    }
}

struct DeleteAccountScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @Environment(\.dismiss) private var dismiss
    @State private var confirmation = ""
    @State private var waiting = false
    @State private var errorText: String?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("This permanently deletes your Giv’er account, including on the web. You can’t undo it.")
                    TextField("Type \(member.handle) to confirm", text: $confirmation)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().disabled(waiting)
                    if let errorText { Text(errorText).foregroundStyle(.red) }
                }
                Section {
                    Button(waiting ? "Deleting…" : "Permanently delete account", role: .destructive) {
                        waiting = true
                        Task {
                            defer { waiting = false }
                            do {
                                try await model.api.deleteAccount(confirmation: confirmation)
                                dismiss()
                                model.member = nil
                            } catch {
                                if (error as? APIError)?.status == 401 { dismiss(); model.present(error) }
                                else { errorText = error.localizedDescription }
                            }
                        }
                    }.disabled(waiting || confirmation != member.handle)
                }
            }.navigationTitle("Delete account").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() }.disabled(waiting) }
                }.interactiveDismissDisabled(waiting)
        }
    }
}
