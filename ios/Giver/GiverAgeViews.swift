import SwiftUI
struct GiverAgeScreen: View {
    @ObservedObject var model: AppModel
    let member: Member
    let policy: AgePolicyState
    @State private var eligibility = ""
    @State private var recoveryPassword = ""
    @State private var recoveryCodes: [String] = []
    @State private var busy = false
    @State private var errorText: String?
    @State private var showDelete = false
    @State private var showRecovery = false
    var body: some View {
        Form {
            Section(policy.access == .declare ? "Confirm your eligibility" : "Account access restricted") {
                Text("Giv’er is currently for adults 18 and older. We keep your self-declared eligibility and declaration time, not your birth date or identity documents.")
                if policy.canRedeclare {
                    Picker("Age eligibility", selection:$eligibility) {
                        Text("Choose an option").tag("")
                        Text("I am 18 or older").tag("adult")
                        Text("I am under 18").tag("ineligible")
                    }
                    Text("Choose carefully. Contact support to correct a mistake.")
                    Button("Confirm eligibility") { Task { await declare() } }.disabled(busy || eligibility.isEmpty)
                } else {
                    Text("Account controls remain available. If you made a mistake or have reached the eligible age, contact support.")
                }
            }
            Section("Account data") {
                Button(role: .destructive) { showDelete = true } label: {
                    Text("Delete account")
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .accessibilityIdentifier("account-deletion-open")
                .accessibilityHint("Opens password confirmation. No account is deleted yet.")
                .disabled(busy)
                Text("Requires your current password and a separate confirmation.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            Section("Account controls") {
                Button("Account recovery") { showRecovery = true }
                Text("Regenerate your recovery codes if you reset your password or lost the old ones. This invalidates the previous set.")
                    .font(.caption).foregroundStyle(.secondary)
                if !recoveryCodes.isEmpty {
                    ForEach(recoveryCodes.indices, id: \.self) { index in
                        Text(recoveryCodes[index]).font(.system(.body, design: .monospaced)).textSelection(.enabled)
                    }
                    Button("I saved my new recovery codes") { recoveryCodes = [] }
                } else {
                    SecureField("Current password", text: $recoveryPassword).textContentType(.password)
                    Button("Regenerate recovery codes") { Task { await regenerateCodes() } }.disabled(busy || recoveryPassword.isEmpty)
                }
                Link("Download your data on the website", destination: URL(string:"https://joingiver.ca")!)
                Link("Contact Giv’er Support", destination: URL(string:"https://joingiver.ca/support")!)
                Link("Privacy & Safety Charter", destination: URL(string:"https://joingiver.ca/charter")!)
                Button("Sign out", role: .destructive) {
                    busy = true
                    Task {
                        defer { busy = false }
                        do { NativePushCoordinator.shared.beginSignOut(member.id); try await model.api.signOut(); model.member = nil }
                        catch { errorText = error.localizedDescription }
                    }
                }.disabled(busy)
            }

            if let errorText { Text(errorText).foregroundStyle(.red) }
        }
        .navigationTitle("Giv’er")
        .sheet(isPresented:$showDelete) { DeleteAccountScreen(model:model,member:member) }
        .navigationDestination(isPresented:$showRecovery) { EmailRecoveryScreen(model:model) }
    }
    @MainActor private func regenerateCodes() async {
        busy = true; errorText = nil
        defer { recoveryPassword = ""; busy = false }
        do { recoveryCodes = try await model.api.regenerateOwnRecoveryCodes(password:recoveryPassword) }
        catch { errorText = error.localizedDescription }
    }
    @MainActor private func declare() async {
        busy = true; errorText = nil
        defer { eligibility = ""; busy = false }
        do { model.member = try await model.api.declareAge(eligibility: eligibility) }
        catch { errorText = error.localizedDescription }
    }

}
