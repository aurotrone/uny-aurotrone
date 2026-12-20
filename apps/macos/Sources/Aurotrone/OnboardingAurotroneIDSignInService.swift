import AppKit
import Foundation
import AurotroneKit
import Synchronization
import UniformTypeIdentifiers

/// What sign-in-first enrollment needs from the app, injectable for tests.
@MainActor
struct OnboardingAurotroneIDSignInEnvironment {
    var signIn: (_ freshLogin: Bool) async throws -> AurotroneIDIssuerTokens
    var cancelSignIn: () -> Void = {}
    var discovery: (MacAurotroneIDConfiguration) -> any AurotroneIDNodeEnrollmentHTTP = { _ in
        AurotroneIDNodeEnrollmentURLSession()
    }

    var describeNode: () async throws -> AurotroneIDNodeEnrollmentDescription
    var deviceName: () -> String = { InstanceIdentity.displayName }
    var keyStore: (UUID, AurotroneIDKeyPurpose) -> any AurotroneIDNodeIdentityStore = {
        AurotroneIDNodeIdentityKeychainStore(enrollmentID: $0, purpose: $1)
    }

    var trustStore: (URL, UUID) -> any AurotroneIDNodeTrustStore = {
        AurotroneIDNodeNativeTrustStore(databaseURL: $0, enrollmentID: $1, assertCurrent: {})
    }

    var readOwnerKit: () async throws -> String? = { try await OnboardingAurotroneIDSignInService.chooseOwnerKit() }

    var confirmRecovery: @MainActor (MacAurotroneIDDevice, URL, String) async throws -> Void = Self.confirmAccess

    private static func confirmAccess(device: MacAurotroneIDDevice, databaseURL: URL, accountID: String) async throws {
        let store = AurotroneIDNodeNativeTrustStore(
            databaseURL: databaseURL,
            enrollmentID: device.deviceEnrollmentID,
            assertCurrent: {})
        let saved = try await AurotroneIDV2Credential.restore(
            enrollmentID: device.deviceEnrollmentID,
            hostname: device.hostname,
            auroID: device.auroID,
            discoveryOrigin: device.discoveryOrigin,
            store: store)
        await store.close()
        try await saved.confirmAdmission(accountID: accountID)
    }

    var updateRecovery: (MacAurotroneIDDevice, URL, String) async throws -> UUID = { device, databaseURL, route in
        try await AurotroneIDV2Credential.updateRoute(
            .signed(route),
            enrollmentID: device.deviceEnrollmentID,
            hostname: device.hostname,
            auroID: device.auroID,
            discoveryOrigin: device.discoveryOrigin,
            databaseURL: databaseURL)
    }

    var readKitFile: () async -> String? = { await OnboardingAurotroneIDSignInService.chooseKitFile() }
    /// The copied invite link, read only when the person chooses Paste and never kept in view state.
    var readInviteLink: () -> String? = { NSPasteboard.general.string(forType: .string) }
    /// Keeps a member request waiting for approval between sheets and launches.
    var store: MacAurotroneIDDeviceStore = .shared
    var stageJoin: (AurotroneIDV2Join, UUID, URL) throws -> Void = { try $0.savePending(id: $1, origin: $2) }
    var resumeJoin: (UUID, URL) throws -> AurotroneIDV2Join = { try AurotroneIDV2Join.resume(id: $0, origin: $1) }
    var savedSession: () -> AurotroneIDDiscoverySession? = { MacAurotroneIDDeviceStore.shared.session() }
    var saveSession: (AurotroneIDDiscoverySession) -> Void = { MacAurotroneIDDeviceStore.shared.saveSession($0) }
    /// Deletes an unfinished enrollment's D and W, and its W_node if it has one.
    var forgetKeys: (UUID, UUID?) async -> Void = { await MacAurotroneIDDeviceStore.forgetKeys(device: $0, node: $1) }
    var now: () -> Date = { Date() }
    var sleep: (Duration) async throws -> Void = { try await Task.sleep(for: $0) }
    /// Saves the device, selects it for the operator route and starts its node (none for a member).
    var install: (MacAurotroneIDDevice, AurotroneIDDiscoverySession) -> Void
}

/// Sign-in-first Aurotrone ID enrollment: sign in, pick a auro, then become its owner device by
/// approval from another owner device or with the recovery kit, or another device of a member's
/// account by approval from one of their devices or the owner; or join with an owner's invite link.
/// Node invitations are delegated to the headless node path unchanged.
@MainActor
final class OnboardingAurotroneIDSignInService: OnboardingAurotroneIDService {
    /// Sign-in-first enrollment and node invitations both need the packaged native transport.
    var unavailableReason: String? {
        self.nodeInvitations.unavailableReason
    }

    var accountUnavailableReason: String? {
        if let unavailableReason { return unavailableReason }
        return self.configuration == nil
            ? "Aurotrone ID sign-in isn’t set up in this build. You can use a node invitation instead." : nil
    }

    private let configuration: MacAurotroneIDConfiguration?
    private let environment: OnboardingAurotroneIDSignInEnvironment
    private let nodeInvitations: OnboardingNodeInvitationService
    private let databaseURL: URL
    private var session: AurotroneIDDiscoverySession?
    private var freshLogin = false
    private var idToken: String?
    private var owned: [AurotroneIDV2Auro] = []
    private var owner: AurotroneIDV2Auro?
    private var request: Task<UUID, Error>?
    private var answer: AsyncStream<Bool>.Continuation?
    private var withdrawal: ApprovalSignal?
    private var auros: [AurotroneIDDiscoveryAuro] = []
    private var auro: AurotroneIDDiscoveryAuro?
    private var approval: Task<(MacAurotroneIDDevice, AurotroneIDDiscoverySession), Error>?
    /// The current attempt's code and the person's answer (nil until they compare).
    private var compare: (step: OnboardingAurotroneIDStep, answer: ApprovalSignal)?
    /// A pasted invite link, held until the person asks to join or leaves the step.
    private var invite: AurotroneIDInviteLink?
    private var invitationV2: AurotroneIDV2Invitation?
    /// The member request this sheet waits on.
    private var pending: MacAurotroneIDPendingJoin?
    /// How often a pending member request looks for the owner's approval.
    static let memberPollInterval = Duration.seconds(5)

