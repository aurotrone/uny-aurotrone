import Foundation
import AurotroneKit
import Testing
@testable import Aurotrone

@MainActor
struct OnboardingAurotroneIDRenderTests {
    @Test(.enabled(if: !AurotroneIDNodeNativeEndpoint.isPackaged &&
            ProcessInfo.processInfo.environment["AUROTRONE_ONBOARDING_RENDER_DIR"] != nil))
    func `unpackaged production invitation entry renders unavailable`() throws {
        let output = try OnboardingRenderTests.outputDirectory()
        for dark in [false, true] {
            let model = OnboardingAurotroneIDModel(service: OnboardingNodeInvitationService())
            #expect(model.begin(.joinNode) == nil)
            try #require(model.unavailableReason != nil)
            try #require(model.step == .nodeInvitation)
            try OnboardingRenderTests.capture(
                OnboardingAurotroneIDView(model: model),
                name: "id-node-unavailable",
                label: "Production availability gate · native transport not packaged · no enrollment",
                output: output,
                width: 574,
                dark: dark)
            model.cancel()
        }
    }

    @Test(.enabled(if: ProcessInfo.processInfo.environment["AUROTRONE_ONBOARDING_RENDER_DIR"] != nil))
    func `native ID screens render with explicit fixture data`() async throws {
        let output = try OnboardingRenderTests.outputDirectory()
        let approval = URL(string: "https://fixture.example.test/access")
        let cases: [(String, OnboardingAurotroneIDStep)] = [
            ("id-node-invitation", .nodeInvitation),
            ("id-node-connecting", .nodeConnection(auro: "studio-fixture", connected: false)),
            ("id-node-connected", .nodeConnection(auro: "studio-fixture", connected: true)),
            ("id-sign-in", .signIn),
            ("id-auros", .auros(account: "owner@example.test", auros: [
                .init(id: "studio", name: "studio-fixture", relationship: "Owner", online: true),
                .init(id: "team", name: "team-fixture", relationship: "Operator", online: true),
                .init(id: "laptop", name: "laptop-fixture", relationship: "Owner", online: false),
            ])),
            ("id-recovery-kit", .recoveryKit(hostname: "studio-fixture", saved: false)),
            (
                "id-add-mac",
                .addMac(
                    auro: "studio-fixture",
                    device: "Example Mac",
                    capabilities: """
                    Run commands, share the screen, use the camera and show notifications, \
                    subject to your permissions.
                    """)),
            ("id-compare-code", .compareCode(
                auro: "studio-fixture", device: "Example Mac", code: "482 913", approvalURL: approval)),
            ("id-chat-approval", .chatAccess(auro: "studio-fixture", approvalURL: approval)),
            ("id-connected", .connected(auro: "studio-fixture")),
            ("id-reachable", .reachable(hostname: "studio-fixture")),
        ]
        let dependencies = [
            "id-node-invitation": "real invitation/Discovery enrollment acceptance",
            "id-node-connecting": "real native node handshake",
            "id-node-connected": "real native node handshake and invocation",
            "id-sign-in": "native account callback",
            "id-auros": "native account callback and authenticated auro-list wiring",
            "id-recovery-kit": "owner signer/kit custody",
            "id-add-mac": "#194201/#196445 enrollment wiring",
            "id-compare-code": "#194201/#196445 enrollment wiring",
            "id-chat-approval": "member/operator enrollment",
            "id-connected": "#194201/#196445 enrollment wiring and member/operator enrollment",
            "id-reachable": "owner signer/kit custody and native account callback",
        ]
        for (name, step) in cases {
            let dependency = try #require(dependencies[name])
            for dark in [false, true] {
                let model = OnboardingAurotroneIDModel(service: RenderService(step: step))
                await model.begin(.connect)?.value
                try #require(model.step == step)
                try OnboardingRenderTests.capture(
                    OnboardingAurotroneIDView(model: model),
                    name: name,
                    label: "Native sheet · FIXTURE data\nMissing: \(dependency)",
                    output: output,
                    width: 574,
                    dark: dark)
                model.cancel()
            }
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

    func perform(_: OnboardingAurotroneIDAction) async throws -> OnboardingAurotroneIDStep {
        self.step
    }

    func cancel() {}
}
