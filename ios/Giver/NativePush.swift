import SwiftUI
import UIKit
import UserNotifications

private enum PushRegistrationError: LocalizedError {
    case denied, unavailable, timedOut, busy
    var errorDescription: String? {
        switch self {
        case .denied: return "Notifications are off in iOS Settings. Enable them there and try again."
        case .unavailable: return "Push notifications aren't available for this build yet."
        case .timedOut: return "Device registration timed out. Try again when you're connected."
        case .busy: return "Notification settings are updating. Try again in a moment."
        }
    }
}

final class GiverPushDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        let token = deviceToken.map { String(format: "%02x", $0) }.joined()
        Task { @MainActor in NativePushCoordinator.shared.registered(token) }
    }
    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        Task { @MainActor in NativePushCoordinator.shared.failed() }
    }
    // Payloads are generic, never member names, IDs, or message/post text.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                           withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .list])
    }
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                           withCompletionHandler completionHandler: @escaping () -> Void) {
        let kind = response.notification.request.content.userInfo["kind"] as? String
        Task { @MainActor in
            if let kind, ["dm", "reply", "follower", "radar"].contains(kind) {
                NativePushCoordinator.shared.destination = kind
            }
        }
        completionHandler()
    }
}

@MainActor final class NativePushCoordinator: ObservableObject {
    static let shared = NativePushCoordinator()
    @Published var destination: String?
    @Published private(set) var busy = false
    private var waiter: CheckedContinuation<String, Error>?
    private var registration: UUID?
    private var timeout: Task<Void, Never>?
    private var accountGeneration = UUID()
    private var activeMemberId: String?
    static let environment: String = {
        #if DEBUG
        return "sandbox"
        #else
        return "production"
        #endif
    }()

    func attach(_ memberId: String) {
        if activeMemberId != memberId {
            accountGeneration = UUID()
            activeMemberId = memberId
        }
    }
    func detach(_ memberId: String) {
        guard activeMemberId == memberId else { return }
        activeMemberId = nil
        accountGeneration = UUID()
        destination = nil
        failed()
    }
    // Stop local delivery immediately when sign-out is requested. If the
    // network is unavailable the existing app keeps the member signed in,
    // and a later foreground refresh can restore their chosen preferences.
    func beginSignOut(_ memberId: String) {
        detach(memberId)
        UIApplication.shared.unregisterForRemoteNotifications()
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        UNUserNotificationCenter.current().removeAllPendingNotificationRequests()
    }
    private func permitted(_ status: UNAuthorizationStatus) -> Bool {
        status == .authorized || status == .provisional || status == .ephemeral
    }
    private func requestToken() async throws -> String {
        guard waiter == nil else { throw PushRegistrationError.busy }
        let id = UUID()
        registration = id
        return try await withCheckedThrowingContinuation { continuation in
            waiter = continuation
            UIApplication.shared.registerForRemoteNotifications()
            timeout?.cancel()
            timeout = Task { @MainActor [weak self] in
                do { try await Task.sleep(for: .seconds(12)) } catch { return }
                guard let self, self.registration == id else { return }
                self.complete(.failure(PushRegistrationError.timedOut))
            }
        }
    }
    func registered(_ value: String) {
        guard !value.isEmpty else { failed(); return }
        complete(.success(value))
    }
    func failed() { complete(.failure(PushRegistrationError.unavailable)) }
    private func complete(_ result: Result<String, Error>) {
        timeout?.cancel(); timeout = nil
        registration = nil
        let previous = waiter
        waiter = nil
        previous?.resume(with: result)
    }
    private func checkAccount(_ memberId: String, generation: UUID) throws {
        guard activeMemberId == memberId, accountGeneration == generation, !Task.isCancelled else {
            throw CancellationError()
        }
    }

