import Foundation
import AurotroneKit
import Testing
@testable import Aurotrone

@MainActor
struct OnboardingNodeInvitationServiceTests {
    @Test
    func `production invitation availability follows native packaging`() async {
        let service = OnboardingNodeInvitationService()
        let model = OnboardingAurotroneIDModel(service: service)
        #expect((model.unavailableReason == nil) == AurotroneIDNodeNativeEndpoint.isPackaged)
        let start = model.begin(.joinNode)
        #expect((start != nil) == AurotroneIDNodeNativeEndpoint.isPackaged)
        await start?.value
        #expect(model.step == .nodeInvitation)
        model.cancel()
    }

    @Test
    func `unpackaged invitation entry does not read clipboard or request enrollment`() {
        let service = OnboardingNodeInvitationService(
            databaseURL: URL(fileURLWithPath: "/unused-node-enrollment.sqlite"),
            unavailableReason: "Native transport is not packaged.",
            readInvitation: {
                Issue.record("Unavailable enrollment must not read the clipboard")
                throw CocoaError(.featureUnsupported)
            },
            describeNode: {
                Issue.record("Unavailable enrollment must not prepare node capabilities")
                throw CocoaError(.featureUnsupported)
            },
            install: { _ in Issue.record("Unavailable enrollment must not install a node") },
            isConnected: { _ in false })
        let model = OnboardingAurotroneIDModel(service: service)
        #expect(model.begin(.joinNode) == nil)
        #expect(model.step == .nodeInvitation)
        #expect(model.perform(.pasteNodeInvitation(discoveryOrigin: "https://discovery.example")) == nil)
        #expect(model.perform(.requestNode) == nil)
        #expect(model.error == nil)
    }

