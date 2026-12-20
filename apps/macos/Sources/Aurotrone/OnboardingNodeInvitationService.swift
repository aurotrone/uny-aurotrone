import AppKit
import Foundation
import AurotroneKit

/// Accountless node enrollment. Account/owner signing and operator grants remain separate.
@MainActor
final class OnboardingNodeInvitationService: OnboardingAurotroneIDService {
    let unavailableReason: String?
    var accountUnavailableReason: String? {
        self.unavailableReason ?? """
        Native account sign-in is not available in this build. \
        You can use an owner-created node invitation instead.
        """
    }

    private let databaseURL: URL
    private let pendingStore: MacAurotroneIDDeviceStore?
    private let readInvitation: () throws -> String
    private let requiresV2: (String, String) -> Bool
    private let describeNode: () async throws -> AurotroneIDNodeEnrollmentDescription
    private let identityStore: (UUID) -> any AurotroneIDNodeIdentityStore
    private let http: any AurotroneIDNodeEnrollmentHTTP
    private let now: @Sendable () -> Int64
    private let install: (MacNodeAurotroneIDTarget) -> Void
    private let isConnected: (MacNodeAurotroneIDTarget) -> Bool
    private var invitation: String?
    private var invitationV2: AurotroneIDV2Invitation?
    private var pendingV2: (id: UUID, join: AurotroneIDV2Join)?
    private var origin: String?
    private var hostname: String?
    private var description: AurotroneIDNodeEnrollmentDescription?
    private var authority: MacNodeAurotroneIDRouteAuthority?
    private var enrollment: Task<MacNodeAurotroneIDTarget, Error>?
    private var installedTarget: MacNodeAurotroneIDTarget?

    convenience init() {
        self.init(
            databaseURL: MacNodeAurotroneIDSelectionStore.shared.databaseURL,
            pendingStore: .shared,
            unavailableReason: AurotroneIDNodeNativeEndpoint.isPackaged ? nil :
                "Node invitations are not available in this build because the native transport is not packaged.",
            readInvitation: {
                guard let link = NSPasteboard.general.string(forType: .string) else {
                    throw AurotroneIDNodeEnrollmentError.invalidLink
                }
                return link
            },
            requiresV2: { MacAurotroneIDDeviceStore.shared.requiresV2(hostname: $0, auroID: $1) },
            describeNode: { try await MacNodeModeCoordinator.shared.openAuroIDEnrollmentDescription() },
            install: {
                MacNodeModeCoordinator.shared.selectAurotroneIDTarget($0)
                MacNodeModeCoordinator.shared.start()
            },
            isConnected: { MacNodeModeCoordinator.shared.isAurotroneIDTargetConnected($0) })
    }

    init(
        databaseURL: URL,
        pendingStore: MacAurotroneIDDeviceStore? = nil,
        unavailableReason: String? = nil,
        readInvitation: @escaping () throws -> String,
        requiresV2: @escaping (String, String) -> Bool = { _, _ in false },
        describeNode: @escaping () async throws -> AurotroneIDNodeEnrollmentDescription,
        identityStore: @escaping (UUID) -> any AurotroneIDNodeIdentityStore = {
            AurotroneIDNodeIdentityKeychainStore(enrollmentID: $0)
        },
        http: any AurotroneIDNodeEnrollmentHTTP = AurotroneIDNodeEnrollmentURLSession(),
        now: @escaping @Sendable () -> Int64 = { Int64(Date().timeIntervalSince1970) },
        install: @escaping (MacNodeAurotroneIDTarget) -> Void,
        isConnected: @escaping (MacNodeAurotroneIDTarget) -> Bool)
    {
        self.databaseURL = databaseURL
        self.pendingStore = pendingStore
        self.unavailableReason = unavailableReason
        self.readInvitation = readInvitation
        self.requiresV2 = requiresV2
        self.describeNode = describeNode
        self.identityStore = identityStore
        self.http = http
        self.now = now
        self.install = install
        self.isConnected = isConnected
    }