    final class ApprovalSignal: Sendable {
        private let value = Mutex<Bool?>(nil)
        var current: Bool? {
            self.value.withLock { $0 }
        }

        func set(_ value: Bool) {
            self.value.withLock { $0 = value }
        }
    }

    convenience init() {
        let configuration = MacAurotroneIDConfiguration.current()
        let signIn = configuration.map { MacAurotroneIDSignIn(configuration: $0) }
        self.init(
            configuration: configuration,
            databaseURL: MacAurotroneIDDeviceStore.shared.databaseURL,
            nodeInvitations: OnboardingNodeInvitationService(),
            environment: .init(
                signIn: { freshLogin in
                    guard let signIn else { throw MacAurotroneIDSignInError.refused }
                    return try await signIn.signIn(freshLogin: freshLogin)
                },
                cancelSignIn: { signIn?.cancel() },
                describeNode: { try await MacNodeModeCoordinator.shared.openAuroIDEnrollmentDescription() },
                install: { device, session in
                    let store = MacAurotroneIDDeviceStore.shared
                    let previous = store.load()
                    store.save(device)
                    store.saveSession(session)
                    MacAurotroneIDOperatorRoute.shared.stop()
                    let invalidation: Task<Void, Never>?
                    if let target = store.nodeTarget(device) {
                        invalidation = MacNodeModeCoordinator.shared.selectAurotroneIDTarget(target)
                    } else {
                        if let nodeID = previous?.nodeEnrollmentID {
                            MacNodeModeCoordinator.shared.deselectAurotroneIDTarget(enrollmentID: nodeID)
                        }
                        invalidation = nil
                    }
                    MacNodeModeCoordinator.shared.start()
                    if let previous, previous.hostname == device.hostname,
                       previous.deviceEnrollmentID != device.deviceEnrollmentID
                    {
                        Task {
                            await invalidation?.value
                            let current = store.load()
                            guard current?.deviceEnrollmentID != previous.deviceEnrollmentID else { return }
                            await MacAurotroneIDDeviceStore.forgetKeys(
                                device: previous.deviceEnrollmentID,
                                node: previous.nodeEnrollmentID == current?.nodeEnrollmentID ? nil : previous
                                    .nodeEnrollmentID)
                        }
                    }
                }))
    }

    init(
        configuration: MacAurotroneIDConfiguration?,
        databaseURL: URL,
        nodeInvitations: OnboardingNodeInvitationService,
        environment: OnboardingAurotroneIDSignInEnvironment)
    {
        self.configuration = configuration
        self.databaseURL = databaseURL
        self.nodeInvitations = nodeInvitations
        self.environment = environment
    }

    func start(_ intent: OnboardingAurotroneIDIntent) async throws -> OnboardingAurotroneIDStep {
        self.cancel()
        switch intent {
        case .joinNode: return try await self.nodeInvitations.start(.joinNode)
        case .connect:
            if let device = self.environment.store.pendingRecovery() { return .pendingV2(auro: device.hostname) }
            guard let session = self.environment.savedSession(), let step = await self.resumeJoin(session: session)
            else { return .signIn }
            self.session = session
            return step
        case .makeReachable: throw CocoaError(.featureUnsupported)
        }
    }

    func perform(_ action: OnboardingAurotroneIDAction) async throws -> OnboardingAurotroneIDStep {
        if let step = try await self.performRecovery(action) { return step }
        if let step = try await self.performMemberJoin(action) { return step }
        switch action {
        case .pasteNodeInvitation, .requestNode, .cancelNode:
            return try await self.nodeInvitations.perform(action)
        case .checkApproval where self.approval == nil:
            return try await self.nodeInvitations.perform(action)
        case .switchAccount:
            self.cancel()
            self.freshLogin = true
            return try await self.signIn()
        case .signIn:
            return try await self.signIn()
        case let .selectAuro(id):
            return try self.selectAuro(id)
        case .approveFromDevice:
            return try await self.approveFromDevice()
        case let .confirmCode(matches):
            return try self.confirmCode(matches)
        case .retry:
            // From an expired request, ask for a new code; from an offline auro, look again.
            return self.auro?.online == true ? try await self.approveFromDevice() : try await self.refreshAuros()
        case .checkApproval:
            return try await self.awaitApproval()
        case .useRecoveryKit:
            self.approval?.cancel()
            self.approval = nil
            guard let auro = self.auro else { throw CocoaError(.featureUnsupported) }
            return .recoveryKitEntry(auro: auro.hostname)
        case let .submitRecoveryKit(code):
            return try await self.useRecoveryKit(code)
        case .chooseKitFile:
            guard let text = await self.environment.readKitFile() else {
                return .recoveryKitEntry(auro: self.auro?.hostname ?? "")
            }
            return try await self.useRecoveryKit(text)
        case .back:
            self.approval?.cancel()
            self.approval = nil
            self.invite = nil
            self.invitationV2 = nil
            return try await self.refreshAuros()
        default:
            throw CocoaError(.featureUnsupported)
        }
    }