    private struct PendingV2: AurotroneIDNodeEnrollmentHTTP {
        func send(_ request: URLRequest) throws -> AurotroneIDNodeEnrollmentHTTPResponse {
            #expect(request.value(forHTTPHeaderField: "authorization") == nil)
            if request.httpMethod == "POST" {
                #expect(request.url?.path == "/v2/auros/test/join-requests")
                let data = try #require(request.httpBody)
                let json = try #require(JSONSerialization.jsonObject(with: data) as? [String: Any])
                let body = try #require(json["request"] as? [String: Any])
                let target = try #require(body["target"] as? [String: Any])
                #expect(target["role"] as? String == "node")
                #expect(target["accountId"] == nil)
                return .init(status: 201, body: Data(#"{"requestId":"receipt"}"#.utf8))
            }
            #expect(request.url?.path == "/v2/auros/test/join-requests/receipt")
            return .init(status: 200, body: Data("{}".utf8))
        }
    }

    @Test func `a v2 invitation signs the commands without account credentials and never installs while pending`()
        async throws
    {
        let key = String(repeating: "A", count: 43)
        let link = "aurotrone-node://auro.example.test/join#v=2&auroId=test&generation=g1&bindingDigest=\(key)" +
            "&inviteId=be6d608a-6460-4a87-83f6-7b40a3dbc31e&secret=\(key)"
        let service = OnboardingNodeInvitationService(
            databaseURL: URL(fileURLWithPath: "/unused.sqlite"),
            readInvitation: { link },
            describeNode: {
                try AurotroneIDNodeEnrollmentDescription(
                    displayName: "Fixture Mac", platform: "macos", commands: ["system.run"], caps: ["system"])
            },
            http: PendingV2(),
            install: { _ in Issue.record("A pending node is not approved") },
            isConnected: { _ in false })
        let review = try await service.perform(.pasteNodeInvitation(discoveryOrigin: "https://discovery.example.test"))
        #expect(review == .addMac(auro: "auro.example.test", device: "Fixture Mac", capabilities: "system.run"))
        let compare = try await service.perform(.requestNode)
        guard case let .compareCode(_, _, code, _) = compare else {
            Issue.record("Missing comparison code")
            return
        }
        #expect(code.count == 9)
        #expect(try await service.perform(.checkApproval) == compare)
        service.cancel()
        await #expect(throws: AurotroneIDNodeEnrollmentError.notAdmitted) { try await service.perform(.checkApproval) }
    }

    private struct Fixture: Decodable {
        struct Invite: Decodable { let link: String }
        struct Key: Decodable { let seed_hex: String }
        let now: Int64
        let node_invite: Invite
        let node_key: Key
    }

    @Test
    func `invitation origin is used when none is entered, and an entered origin is validated first`() async throws {
        let fixtureURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("shared/AurotroneKit/Tests/AurotroneKitTests/Fixtures/AurotroneIDNodeEnrollment.json")
        let fixture = try JSONDecoder().decode(Fixture.self, from: Data(contentsOf: fixtureURL))
        let carried = fixture.node_invite.link + "&d=https%3A%2F%2Fcarried.example"
        var pasted = carried
        let service = OnboardingNodeInvitationService(
            databaseURL: URL(fileURLWithPath: "/unused-node-enrollment.sqlite"),
            readInvitation: { pasted },
            describeNode: {
                try AurotroneIDNodeEnrollmentDescription(
                    displayName: "Build node", platform: "macos", commands: [], caps: [])
            },
            install: { _ in Issue.record("Reviewing an invitation must not install a node") },
            isConnected: { _ in false })
        let hostname = try AurotroneIDNodeEnrollmentLink(carried).hostname
        let expected = OnboardingAurotroneIDStep.addMac(auro: hostname, device: "Build node", capabilities: "")
        #expect(try await service.perform(.pasteNodeInvitation(discoveryOrigin: "")) == expected)
        #expect(try await service
            .perform(.pasteNodeInvitation(discoveryOrigin: "https://override.example")) == expected)
        await #expect(throws: AurotroneIDNodeEnrollmentError.invalidLink) {
            try await service.perform(.pasteNodeInvitation(discoveryOrigin: "http://override.example"))
        }
        pasted = fixture.node_invite.link
        await #expect(throws: AurotroneIDNodeEnrollmentError.discoveryOriginRequired) {
            try await service.perform(.pasteNodeInvitation(discoveryOrigin: ""))
        }
        service.cancel()
    }

    @Test(arguments: [false, true])
    func `owner-approved invitation installs once and cancellation rejects a late descriptor`(
        cancel: Bool) async throws
    {
        let fixtureURL = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("shared/AurotroneKit/Tests/AurotroneKitTests/Fixtures/AurotroneIDNodeEnrollment.json")
        let bytes = try Data(contentsOf: fixtureURL)
        let fixture = try JSONDecoder().decode(Fixture.self, from: bytes)
        let json = try #require(try JSONSerialization.jsonObject(with: bytes) as? [String: Any])
        let response = try JSONSerialization.data(withJSONObject: #require(json["response"]))
        let hex = Array(fixture.node_key.seed_hex)
        let seed = Data(stride(from: 0, to: hex.count, by: 2).compactMap {
            UInt8(String(hex[$0...($0 + 1)]), radix: 16)
        })
        #expect(seed.count == 32)
        let root = try URL(fileURLWithPath: #require(ProcessInfo.processInfo.environment["TMPDIR"]))
            .appendingPathComponent("node-invitation-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let database = root.appendingPathComponent("node.sqlite")
        let http = DescriptorGate(response: response)
        var installed: [MacNodeAurotroneIDTarget] = []
        var connected = false
        let service = OnboardingNodeInvitationService(
            databaseURL: database,
            readInvitation: { fixture.node_invite.link },
            describeNode: {
                try AurotroneIDNodeEnrollmentDescription(
                    displayName: "Build node", platform: "linux", commands: ["system.run"], caps: ["system"])
            },
            identityStore: { _ in FixtureIdentity(seed: seed) },
            http: http,
            now: { fixture.now },
            install: { installed.append($0) },
            isConnected: { _ in connected })
        let model = OnboardingAurotroneIDModel(service: service)
        #expect(model.accountUnavailableReason != nil)
        await model.begin(.joinNode)?.value
        #expect(model.step == .nodeInvitation)
        await model.perform(.pasteNodeInvitation(discoveryOrigin: "https://discovery.example"))?.value
        await model.perform(.requestNode)?.value
        let hostname = try AurotroneIDNodeEnrollmentLink(fixture.node_invite.link).hostname
        try #require(model.step == .compareCode(auro: hostname, device: "Build node", code: "168017", approvalURL: nil))
        await http.waitForDescriptor()
        #expect(installed.isEmpty)
        let approval = model.perform(.checkApproval)
        if cancel { model.cancel() }
        await http.release()
        await approval?.value
        #expect(installed.count == (cancel ? 0 : 1))
        if cancel {
            #expect(model.step == .signIn)
            #expect(model.error == nil)
        } else {
            #expect(model.step == .nodeConnection(auro: hostname, connected: false))
            connected = true
            await model.perform(.checkApproval)?.value
            #expect(model.step == .nodeConnection(auro: hostname, connected: true))
            #expect(installed.count == 1)
            await model.perform(.requestChat)?.value
            #expect(model.error != nil)
            #expect(model.step == .nodeConnection(auro: hostname, connected: true))
            model.cancel()
        }
        let store = AurotroneIDNodeNativeTrustStore(
            databaseURL: database, enrollmentID: installed.first?.enrollmentID ?? UUID(), assertCurrent: {})
        let saved = try await store.savedEnrollment(hostname: hostname)
        #expect((saved != nil) == !cancel)
        if let selected = installed.first { #expect(saved?.enrollmentID == selected.enrollmentID) }
        await store.close()
        #expect(await http.requestCount == 2)
        #expect(await http.usedBearer == false)
    }
}

private struct FixtureIdentity: AurotroneIDNodeIdentityStore {
    let seed: Data
    func loadOrCreateSeed() async throws -> Data {
        self.seed
    }
}

private actor DescriptorGate: AurotroneIDNodeEnrollmentHTTP {
    let response: Data
    private var pending: CheckedContinuation<AurotroneIDNodeEnrollmentHTTPResponse, Never>?
    private var started: CheckedContinuation<Void, Never>?
    private(set) var requestCount = 0
    private(set) var usedBearer = false

    init(response: Data) {
        self.response = response
    }

    func send(_ request: URLRequest) async throws -> AurotroneIDNodeEnrollmentHTTPResponse {
        self.requestCount += 1
        self.usedBearer = self.usedBearer || request.value(forHTTPHeaderField: "Authorization") != nil
        if request.httpMethod == "POST" { return .init(status: 202, body: Data("{}".utf8)) }
        return await withCheckedContinuation {
            self.pending = $0
            self.started?.resume()
            self.started = nil
        }
    }

    func waitForDescriptor() async {
        if self.pending != nil { return }
        await withCheckedContinuation { self.started = $0 }
    }

    func release() {
        self.pending?.resume(returning: .init(status: 200, body: self.response))
        self.pending = nil
    }
}
