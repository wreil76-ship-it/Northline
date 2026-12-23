import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
#if canImport(Glibc)
import Glibc
#else
import Darwin
#endif

@main struct NativeResetProbe {
    @MainActor static func main() async {
        let env = ProcessInfo.processInfo.environment
        guard GiverAPI.production.absoluteString == "https://joingiver.ca",
              let raw = env["GIVER_TEST_ORIGIN"], let origin = URL(string: raw),
              origin.scheme == "http", origin.host == "127.0.0.1", let password = env["GIVER_TEST_PASSWORD"] else {
            print("Isolated native test origin required"); exit(1)
        }
        // Use the exact default configuration the iOS client uses. This
        // process is isolated with synthetic credentials and loopback only.
        let api = GiverAPI(base: origin)
        var stage = "availability"
        do {
            guard try await api.emailRecoveryAvailable() else { print("Native availability failed"); exit(1) }
            stage = "email login"
            let member = try await api.signIn(login: "RESET@GIVER.TEST", password: password)
            guard member.handle == "resetowner" else { exit(1) }
            print("Exact Beta6 native email login succeeded")
            let historical = env["EXPECT_AUTH_BUG"] == "1"
            stage = "prefixed username login"
            if historical {
                do {
                    _ = try await api.signIn(login: "@resetowner", password: password)
                    print("Historical @handle should fail"); exit(1)
                } catch let error as APIError {
                    guard error.status == 401 else { throw error }
                }
            } else {
                let result = try await api.signIn(login: "@ResetOwner", password: password)
                guard result.handle == "resetowner" else { exit(1) }
            }
            print("Exact Beta6 native prefixed username expectation met")
            stage = "bare username login"
            let result = try await api.signIn(login: "resetowner", password: password)
            guard result.handle == "resetowner" else { exit(1) }
            print("Exact Beta6 native bare username login succeeded")
        } catch let error as APIError {
            let reason = error.message == "Sign in could not be completed." ? "viewer missing after successful auth" : "server response"
            print("Native URLSession \(stage): HTTP \(error.status) (\(reason))")
            exit(1)
        } catch let error as URLError {
            print("Native URLSession \(stage): transport code \(error.code.rawValue)")
            exit(1)
        } catch {
            print("Native URLSession \(stage): unexpected error category")
            exit(1)
        }
    }
}