    func cancel() {
        self.cancelRequest()
        self.idToken = nil
        self.owned = []
        self.owner = nil
        self.environment.cancelSignIn()
        self.approval?.cancel()
        self.approval = nil
        self.compare = nil
        self.invite = nil
        self.invitationV2 = nil
        // A request sent to the auro stays saved: reopening the sheet resumes the wait.
        self.pending = nil
        self.nodeInvitations.cancel()
        self.auro = nil
        self.auros = []
        self.session = nil
        self.freshLogin = false
    }

    private func discovery(_ configuration: MacAurotroneIDConfiguration) -> AurotroneIDDiscoveryAccount {
        .init(origin: configuration.discoveryOrigin, http: self.environment.discovery(configuration))
    }

    private func selectAuro(_ id: String) throws -> OnboardingAurotroneIDStep {
        self.cancelRequest()
        self.owner = self.owned.first { $0.auroID == id }
        if let owner {
            self.auro = nil
            return .requestV2(auro: owner.hostname, member: owner.memberRole != nil)
        }
        guard let auro = self.auros.first(where: { $0.id == id }) else { throw CocoaError(.featureUnsupported) }
        self.auro = auro
        guard auro.online else { return .problem(.auroOffline(auro: auro.hostname)) }
        guard auro.relationship == "owner" else {
            return .addMemberDevice(auro: auro.hostname, device: self.environment.deviceName())
        }
        return .chooseApproval(auro: auro.hostname, device: self.environment.deviceName())
    }

    private func performRecovery(_ action: OnboardingAurotroneIDAction) async throws -> OnboardingAurotroneIDStep? {
        switch action {
        case .resumeV2:
            return try await self.resumeV2()
        case .discardV2:
            if let pending = self.environment.store.pendingRecovery() {
                self.environment.store.clearPendingRecovery(pending.deviceEnrollmentID)
            }
            self.cancel()
            return .signIn
        case .back, .joinWithInvite:
            self.owner = nil
            self.cancelRequest()
            return nil
        default: break
        }
        guard let owner, let session, let configuration, let idToken else { return nil }
        switch action {
        case .retry where owner.memberRole != nil:
            return .requestV2(auro: owner.hostname, member: true)
        case .approveFromDevice, .askOwner, .retry:
            return try await self.startApproval(
                action, owner: owner, configuration: configuration, session: session, idToken: idToken)
        case let .confirmCode(matches):
            guard let answer, let request else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
            self.answer = nil
            defer { self.withdrawal = nil }
            answer.yield(matches)
            answer.finish()
            do {
                let id = try await request.value
                self.request = nil
                return try self.installRecovery(id, session: session)
            } catch {
                self.request = nil
                if !matches, !(error is AurotroneIDV2Enrollment.Withdrawn) {
                    return .outstandingV2(auro: owner.hostname)
                }
                return try self.enrollmentProblem(error, owner: owner)
            }
        case .useRecoveryKit:
            self.cancelRequest()
            return .kitV2(auro: owner.hostname)
        case .chooseKitFile:
            guard let kit = try await self.environment.readOwnerKit() else { return .kitV2(auro: owner.hostname) }
            do {
                let id = try await self.enroll(owner, configuration, session, idToken, kit: kit) { _ in false }
                return try self.installRecovery(id, session: session)
            } catch {
                return try self.enrollmentProblem(error, owner: owner)
            }
        default: return nil
        }
    }

    private func startApproval(
        _ action: OnboardingAurotroneIDAction,
        owner: AurotroneIDV2Auro,
        configuration: MacAurotroneIDConfiguration,
        session: AurotroneIDDiscoverySession,
        idToken: String) async throws -> OnboardingAurotroneIDStep?
    {
        let approver: OnboardingAurotroneIDStep.Approver
        if case .askOwner = action {
            guard owner.memberRole != nil else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
            approver = .auroOwner
        } else {
            approver = owner.memberRole == nil ? .ownerDevice : .memberDevice
        }
        self.cancelRequest()
        let withdrawal = ApprovalSignal()
        self.withdrawal = withdrawal
        let codes = AsyncThrowingStream<String, Error>.makeStream()
        let answers = AsyncStream<Bool>.makeStream()
        self.answer = answers.continuation
        self.request = Task {
            do {
                return try await self.enroll(
                    owner,
                    configuration,
                    session,
                    idToken,
                    kit: nil,
                    askOwner: approver == .auroOwner,
                    withdrawing: { withdrawal.current == true },
                    confirm: { code in
                        codes.continuation.yield(code)
                        codes.continuation.finish()
                        var iterator = answers.stream.makeAsyncIterator()
                        return await iterator.next() == true
                    })
            } catch {
                codes.continuation.finish(throwing: error)
                throw error
            }
        }
        do {
            var iterator = codes.stream.makeAsyncIterator()
            guard let code = try await iterator.next() else { throw CancellationError() }
            return .compareV2(auro: owner.hostname, code: code, approver: approver)
        } catch {
            self.cancelRequest()
            return try self.enrollmentProblem(error, owner: owner)
        }
    }

    func withdrawApproval() {
        self.withdrawal?.set(true)
    }

    private func cancelRequest() {
        self.withdrawal = nil
        self.request?.cancel()
        self.request = nil
        self.answer?.finish()
        self.answer = nil
    }

    private func enrollmentProblem(_ error: Error, owner: AurotroneIDV2Auro) throws -> OnboardingAurotroneIDStep {
        try Task.checkCancellation()
        if let withdrawn = error as? AurotroneIDV2Enrollment.Withdrawn {
            if let id = withdrawn.stagedID { self.environment.store.clearPendingRecovery(id) }
            return .requestV2(auro: owner.hostname, member: owner.memberRole != nil)
        }
        if let pending = self.environment.store.pendingRecovery() {
            if error as? AurotroneIDOwnerEnrollmentError == .denied {
                self.environment.store.clearPendingRecovery(pending.deviceEnrollmentID)
            } else {
                return .pendingV2(auro: pending.hostname)
            }
        }
        if error as? AurotroneIDNodeEnrollmentError == .discoveryRejected(401) {
            self.cancel()
            self.freshLogin = true
            return .signIn
        }
        return try Self.requestProblem(error, hostname: owner.hostname)
    }