    // Foreground refresh applies only to an already opted-in session.
    func refresh(api: GiverAPI, memberId: String) async {
        attach(memberId)
        guard !busy else { return }
        busy = true
        defer { busy = false }
        let generation = accountGeneration
        do {
            let status = try await api.pushStatus()
            try checkAccount(memberId, generation: generation)
            guard status.available, status.environment == Self.environment, status.preferences.enabled else { return }
            let permission = await UNUserNotificationCenter.current().notificationSettings()
            try checkAccount(memberId, generation: generation)
            if !permitted(permission.authorizationStatus) {
                try await api.setPushPreferences(.off, memberId: memberId, token: nil, environment: Self.environment)
                return
            }
            let token = try await requestToken()
            try checkAccount(memberId, generation: generation)
            try await api.setPushPreferences(status.preferences, memberId: memberId, token: token, environment: Self.environment)
        } catch { /* best effort, explicit saves display their own errors */ }
    }

    func save(api: GiverAPI, memberId: String, preferences: PushPreferences) async throws {
        attach(memberId)
        guard !busy else { throw PushRegistrationError.busy }
        busy = true
        defer { busy = false }
        let generation = accountGeneration
        if !preferences.enabled {
            try await api.setPushPreferences(.off, memberId: memberId, token: nil, environment: Self.environment)
            return
        }
        let status = try await api.pushStatus()
        try checkAccount(memberId, generation: generation)
        guard status.available, status.environment == Self.environment else { throw PushRegistrationError.unavailable }
        let center = UNUserNotificationCenter.current()
        let permission = await center.notificationSettings()
        try checkAccount(memberId, generation: generation)
        if permission.authorizationStatus == .notDetermined {
            guard try await center.requestAuthorization(options: [.alert, .sound]) else { throw PushRegistrationError.denied }
        } else if !permitted(permission.authorizationStatus) {
            try await api.setPushPreferences(.off, memberId: memberId, token: nil, environment: Self.environment)
            throw PushRegistrationError.denied
        }
        try checkAccount(memberId, generation: generation)
        let token = try await requestToken()
        try checkAccount(memberId, generation: generation)
        try await api.setPushPreferences(preferences, memberId: memberId, token: token, environment: Self.environment)
    }
}

struct PushSettingsScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    @ObservedObject private var coordinator = NativePushCoordinator.shared
    @State private var preferences = PushPreferences.off
    @State private var loaded: PushPreferences?
    @State private var available = false
    @State private var loading = true
    @State private var errorText: String?
    @State private var success = false
    var body: some View {
        Form {
            Section {
                Toggle("Direct messages", isOn: $preferences.dm)
                Toggle("Replies to your posts", isOn: $preferences.reply)
                Toggle("New followers", isOn: $preferences.follower)
                Toggle("Radar posts", isOn: Binding(get: { preferences.radar == true }, set: { preferences.radar = $0 }))
                Button("Save notification settings") {
                    success = false; errorText = nil
                    let choice = preferences
                    Task {
                        do {
                            try await coordinator.save(api: model.api, memberId: member.id, preferences: choice)
                            loaded = choice; success = true
                        } catch { errorText = error.localizedDescription }
                    }
                }.disabled(loading || coordinator.busy || (preferences.enabled && !available) || preferences == loaded)
                if success { Text("Notification settings saved.").foregroundStyle(.secondary) }
                if let errorText { Text(errorText).foregroundStyle(.red) }
                if !loading && !available {
                    Text("Push notifications aren’t available for this build yet. Your in-app activity still works.").foregroundStyle(.secondary)
                }
            } footer: {
                Text("Off by default. Choose your categories, then save. Alerts contain no member names, messages or post text. Settings apply to this signed-in device. Radar sends alerts only for people you have explicitly placed on your radar.")
            }.disabled(loading || coordinator.busy)
            Section {
                Button("Open iPhone notification settings") {
                    guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                    UIApplication.shared.open(url)
                }
            }
        }
        .navigationTitle("Push notifications")
        .task {
            do {
                let status = try await model.api.pushStatus()
                preferences = status.preferences
                loaded = status.preferences
                available = status.available && status.environment == NativePushCoordinator.environment
            } catch { errorText = error.localizedDescription }
            loading = false
        }
    }
}