    func start(_ intent: OnboardingAurotroneIDIntent) async throws -> OnboardingAurotroneIDStep {
        self.cancel()
        switch intent {
        case .joinNode:
            guard let pending = try self.pendingStore?.pendingNode() else { return .nodeInvitation }
            let description = try pending.join.nodeDescription()
            self.authority = MacNodeAurotroneIDRouteAuthority()
            self.pendingV2 = (pending.id, pending.join)
            self.origin = pending.origin.absoluteString
            self.description = description
            self.hostname = pending.join.hostname
            return .compareCode(
                auro: pending.join.hostname, device: description.displayName, code: pending.join.code, approvalURL: nil)
        case .connect: return .signIn
        case .makeReachable: throw CocoaError(.featureUnsupported)
        }
    }

    func perform(_ action: OnboardingAurotroneIDAction) async throws -> OnboardingAurotroneIDStep {
        switch action {
        case .cancelNode:
            if let pendingV2, self.installedTarget == nil { self.pendingStore?.clearPendingNode(pendingV2.id) }
            self.cancel()
            return .nodeInvitation
        case let .pasteNodeInvitation(discoveryOrigin):
            self.cancel()
            let authority = MacNodeAurotroneIDRouteAuthority()
            self.authority = authority
            // An entered origin wins over the one the owner's invitation carries.
            let entered = discoveryOrigin.isEmpty
                ? nil : try AurotroneIDNodeEnrollmentLink.discoveryOrigin(discoveryOrigin)
            let invitation = try self.readInvitation()
            if let link = try? AurotroneIDV2Invitation(invitation, kind: .node) {
                guard let origin = entered ?? MacAurotroneIDConfiguration.current()?.discoveryOrigin else {
                    throw AurotroneIDNodeEnrollmentError.discoveryOriginRequired
                }
                let description = try await self.describeNode()
                try authority.check()
                self.invitationV2 = link
                self.origin = origin.absoluteString
                self.hostname = link.hostname
                self.description = description
                return .addMac(
                    auro: link.hostname,
                    device: description.displayName,
                    capabilities: description.commands.joined(separator: ", "))
            }
            let link = try AurotroneIDNodeEnrollmentLink(invitation)
            guard !self.requiresV2(link.hostname, link.auroID) else {
                throw AurotroneIDNodeEnrollmentError.unsupportedVersion
            }
            guard let origin = entered ?? link.discoveryOrigin else {
                throw AurotroneIDNodeEnrollmentError.discoveryOriginRequired
            }
            let description = try await self.describeNode()
            try authority.check()
            self.invitation = invitation
            self.origin = origin.absoluteString
            self.hostname = link.hostname
            self.description = description
            return .addMac(
                auro: link.hostname,
                device: description.displayName,
                capabilities: description.commands.joined(separator: ", "))
        case .requestNode where self.invitationV2 != nil || self.pendingV2 != nil:
            return try await self.requestV2()
        case .requestNode:
            guard self.enrollment == nil, let invitation = self.invitation, let origin = self.origin,
                  let hostname = self.hostname, let description = self.description,
                  let authority = self.authority else { throw AurotroneIDNodeEnrollmentError.invalidLink }
            try authority.check()
            self.invitation = nil
            let id = UUID()
            let identityStore = self.identityStore(id)
            let databaseURL = self.databaseURL
            let http = self.http
            let now = self.now
            let codes = AsyncThrowingStream<String, Error>.makeStream()
            self.enrollment = Task {
                let store = AurotroneIDNodeNativeTrustStore(
                    databaseURL: databaseURL, enrollmentID: id, assertCurrent: { try authority.check() })
                do {
                    try authority.check()
                    let identity = try await AurotroneIDNodeIdentity.loadOrCreate(store: identityStore)
                    try authority.check()
                    let client = AurotroneIDNodeEnrollmentClient(http: http, trustStore: store, now: now)
                    _ = try await client.enroll(
                        joinLink: invitation,
                        discoveryOrigin: origin,
                        identity: identity,
                        description: description,
                        onVerificationCode: { code in
                            codes.continuation.yield(code)
                            codes.continuation.finish()
                        })
                    try authority.check()
                    await store.close()
                    return MacNodeAurotroneIDTarget(
                        hostname: hostname, enrollmentID: id, databaseURL: databaseURL, identityStore: identityStore)
                } catch {
                    codes.continuation.finish(throwing: error)
                    await store.close()
                    throw error
                }
            }
            var iterator = codes.stream.makeAsyncIterator()
            guard let code = try await iterator.next() else { throw CancellationError() }
            try authority.check()
            return .compareCode(auro: hostname, device: description.displayName, code: code, approvalURL: nil)
        case .checkApproval where self.pendingV2 != nil:
            return try await self.checkV2()
        case .checkApproval:
            guard let enrollment = self.enrollment, let authority = self.authority else {
                throw AurotroneIDNodeEnrollmentError.notAdmitted
            }
            let target = try await enrollment.value
            // No await between current-attempt validation and the coordinator's installation.
            try authority.check()
            if self.installedTarget == nil {
                self.install(target)
                self.installedTarget = target
            }
            return .nodeConnection(auro: target.hostname, connected: self.isConnected(target))
        default:
            throw CocoaError(.featureUnsupported)
        }
    }