    static func requestProblem(_ error: Error, hostname: String) throws -> OnboardingAurotroneIDStep {
        switch error {
        case AurotroneIDNodeEnrollmentError.discoveryRejected(409): return .outstandingV2(auro: hostname)
        case AurotroneIDOwnerEnrollmentError.denied: return .problem(.denied(auro: hostname))
        case AurotroneIDOwnerEnrollmentError.wrongKit, AurotroneIDOwnerEnrollmentError.kitInvalid:
            return .problem(.kitInvalid(auro: hostname))
        case AurotroneIDNodeEnrollmentError.timeout, AurotroneIDNodeEnrollmentError.discoveryRejected(404):
            return .problem(.expired(auro: hostname))
        default: throw error
        }
    }

    private func enroll(
        _ owner: AurotroneIDV2Auro,
        _ configuration: MacAurotroneIDConfiguration,
        _ session: AurotroneIDDiscoverySession,
        _ token: String,
        kit: String?,
        askOwner: Bool = false,
        withdrawing: @Sendable () -> Bool = { false },
        confirm: @Sendable (String) async throws -> Bool) async throws -> UUID
    {
        let enrollment = try AurotroneIDV2Enrollment(auro: owner, relayURL: configuration.relayURL)
        let store = self.environment.store
        return try await enrollment.enroll(
            kit: kit,
            askOwner: askOwner,
            withdrawing: withdrawing,
            session: session,
            idToken: token,
            discovery: self.discovery(configuration),
            databaseURL: self.databaseURL,
            confirm: confirm,
            onStaged: { id, previous in
                let device = MacAurotroneIDDevice(
                    hostname: owner.hostname,
                    auroID: owner.auroID,
                    discoveryOrigin: configuration.discoveryOrigin,
                    deviceEnrollmentID: id,
                    nodeEnrollmentID: nil,
                    approvedWith: .recoveryV2,
                    memberRole: owner.memberRole,
                    memberAccountID: owner.memberRole == nil ? nil : session.accountID,
                    ownerAccountID: owner.memberRole == nil ? session.accountID : nil)
                try store.stageRecovery(device, replacing: previous)
            })
    }

    private func resumeV2() async throws -> OnboardingAurotroneIDStep {
        guard let configuration, let device = self.environment.store.pendingRecovery(),
              device.discoveryOrigin == configuration.discoveryOrigin
        else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
        let tokens = try await self.environment.signIn(true)
        let discovery = self.discovery(configuration)
        let session = try await discovery.createSession(idToken: tokens.idToken, refreshToken: tokens.refreshToken)
        try Task.checkCancellation()
        guard self.environment.store.pendingRecovery() == device else { throw CancellationError() }
        do {
            try await self.environment.confirmRecovery(device, self.databaseURL, session.accountID)
        } catch {
            try Task.checkCancellation()
            guard !(error is CancellationError), !(error is AurotroneIDNodeEnrollmentError) else { throw error }
            let route = try await discovery.signedRoute(auroID: device.auroID)
            guard let next = try await self.advanceRecovery(device, route: route) else { throw error }
            try await self.environment.confirmRecovery(next, self.databaseURL, session.accountID)
            return try self.installRecovery(next.deviceEnrollmentID, session: session)
        }
        return try self.installRecovery(device.deviceEnrollmentID, session: session)
    }

    private func advanceRecovery(_ device: MacAurotroneIDDevice, route: String) async throws -> MacAurotroneIDDevice? {
        try Task.checkCancellation()
        guard self.environment.store.pendingRecovery() == device else { throw CancellationError() }
        let id = try await self.environment.updateRecovery(device, self.databaseURL, route)
        guard id != device.deviceEnrollmentID else { return nil }
        var next = device
        next.deviceEnrollmentID = id
        do {
            try self.environment.store.stageRecovery(next, replacing: device.deviceEnrollmentID)
            return next
        } catch {
            AurotroneIDV2Credential.forget(enrollmentID: id)
            throw error
        }
    }

