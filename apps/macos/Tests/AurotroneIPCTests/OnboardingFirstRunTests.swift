import Foundation
import Testing
@testable import Aurotrone

@MainActor
struct OnboardingFirstRunTests {
    @Test(arguments: [AppState.ConnectionMode.unconfigured, .local, .remote])
    func `unseen first run presents native choice without marking onboarding complete`(mode: AppState.ConnectionMode) {
        var presented = false
        var completed = false
        OnboardingFirstRun.presentIfNeeded(
            connectionMode: mode,
            onboardingSeen: false,
            onboardingVersion: 0,
            markComplete: { completed = true },
            show: { presented = true })
        #expect(presented)
        #expect(!completed)
    }

    @Test(arguments: [AppState.ConnectionMode.unconfigured, .local, .remote])
    func `completed setup is not presented again including Set up later`(mode: AppState.ConnectionMode) {
        var presented = false
        OnboardingFirstRun.presentIfNeeded(
            connectionMode: mode,
            onboardingSeen: true,
            onboardingVersion: currentOnboardingVersion,
            markComplete: {},
            show: { presented = true })
        #expect(!presented)
    }

    @Test func `retired auro opens recovery instead of first run or preferred experience after restart`() {
        for seen in [false, true] {
            var events: [String] = []
            OnboardingFirstRun.presentIfNeeded(
                connectionMode: .unconfigured,
                onboardingSeen: seen,
                onboardingVersion: 0,
                removedAuro: true,
                markComplete: { events.append("complete") },
                show: { events.append("show") },
                openDashboard: { events.append("dashboard") },
                showRemoval: { events.append("recovery") })
            #expect(events == ["recovery"])
        }
    }

    @Test func `joined auro finishes an unfinished first run into its dashboard`() {
        // Regression: a Mac joined over Aurotrone ID reopened setup on the AI page, whose
        // admin-only Gateway check its member key cannot pass, and Next stayed disabled.
        for seen in [false, true] {
            var events: [String] = []
            OnboardingFirstRun.presentIfNeeded(
                connectionMode: .remote,
                onboardingSeen: seen,
                onboardingVersion: 0,
                joinedAuro: true,
                markComplete: { events.append("complete") },
                show: { events.append("show") },
                openDashboard: { events.append("dashboard") })
            #expect(events == (seen ? [] : ["complete", "dashboard"]))
        }
    }

    @Test func `joined auro is only the remote primary the Aurotrone ID route serves`() {
        let serves: (URL) -> Bool = { $0.host == "auro.example" }
        #expect(MacAurotroneIDJoinCompletion.primaryIsJoinedAuro(
            mode: .remote, remoteUrl: "wss://auro.example", serves: serves))
        #expect(!MacAurotroneIDJoinCompletion.primaryIsJoinedAuro(
            mode: .remote, remoteUrl: "wss://other.example", serves: serves))
        #expect(!MacAurotroneIDJoinCompletion.primaryIsJoinedAuro(
            mode: .local, remoteUrl: "wss://auro.example", serves: serves))
    }

    @Test func `joined auro onboarding has no AI setup page`() {
        let aiSetup = OnboardingFirstRun.Page.aiSetup.rawValue
        #expect(!OnboardingView.pageOrder(for: .remote, requiresCLIInstall: false, joinedAuro: true)
            .contains(aiSetup))
        #expect(OnboardingView.pageOrder(for: .remote, requiresCLIInstall: false).contains(aiSetup))
    }

    @Test func `superseded dashboard open reads as reconnecting with Aurotrone ID guidance`() {
        // Regression: a joined Mac showed "Swift.CancellationError error 1" and SSH tunnel advice.
        let superseded = DashboardManager.failureCopy(error: CancellationError(), joinedAuro: true)
        #expect(superseded.title == "Reconnecting to the Gateway")
        #expect(!superseded.message.contains("CancellationError"))
        #expect(superseded.detail?.contains("Reset Remote Tunnel") == false)
        #expect(superseded.detail?.contains("Aurotrone ID") == true)
        let failed = DashboardManager.failureCopy(error: URLError(.timedOut), joinedAuro: false)
        #expect(failed.title == "Dashboard unavailable")
        #expect(failed.detail?.contains("Reset Remote Tunnel") == true)
    }

    @Test func `joining a auro commits the primary before completing setup and opening the dashboard`() async throws {
        var events: [String] = []
        try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
            do { try MacAurotroneIDJoinCompletion.finish(
                auro: "auro.example",
                markOnboardingComplete: { events.append("complete") },
                closeOnboarding: { events.append("close") },
                selectPrimary: { events.append("primary:\($0)") },
                refreshEndpoint: { events.append("refresh") },
                openDashboard: {
                    events.append("dashboard")
                    done.resume()
                }) } catch { done.resume(throwing: error) }
        }
        #expect(events == ["primary:auro.example", "complete", "close", "refresh", "dashboard"])
    }

    @Test func `failed migration preserves credentials and leaves join incomplete`() async throws {
        let configPath = TestIsolation.tempConfigPath()
        defer { try? FileManager.default.removeItem(atPath: configPath) }
        try await TestIsolation.withIsolatedState(env: ["AUROTRONE_CONFIG_PATH": configPath]) {
            let original: [String: Any] = ["gateway": ["mode": "remote", "remote": [
                "url": "wss://previous.example", "token": "existing-token", "password": "existing-password",
            ]]]
            try JSONSerialization.data(withJSONObject: original).write(to: URL(fileURLWithPath: configPath))
            var attempts = 0
            let state = AppState(preview: true, gatewayConfigSaver: { _, _ in
                attempts += 1
                return false
            })
            state._testEnableGatewayConfigSync()
            var effects: [String] = []
            #expect(throws: PrimaryGatewayControlError.persistenceFailed) {
                try MacAurotroneIDJoinCompletion.finish(
                    auro: "auro.example",
                    markOnboardingComplete: { effects.append("complete") },
                    closeOnboarding: { effects.append("close") },
                    selectPrimary: { try MacAurotroneIDJoinCompletion.selectPrimary($0, state: state) },
                    refreshEndpoint: { effects.append("refresh") },
                    openDashboard: { effects.append("dashboard") })
            }
            await Task.yield()
            #expect(attempts == 1)
            #expect(effects.isEmpty)
            #expect(state.remoteToken == "existing-token")
            #expect(state.remoteUrl == "wss://previous.example")
            let remote = (AurotroneConfigFile.loadDict()["gateway"] as? [String: Any])?["remote"] as? [String: Any]
            #expect(remote?["token"] as? String == "existing-token")
            #expect(remote?["password"] as? String == "existing-password")
        }
    }
}