    private func requestV2() async throws -> OnboardingAurotroneIDStep {
        guard let authority, let origin, let description else { throw AurotroneIDNodeEnrollmentError.invalidLink }
        try authority.check()
        if let invitationV2 {
            self.pendingV2 = try (UUID(), AurotroneIDV2Join(invitation: invitationV2, node: description))
            self.invitationV2 = nil
        }
        guard let pending = self.pendingV2 else { throw AurotroneIDNodeEnrollmentError.invalidLink }
        let discoveryOrigin = try AurotroneIDNodeEnrollmentLink.discoveryOrigin(origin)
        let discovery = AurotroneIDDiscoveryAccount(origin: discoveryOrigin, http: self.http, now: self.now)
        var request = pending.join
        if !request.submitted {
            try self.pendingStore?.stageNode(.init(id: pending.id, origin: discoveryOrigin, join: request))
            request = try await request.submit(discovery: discovery, idToken: nil)
            try authority.check()
            try self.pendingStore?.stageNode(.init(id: pending.id, origin: discoveryOrigin, join: request))
        }
        self.pendingV2 = (pending.id, request)
        return .compareCode(
            auro: request.hostname,
            device: description.displayName,
            code: request.code,
            approvalURL: nil)
    }

    private func checkV2() async throws -> OnboardingAurotroneIDStep {
        guard let authority, let pending = self.pendingV2, let origin, let description else {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        try authority.check()
        if let target = self.installedTarget {
            return .nodeConnection(auro: target.hostname, connected: self.isConnected(target))
        }
        let discoveryOrigin = try AurotroneIDNodeEnrollmentLink.discoveryOrigin(origin)
        guard let relay = MacAurotroneIDConfiguration.current()?.relayURL else {
            throw AurotroneIDNodeEnrollmentError.unavailable
        }
        let request = pending.join
        guard request.submitted else { return try await self.requestV2() }
        let approved = try await request.finish(
            id: pending.id,
            discovery: .init(origin: discoveryOrigin, http: self.http, now: self.now),
            session: nil,
            relayURL: relay,
            databaseURL: self.databaseURL)
        do {
            try authority.check()
        } catch {
            if approved != nil { AurotroneIDV2Credential.forget(enrollmentID: pending.id) }
            throw error
        }
        guard let approved else {
            return .compareCode(
                auro: request.hostname, device: description.displayName, code: request.code, approvalURL: nil)
        }
        let target = MacNodeAurotroneIDTarget(
            hostname: approved.hostname,
            enrollmentID: pending.id,
            databaseURL: self.databaseURL,
            identityStore: self.identityStore(pending.id),
            auroID: approved.auroID,
            discoveryOrigin: discoveryOrigin)
        self.install(target)
        self.pendingStore?.clearPendingNode(pending.id)
        self.installedTarget = target
        return .nodeConnection(auro: target.hostname, connected: self.isConnected(target))
    }

    func cancel() {
        self.authority?.revoke()
        self.enrollment?.cancel()
        self.enrollment = nil
        self.authority = nil
        self.invitation = nil
        self.invitationV2 = nil
        self.pendingV2 = nil
        self.origin = nil
        self.hostname = nil
        self.description = nil
        // A completed installation belongs to the coordinator, not this presentation's lifetime.
        self.installedTarget = nil
    }
}