    private func installRecovery(_ id: UUID, session: AurotroneIDDiscoverySession) throws -> OnboardingAurotroneIDStep {
        try Task.checkCancellation()
        guard let device = self.environment.store.pendingRecovery(), device.deviceEnrollmentID == id else {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        if let account = device.memberAccountID, !account.utf8.elementsEqual(session.accountID.utf8) {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        self.idToken = nil
        self.environment.install(device, session)
        self.environment.store.clearPendingRecovery(id)
        if let role = device.memberRole {
            return .memberConnected(
                auro: device.hostname,
                device: self.environment.deviceName(),
                role: role.capitalized)
        }
        return .connectedV2(auro: device.hostname)
    }

    private func signIn() async throws -> OnboardingAurotroneIDStep {
        guard let configuration else { throw CocoaError(.featureUnsupported) }
        let tokens: AurotroneIDIssuerTokens
        do { tokens = try await self.environment.signIn(self.freshLogin) } catch MacAurotroneIDSignInError.cancelled {
            return .signIn
        } catch {
            return .problem(.signInFailed)
        }
        let session = try await self.discovery(configuration)
            .createSession(idToken: tokens.idToken, refreshToken: tokens.refreshToken)
        self.session = session
        self.idToken = tokens.idToken
        if let step = await self.resumeJoin(session: session) {
            self.environment.saveSession(session)
            return step
        }
        return try await self.refreshAuros()
    }

    private func refreshAuros() async throws -> OnboardingAurotroneIDStep {
        guard let configuration, let session else { return .signIn }
        let discovery = self.discovery(configuration)
        let owned = try await self.v2Auros(discovery, session: session)
        guard owned.isEmpty || self.idToken != nil else { return .signIn }
        self.owned = owned
        self.auros = try await discovery.listAuros(session).filter { auro in
            !self.owned.contains { $0.auroID == auro.id || $0.hostname == auro.hostname } &&
                !self.environment.store.requiresV2(hostname: auro.hostname, auroID: auro.id)
        }
        let account = session.email ?? session.accountID
        guard !self.auros.isEmpty || !self.owned.isEmpty else { return .problem(.notInvited(account: account)) }
        let auros = self.owned.map {
            OnboardingAuro(
                id: $0.auroID, name: $0.hostname, relationship: $0.memberRole == nil ? "Owner" : "Member", online: nil)
        } + self.auros.map {
            OnboardingAuro(
                id: $0.id,
                name: $0.hostname,
                relationship: $0.relationship == "owner" ? "Owner" : "Member",
                online: $0.online)
        }
        return .auros(account: account, auros: auros)
    }

    /// Discovery answers 404 here only while it mounts no v2 routes. A Mac that already holds a v2
    /// auro needs those routes, so the v1 list never stands in for them.
    private func v2Auros(
        _ discovery: AurotroneIDDiscoveryAccount,
        session: AurotroneIDDiscoverySession) async throws -> [AurotroneIDV2Auro]
    {
        do {
            return try await discovery.accessibleAuros(session)
        } catch AurotroneIDNodeEnrollmentError.discoveryRejected(404) where !self.environment.store.holdsV2 {
            return []
        }
    }

    /// Generates D and W for this attempt in this process's Keychain items, and W_node for an owner
    /// device. A member device has no node.
    private func newDevice(
        _ auro: AurotroneIDDiscoveryAuro,
        configuration: MacAurotroneIDConfiguration,
        approval: MacAurotroneIDDevice.Approval,
        session: AurotroneIDDiscoverySession) async throws -> (MacAurotroneIDDevice, AurotroneIDOwnerDeviceKeys)
    {
        let member = auro.relationship != "owner"
        let nodeID = member ? nil : UUID()
        let device = MacAurotroneIDDevice(
            hostname: auro.hostname,
            auroID: auro.id,
            discoveryOrigin: configuration.discoveryOrigin,
            deviceEnrollmentID: UUID(),
            nodeEnrollmentID: nodeID,
            approvedWith: approval,
            memberAccountID: member ? session.accountID : nil)
        let store = self.environment.keyStore
        var node: AurotroneIDNodeIdentity?
        if let nodeID { node = try await AurotroneIDNodeIdentity.loadOrCreate(store: store(nodeID, .node)) }
        let keys = try await AurotroneIDOwnerDeviceKeys(
            device: AurotroneIDNodeIdentity.loadOrCreate(store: store(device.deviceEnrollmentID, .device)),
            peer: AurotroneIDNodeIdentity.loadOrCreate(store: store(device.deviceEnrollmentID, .devicePeer)),
            node: node)
        return (device, keys)
    }

    private func client(
        _ device: MacAurotroneIDDevice,
        configuration: MacAurotroneIDConfiguration) -> AurotroneIDOwnerEnrollmentClient
    {
        .init(
            discoveryOrigin: configuration.discoveryOrigin,
            deviceStore: self.environment.trustStore(self.databaseURL, device.deviceEnrollmentID),
            nodeStore: device.nodeEnrollmentID.map {
                self.environment.trustStore(self.databaseURL, $0)
            },
            http: self.environment.discovery(configuration))
    }

    private func label() -> String {
        String(self.environment.deviceName().prefix(64))
    }

    private func approveFromDevice() async throws -> OnboardingAurotroneIDStep {
        guard let configuration, let session, let auro else { throw CocoaError(.featureUnsupported) }
        self.approval?.cancel()
        let member = auro.relationship != "owner"
        let description = member ? nil : try await self.environment.describeNode()
        let (device, keys) = try await self.newDevice(
            auro, configuration: configuration, approval: .device, session: session)
        let client = self.client(device, configuration: configuration)
        let label = self.label()
        let codes = AsyncThrowingStream<String, Error>.makeStream()
        let answer = ApprovalSignal()
        self.approval = Task {
            do {
                let enrolled = try await client.approveFromDevice(
                    session: session,
                    auro: auro,
                    keys: keys,
                    label: label,
                    node: description,
                    onCode: { codes.continuation.yield($0) },
                    confirmed: { answer.current })
                codes.continuation.finish()
                var admitted = device
                admitted.memberRole = enrolled.memberRole
                return (admitted, session)
            } catch {
                codes.continuation.finish(throwing: error)
                // Declined, expired or abandoned (recovery kit, invite, Back, Close): nothing will use
                // these keys, even if the approver admitted W before the handoff arrived.
                await self.environment.forgetKeys(device.deviceEnrollmentID, device.nodeEnrollmentID)
                throw error
            }
        }
        do {
            var iterator = codes.stream.makeAsyncIterator()
            guard let code = try await iterator.next() else { throw CancellationError() }
            let step = OnboardingAurotroneIDStep.deviceCompareCode(
                auro: auro.hostname,
                device: self.environment.deviceName(),
                code: Self.spaced(code),
                approvalURL: URL(string: "https://\(auro.hostname)/"),
                confirmed: false,
                member: member)
            self.compare = (step, answer)
            return step
        } catch {
            return try self.problem(error, auro: auro)
        }
    }

    private func confirmCode(_ matches: Bool) throws -> OnboardingAurotroneIDStep {
        guard let compare, case let .deviceCompareCode(auro, device, code, url, _, member) = compare.step else {
            throw CocoaError(.featureUnsupported)
        }
        compare.answer.set(matches)
        // A mismatch ends the attempt; the wait reports it as not approved.
        return .deviceCompareCode(
            auro: auro, device: device, code: code, approvalURL: url, confirmed: matches, member: member)
    }

    private func awaitApproval() async throws -> OnboardingAurotroneIDStep {
        guard let approval, let auro else { throw CocoaError(.featureUnsupported) }
        do {
            let (device, session) = try await approval.value
            try Task.checkCancellation()
            self.approval = nil
            return self.finish(device, session: session, approvedWith: "Approved from your other device")
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            self.approval = nil
            return try self.problem(error, auro: auro)
        }
    }

    private func useRecoveryKit(_ text: String) async throws -> OnboardingAurotroneIDStep {
        guard let configuration, let session, let auro else { throw CocoaError(.featureUnsupported) }
        let description = try await self.environment.describeNode()
        let (device, keys) = try await self.newDevice(
            auro, configuration: configuration, approval: .recoveryKit, session: session)
        do {
            _ = try await self.client(device, configuration: configuration).approveWithRecoveryKit(
                text, session: session, auro: auro, keys: keys, label: self.label(), node: description)
        } catch {
            await self.environment.forgetKeys(device.deviceEnrollmentID, device.nodeEnrollmentID)
            return try self.problem(error, auro: auro)
        }
        try Task.checkCancellation()
        return self.finish(device, session: session, approvedWith: "Approved with your recovery kit")
    }

    private func finish(_ device: MacAurotroneIDDevice, session: AurotroneIDDiscoverySession, approvedWith: String)
        -> OnboardingAurotroneIDStep
    {
        self.environment.install(device, session)
        if device.memberRole != nil {
            return .memberConnected(auro: device.hostname, device: self.environment.deviceName(), role: nil)
        }
        return .ownerConnected(auro: device.hostname, device: self.environment.deviceName(), approvedWith: approvedWith)
    }

    private func problem(_ error: Error, auro: AurotroneIDDiscoveryAuro) throws -> OnboardingAurotroneIDStep {
        switch error as? AurotroneIDOwnerEnrollmentError {
        case .denied, .handoffInvalid: return .problem(.denied(auro: auro.hostname))
        case .kitInvalid, .wrongKit: return .problem(.kitInvalid(auro: auro.hostname))
        case .expired: return .problem(.expired(auro: auro.hostname))
        case nil: throw error
        }
    }

    // MARK: Member join

    /// The member-join actions, and the approval wait and retry while a member request is pending;
    /// nil for every other action.
    private func performMemberJoin(_ action: OnboardingAurotroneIDAction) async throws -> OnboardingAurotroneIDStep? {
        switch action {
        case .joinWithInvite:
            self.approval?.cancel()
            self.approval = nil
            self.invite = nil
            self.invitationV2 = nil
            return .inviteEntry
        case .pasteInvite:
            return self.pasteInvite()
        case .requestJoin:
            if let invitationV2 { return try self.stageJoin(invitationV2) }
            return try await self.requestJoin()
        case .cancelJoin:
            await self.cancelJoin()
            return try await self.refreshAuros()
        case .checkApproval where self.pending != nil:
            if let join = self.pending, join.comparisonCode != nil { return try await self.awaitJoin(join) }
            return try await self.awaitMemberApproval()
        case .retry:
            return self.pending.map {
                .memberPending(auro: $0.hostname, device: self.environment.deviceName(), code: $0.comparisonCode)
            }
        default:
            return nil
        }
    }

    /// The saved member request of this account, if any. The wait checks admission before it
    /// treats an old request as expired: an owner may have approved it while this Mac was closed.
    private func resumeJoin(session: AurotroneIDDiscoverySession) async -> OnboardingAurotroneIDStep? {
        guard let join = self.environment.store.pendingJoin(),
              join.accountID.utf8.elementsEqual(session.accountID.utf8),
              join.discoveryOrigin == self.configuration?.discoveryOrigin,
              join.comparisonCode != nil || !self.environment.store.requiresV2(
                  hostname: join.hostname,
                  auroID: join.auroID)
        else { return nil }
        self.pending = join
        return .memberPending(auro: join.hostname, device: self.environment.deviceName(), code: join.comparisonCode)
    }

    private func pasteInvite() -> OnboardingAurotroneIDStep {
        self.invitationV2 = nil
        self.invite = nil
        guard let session, let text = self.environment.readInviteLink() else { return .problem(.inviteInvalid) }
        if let link = try? AurotroneIDV2Invitation(text, kind: .member) {
            self.invitationV2 = link
            return .memberRequest(
                auro: link.hostname, device: self.environment.deviceName(), account: session.email ?? session.accountID)
        }
        guard let link = try? AurotroneIDInviteLink(text) else { return .problem(.inviteInvalid) }
        self.invite = link
        return .memberRequest(
            auro: link.hostname, device: self.environment.deviceName(), account: session.email ?? session.accountID)
    }

    private func stageJoin(_ invitation: AurotroneIDV2Invitation) throws -> OnboardingAurotroneIDStep {
        guard let configuration, let session, self.environment.store.pendingJoin() == nil else {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        let request = try AurotroneIDV2Join(invitation: invitation, accountID: session.accountID, label: self.label())
        let join = MacAurotroneIDPendingJoin(
            hostname: invitation.hostname,
            auroID: invitation.auroID,
            rootFingerprint: invitation.bindingDigest,
            discoveryOrigin: configuration.discoveryOrigin,
            deviceEnrollmentID: UUID(),
            accountID: session.accountID,
            requestedAt: self.environment.now(),
            comparisonCode: request.code)
        try self.environment.stageJoin(request, join.deviceEnrollmentID, join.discoveryOrigin)
        self.environment.store.savePendingJoin(join)
        self.environment.saveSession(session)
        self.pending = join
        self.invitationV2 = nil
        return .memberPending(auro: join.hostname, device: self.environment.deviceName(), code: request.code)
    }

    private func awaitJoin(_ join: MacAurotroneIDPendingJoin) async throws -> OnboardingAurotroneIDStep {
        guard let configuration, let session, configuration.discoveryOrigin == join.discoveryOrigin,
              session.accountID.utf8.elementsEqual(join.accountID.utf8)
        else {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        let discovery = self.discovery(configuration)
        let id = join.deviceEnrollmentID
        var request = try self.environment.resumeJoin(id, join.discoveryOrigin)
        guard request.hostname == join.hostname, request.auroID == join.auroID,
              request.accountID == session.accountID, request.code == join.comparisonCode
        else {
            throw AurotroneIDNodeEnrollmentError.invalidIdentity
        }
        do {
            if !request.submitted {
                guard let idToken else { return .signIn }
                request = try await request.submit(discovery: discovery, idToken: idToken)
                guard self.environment.store.pendingJoin() == join else { throw CancellationError() }
                try self.environment.stageJoin(request, id, join.discoveryOrigin)
                self.idToken = nil
            }
            while true {
                try Task.checkCancellation()
                guard self.environment.store.pendingJoin() == join else { throw CancellationError() }
                if let auro = try await request.finish(
                    id: id,
                    discovery: discovery,
                    session: session,
                    relayURL: configuration.relayURL,
                    databaseURL: self.databaseURL), let role = auro.memberRole
                {
                    try Task.checkCancellation()
                    guard self.environment.store.pendingJoin() == join else { throw CancellationError() }
                    let device = MacAurotroneIDDevice(
                        hostname: auro.hostname,
                        auroID: auro.auroID,
                        discoveryOrigin: join.discoveryOrigin,
                        deviceEnrollmentID: id,
                        nodeEnrollmentID: nil,
                        approvedWith: .recoveryV2,
                        memberRole: role,
                        memberAccountID: session.accountID)
                    self.environment.install(device, session)
                    self.environment.store.savePendingJoin(nil)
                    AurotroneIDV2Join.forgetPending(id: id)
                    self.pending = nil
                    return .memberConnected(
                        auro: auro.hostname, device: self.environment.deviceName(), role: role.capitalized)
                }
                if join.expired(now: self.environment.now()) { throw AurotroneIDNodeEnrollmentError.timeout }
                try await self.environment.sleep(Self.memberPollInterval)
            }
        } catch AurotroneIDNodeEnrollmentError.discoveryRejected(401) {
            self.session = nil
            self.idToken = nil
            self.freshLogin = true
            return .signIn
        } catch AurotroneIDOwnerEnrollmentError.denied {
            await self.forget(join)
            return .problem(.denied(auro: join.hostname))
        } catch AurotroneIDNodeEnrollmentError.timeout, AurotroneIDNodeEnrollmentError.discoveryRejected(404),
            AurotroneIDNodeEnrollmentError.discoveryRejected(410)
        {
            await self.forget(join)
            return .problem(.inviteExpired(auro: join.hostname))
        } catch AurotroneIDNodeEnrollmentError.discoveryRejected(400) {
            await self.forget(join)
            return .problem(.inviteInvalid)
        }
    }

    private func memberClient(_ deviceID: UUID, configuration: MacAurotroneIDConfiguration)
        -> AurotroneIDMemberJoinClient
    {
        .init(
            discoveryOrigin: configuration.discoveryOrigin,
            trustStore: self.environment.trustStore(self.databaseURL, deviceID),
            http: self.environment.discovery(configuration))
    }

    /// Creates this Mac's member keys D and W (no node key) and sends the invite redemption. The
    /// pasted invite stays usable until the request is with the auro or Discovery refused it, so a
    /// failed lookup or refusal can be retried with Ask to join.
    private func requestJoin() async throws -> OnboardingAurotroneIDStep {
        guard let configuration, let session, var link = self.invite else { throw CocoaError(.featureUnsupported) }
        let deviceID = UUID()
        let client = self.memberClient(deviceID, configuration: configuration)
        let auroID: String
        do {
            auroID = try await client.auroID(hostname: link.hostname, session: session)
        } catch AurotroneIDNodeEnrollmentError.wrongHost {
            return .problem(.inviteInvalid)
        }
        guard !self.environment.store.requiresV2(hostname: link.hostname, auroID: auroID) else {
            return .problem(.inviteInvalid)
        }
        let store = self.environment.keyStore
        let device: AurotroneIDNodeIdentity
        let peer: AurotroneIDNodeIdentity
        do {
            device = try await AurotroneIDNodeIdentity.loadOrCreate(store: store(deviceID, .device))
            peer = try await AurotroneIDNodeIdentity.loadOrCreate(store: store(deviceID, .devicePeer))
            // Nothing reaches the auro until D and W are bound: a failure here can be retried.
            try await client.bind(session: session, device: device, peer: peer, label: self.label())
        } catch {
            await self.environment.forgetKeys(deviceID, nil)
            throw error
        }
        let join = MacAurotroneIDPendingJoin(
            hostname: link.hostname,
            auroID: auroID,
            rootFingerprint: link.rootFingerprint,
            discoveryOrigin: configuration.discoveryOrigin,
            deviceEnrollmentID: deviceID,
            accountID: session.accountID,
            requestedAt: self.environment.now())
        return try await self.sendJoin(join, link: &link, keys: (device, peer), client: client, session: session)
    }

    /// Saves the request, then mails the redemption. A refusal forgets it; an uncertain answer keeps
    /// waiting on it.
    private func sendJoin(
        _ join: MacAurotroneIDPendingJoin,
        link: inout AurotroneIDInviteLink,
        keys: (device: AurotroneIDNodeIdentity, peer: AurotroneIDNodeIdentity),
        client: AurotroneIDMemberJoinClient,
        session: AurotroneIDDiscoverySession) async throws -> OnboardingAurotroneIDStep
    {
        // Saved before the redemption is sent: a lost answer or a closed window may follow
        // Discovery's acceptance, and only these keys can then be admitted.
        self.environment.store.savePendingJoin(join)
        self.environment.saveSession(session)
        self.pending = join
        do {
            try await client.redeem(
                &link,
                auroID: join.auroID,
                session: session,
                device: keys.device,
                peer: keys.peer,
                label: self.label())
        } catch let AurotroneIDNodeEnrollmentError.discoveryRejected(status) {
            // Discovery refused the request outright: nothing reached the auro.
            await self.forget(join)
            if status == 400 {
                self.invite = nil
                return .problem(.inviteInvalid)
            }
            throw AurotroneIDNodeEnrollmentError.discoveryRejected(status)
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            // Delivery is uncertain: Discovery may have accepted the request before the answer was
            // lost. Wait on it like any other request; Cancel request forgets it.
        }
        self.invite = nil
        return .memberPending(auro: join.hostname, device: self.environment.deviceName())
    }

    /// Polls until the auro's verified snapshot lists this Mac's W as a member, then installs it
    /// with the invite's role and no node. An ended Discovery session asks for sign-in and keeps
    /// the request.
    private func awaitMemberApproval() async throws -> OnboardingAurotroneIDStep {
        guard let configuration, let session, let join = self.pending else { throw CocoaError(.featureUnsupported) }
        let client = self.memberClient(join.deviceEnrollmentID, configuration: configuration)
        let peer = try await AurotroneIDNodeIdentity.loadOrCreate(
            store: self.environment.keyStore(join.deviceEnrollmentID, .devicePeer))
        while true {
            let joined: AurotroneIDMemberJoined?
            do {
                joined = try await client.admitted(
                    hostname: join.hostname,
                    auroID: join.auroID,
                    rootFingerprint: join.rootFingerprint,
                    session: session,
                    peer: peer)
            } catch AurotroneIDNodeEnrollmentError.discoveryRejected(401) {
                self.session = nil
                return .signIn
            }
            try Task.checkCancellation()
            if let joined {
                let device = MacAurotroneIDDevice(
                    hostname: joined.hostname,
                    auroID: joined.auroID,
                    discoveryOrigin: join.discoveryOrigin,
                    deviceEnrollmentID: join.deviceEnrollmentID,
                    nodeEnrollmentID: nil,
                    approvedWith: .invite,
                    memberRole: joined.role,
                    memberAccountID: session.accountID)
                self.environment.install(device, session)
                self.environment.store.savePendingJoin(nil)
                self.pending = nil
                return .memberConnected(
                    auro: joined.hostname, device: self.environment.deviceName(), role: joined.role.capitalized)
            }
            guard !join.expired(now: self.environment.now()) else {
                await self.forget(join)
                return .problem(.inviteExpired(auro: join.hostname))
            }
            try await self.environment.sleep(Self.memberPollInterval)
        }
    }

    /// Stops waiting on this Mac. The request may still be pending at the auro; its keys are gone,
    /// so an approval later admits a key nobody holds.
    private func cancelJoin() async {
        guard let join = self.pending ?? self.environment.store.pendingJoin() else { return }
        await self.forget(join)
    }

    private func forget(_ join: MacAurotroneIDPendingJoin) async {
        guard self.environment.store.pendingJoin() == join else { return }
        self.pending = nil
        self.environment.store.savePendingJoin(nil)
        await self.environment.forgetKeys(join.deviceEnrollmentID, nil)
    }

    private static func spaced(_ code: String) -> String {
        code.count == 6 ? "\(code.prefix(3)) \(code.suffix(3))" : code
    }

    static func chooseOwnerKit() async throws -> String? {
        guard AppLaunchRuntimePlan.current.allowsActivation else { return nil }
        let panel = NSOpenPanel()
        panel.message = "Choose your recovery kit."
        panel.allowedContentTypes = [.json, .plainText, .data]
        panel.allowsMultipleSelection = false
        let response = await withCheckedContinuation { continuation in
            panel.begin { continuation.resume(returning: $0) }
        }
        guard response == .OK, let url = panel.url else { return nil }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        let limit = 32768
        guard let data = try file.read(upToCount: limit + 1), data.count <= limit,
              let text = String(bytes: data, encoding: .utf8) else { throw AurotroneIDOwnerEnrollmentError.kitInvalid }
        return text
    }

    /// The recovery code from a saved kit file. The file is read once and not kept.
    static func chooseKitFile() async -> String? {
        guard AppLaunchRuntimePlan.current.allowsActivation else { return nil }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.plainText, .text, .data]
        panel.allowsMultipleSelection = false
        let response = await withCheckedContinuation { continuation in
            panel.begin { continuation.resume(returning: $0) }
        }
        guard response == .OK, let url = panel.url,
              let text = try? String(contentsOf: url, encoding: .utf8),
              let range = text.range(of: "OCK1(-?[0-9A-Za-z]){31}", options: .regularExpression)
        else { return nil }
        return String(text[range])
    }
}
