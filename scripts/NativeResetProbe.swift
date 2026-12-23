import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

@main struct NativeResetProbe {
    @MainActor static func main() async {
        let env = ProcessInfo.processInfo.environment
        guard GiverAPI.production.absoluteString == "https://joingiver.ca",
              let raw = env["GIVER_TEST_ORIGIN"], let origin = URL(string: raw),
              origin.scheme == "http", origin.host == "127.0.0.1", let password = env["GIVER_TEST_PASSWORD"] else {
            fatalError("Isolated native test origin required")
        }
        let api = GiverAPI(base: origin, configuration: .ephemeral)
        do {
            let member = try await api.signIn(login: "RESET@GIVER.TEST", password: password)
            guard member.handle == "resetowner" else { fatalError("Unexpected synthetic member") }
            try await api.signOut()
            let historical = env["EXPECT_AUTH_BUG"] == "1"
            if historical {
                do {
                    _ = try await api.signIn(login: "@resetowner", password: password)
                    fatalError("Historical @handle should fail")
                } catch let error as APIError {
                    guard error.status == 401 else { throw error }
                }
            } else {
                let result = try await api.signIn(login: "@ResetOwner", password: password)
                guard result.handle == "resetowner" else { fatalError("Unexpected synthetic member") }
                try await api.signOut()
            }
            let result = try await api.signIn(login: "resetowner", password: password)
            guard result.handle == "resetowner" else { fatalError("Unexpected synthetic member") }
            try await api.signOut()
        } catch {
            // No passwords, account values, provider payloads, or raw errors.
            fatalError("Native URLSession login regression failed")
        }
    }
}
