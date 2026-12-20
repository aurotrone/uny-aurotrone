import AppKit
import Foundation
import SwiftUI
import Testing
@testable import Aurotrone

/// Renders of the sign-in-first Aurotrone ID screens with fixture data (opt-in render sandbox).
@MainActor
struct AurotroneIDSignInRenderTests {
    private static let label = "Sign-in-first Aurotrone ID · real view · FIXTURE data · not live"
    private static let mac = "Josh’s Mac Studio"

    @Test(.enabled(if: ProcessInfo.processInfo.environment["AUROTRONE_ONBOARDING_RENDER_DIR"] != nil))
    func `account switch picker and no auros render`() async throws {
        let output = try OnboardingRenderTests.outputDirectory()
        let cases: [(String, OnboardingAurotroneIDStep)] = [
            ("switch-picker", .auros(account: "sam@example.test", auros: [
                .init(id: "studio", name: "studio.example.test", relationship: "Owner", online: true),
                .init(id: "team", name: "team.example.test", relationship: "Operator", online: true),
            ])),
            ("switch-no-auros", .problem(.notInvited(account: "sam@example.test"))),
        ]
        for (name, step) in cases {
            for dark in [false, true] {
                let model = OnboardingAurotroneIDModel(service: RenderService(step: step), onJoined: { _ in })
                await model.begin(.connect)?.value
                try #require(model.step == step)
                // Closing a capture invokes onDisappear, which cancels the model; each appearance needs its own.
                try OnboardingRenderTests.capture(
                    OnboardingAurotroneIDView(model: model),
                    name: name,
                    label: Self.label,
                    output: output,
                    width: 574,
                    dark: dark)
                model.cancel()
            }
        }
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["AUROTRONE_ONBOARDING_RENDER_DIR"] != nil))
    func `onboarding pages offer Aurotrone ID sign in`() throws {
        let output = try OnboardingRenderTests.outputDirectory()
        let state = AppState(preview: true)
        state.connectionMode = .unconfigured
        state.isPaused = true
        let view = OnboardingView(state: state, gatewaySelectionPersister: { true }, dashboardHandoffOpener: { _ in })
        let height = OnboardingView.contentHeight(for: OnboardingView.windowHeight)
        try OnboardingRenderTests.capturePage(
            view.pageView(for: view.welcomePageIndex, contentHeight: height),
            name: "mac-a02-where",
            label: Self.label,
            output: output)
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["AUROTRONE_ONBOARDING_RENDER_DIR"] != nil))
    func `sign in first sheet steps render`() async throws {
        let output = try OnboardingRenderTests.outputDirectory()
        let auro = "studio-k7x2q.crabd.me"
        let cases: [(String, OnboardingAurotroneIDStep)] = [
            ("mac-a03-sign-in", .signIn),
            ("mac-a04-signing-in", .signingIn),
            ("mac-a05-auro-picker", .auros(account: "owner@example.test", auros: [
                .init(id: "studio", name: auro, relationship: "Owner", online: true),
                .init(id: "team", name: "team-k7x2q.crabd.me", relationship: "Member", online: true),
                .init(id: "lab", name: "lab-k7x2q.crabd.me", relationship: "Owner", online: false),
            ])),
            ("mac-a06-choose-approval", .chooseApproval(auro: auro, device: Self.mac)),
            ("mac-a07-compare-code", .deviceCompareCode(
                auro: auro, device: Self.mac, code: "482 913", approvalURL: URL(string: "https://\(auro)/"),
                confirmed: false, member: false)),
            ("mac-a08-compare-code-confirmed", .deviceCompareCode(
                auro: auro, device: Self.mac, code: "482 913", approvalURL: URL(string: "https://\(auro)/"),
                confirmed: true, member: false)),
            ("mac-a09-owner-connected", .ownerConnected(
                auro: auro, device: Self.mac, approvedWith: "Approved from your other device")),
            ("mac-b02-kit-connected", .ownerConnected(
                auro: auro, device: Self.mac, approvedWith: "Approved with your recovery kit")),
            ("mac-f01-auro-offline", .problem(.auroOffline(auro: "lab-k7x2q.crabd.me"))),
            ("mac-f02-denied", .problem(.denied(auro: auro))),
            ("mac-f03-expired", .problem(.expired(auro: auro))),
            ("mac-f04-kit-invalid", .problem(.kitInvalid(auro: auro))),
            ("mac-f05-no-auros", .problem(.notInvited(account: "sam@example.test"))),
            ("mac-h01-add-member-device", .addMemberDevice(auro: "team-k7x2q.crabd.me", device: Self.mac)),
            ("mac-h02-member-compare-code", .deviceCompareCode(
                auro: "team-k7x2q.crabd.me", device: Self.mac, code: "482 913",
                approvalURL: URL(string: "https://team-k7x2q.crabd.me/"), confirmed: false, member: true)),
            ("mac-h03-member-device-connected", .memberConnected(
                auro: "team-k7x2q.crabd.me", device: Self.mac, role: nil)),
            ("mac-g01-invite-entry", .inviteEntry),
            ("mac-g03-member-request", .memberRequest(
                auro: "team-k7x2q.crabd.me", device: Self.mac, account: "sam@example.test")),
            ("mac-g04-member-pending", .memberPending(auro: "team-k7x2q.crabd.me", device: Self.mac)),
            ("mac-g05-member-connected", .memberConnected(
                auro: "team-k7x2q.crabd.me", device: Self.mac, role: "Operator")),
            ("mac-g06-invite-invalid", .problem(.inviteInvalid)),
            ("mac-g07-invite-expired", .problem(.inviteExpired(auro: "team-k7x2q.crabd.me"))),
            ("mac-f07-sign-in-failed", .problem(.signInFailed)),
        ]
        // The recovery-kit entry step is not rendered here: NSSecureTextField layout blocks on the
        // window server lookup this sandbox denies.
        for (name, step) in cases {
            let model = OnboardingAurotroneIDModel(service: RenderService(step: step), onJoined: { _ in })
            await model.begin(.connect)?.value
            try #require(model.step == step)
            try OnboardingRenderTests.capture(
                OnboardingAurotroneIDView(model: model), name: name, label: Self.label, output: output,
                width: 574, dark: false)
            model.cancel()
        }
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["AUROTRONE_ONBOARDING_RENDER_DIR"] != nil))
    func `failed primary migration offers retry`() async throws {
        let output = try OnboardingRenderTests.outputDirectory()
        let step = OnboardingAurotroneIDStep.ownerConnected(
            auro: "studio.example.test", device: "Fixture Mac", approvedWith: "Approved with your recovery kit")
        let model = OnboardingAurotroneIDModel(service: RenderService(step: step), onJoined: { _ in
            throw PrimaryGatewayControlError.persistenceFailed
        })
        await model.begin(.connect)?.value
        try #require(model.error != nil)
        try OnboardingRenderTests.capture(
            OnboardingAurotroneIDView(model: model), name: "migration-save-failure", label: Self.label,
            output: output, width: 574, dark: false)
        model.cancel()
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["AUROTRONE_ONBOARDING_RENDER_DIR"] != nil))
    func `settings section and confirmations render`() throws {
        let output = try OnboardingRenderTests.outputDirectory()
        let auro = "studio-k7x2q.crabd.me"
        let model = AurotroneIDSettingsModel(store: MacAurotroneIDDeviceStore(
            defaults: UserDefaults(suiteName: "ocid-render-\(UUID().uuidString)") ?? .standard,
            databaseURL: FileManager.default.temporaryDirectory.appendingPathComponent("unused.sqlite")))
        for (name, presentation) in [
            ("mac-d01-settings-migrate", AurotroneIDSettingsPresentation.migrate(
                auro: "studio.tail0000.ts.net", route: "Tailscale", address: "studio.tail0000.ts.net")),
            ("mac-e01-settings-owner", .owner(
                auro: auro, device: Self.mac, runsTools: true, approvedWith: "Approved from your other device",
                needsSignIn: false)),
            ("mac-e04-settings-owner-tools-off", .owner(
                auro: auro, device: Self.mac, runsTools: false, approvedWith: "Approved with your recovery kit",
                needsSignIn: true)),
            ("mac-g08-settings-member", .member(
                auro: "team-k7x2q.crabd.me", device: Self.mac, approvedWith: "Added with an invite",
                needsSignIn: false)),
            ("mac-h04-settings-member-device", .member(
                auro: "team-k7x2q.crabd.me", device: Self.mac, approvedWith: "Approved from your other device",
                needsSignIn: false)),
            ("mac-g09-settings-member-pending", .pendingJoin(auro: "team-k7x2q.crabd.me")),
        ] {
            try OnboardingRenderTests.capture(
                Form { AurotroneIDSettingsSection(presentation: presentation, model: model) }.formStyle(.grouped),
                name: name, label: Self.label, output: output, width: 640, dark: false)
        }
        for (name, kind) in [
            ("mac-d02-migrate-confirm", AurotroneIDSettingsModel.Confirmation.migrate(
                auro: "studio.tail0000.ts.net", route: "Tailscale", address: "studio.tail0000.ts.net")),
            ("mac-e02-stop-tools-confirm", .stopTools(auro: auro, device: Self.mac)),
            ("mac-e05-start-tools-confirm", .startTools(auro: auro, device: Self.mac)),
            ("mac-e03-remove-mac-confirm", .remove(auro: auro, device: Self.mac)),
        ] {
            try OnboardingRenderTests.capture(
                AurotroneIDConfirmationSheet(kind: kind, confirm: {}), name: name, label: Self.label,
                output: output, width: 480, dark: false)
        }
    }
}

@MainActor
private struct RenderService: OnboardingAurotroneIDService {
    let unavailableReason: String? = nil
    let step: OnboardingAurotroneIDStep

    func start(_: OnboardingAurotroneIDIntent) async throws -> OnboardingAurotroneIDStep {
        self.step
    }

    func perform(_ action: OnboardingAurotroneIDAction) async throws -> OnboardingAurotroneIDStep {
        // The approval wait stays pending until the render cancels it.
        if case .checkApproval = action { try await Task.sleep(for: .seconds(3600)) }
        return self.step
    }

    func cancel() {}
}
