import Foundation
import AurotroneKit

/// This Mac as an Aurotrone ID device of one auro. Preferences select it; D, W and W_node live in
/// their own Keychain items and the pin and restart inputs in the native trust store.
struct MacAurotroneIDDevice: Equatable {
    enum Approval: String { case device, recoveryKit, invite, recoveryV2 }

    let hostname: String
    let auroID: String
    let discoveryOrigin: URL
    /// Selects D, W and the device's trust row.
    var deviceEnrollmentID: UUID
    /// Selects W_node and its trust row while this Mac runs tools for the auro.
    var nodeEnrollmentID: UUID?
    let approvedWith: Approval
    /// The invite's role when this Mac joined as a member; nil for an owner device. Members have
    /// no node and none of the owner's device actions.
    var memberRole: String?
    /// The Aurotrone ID account a member device joined for. Only its Discovery session can tell that
    /// the auro no longer lists this member; another account's session is asked to sign in again.
    var memberAccountID: String?
    var ownerAccountID: String?

    func sameOperator(as other: Self) -> Bool {
        var candidate = other
        candidate.nodeEnrollmentID = self.nodeEnrollmentID
        return candidate == self
    }

    var admission: AurotroneIDAdmission {
        self.memberRole == nil ? .owner : .member
    }
}

enum MacAurotroneIDSignInAgainError: Error, Equatable {
    case differentAccount(auro: String)
}

/// A member join waiting for an owner's approval. D and W are already in the Keychain under
/// `deviceEnrollmentID`; the redemption is with the auro's Gateway.
struct MacAurotroneIDPendingJoin: Equatable {
    let hostname: String
    let auroID: String
    let rootFingerprint: String
    let discoveryOrigin: URL
    let deviceEnrollmentID: UUID
    /// The Aurotrone ID account the request was sent for; another account's sign-in does not resume it.
    let accountID: String
    let requestedAt: Date
    var comparisonCode: String?

    /// A redemption no owner decided on expires at the Gateway after seven days.
    func expired(now: Date = Date()) -> Bool {
        now.timeIntervalSince(self.requestedAt) >= 7 * 86400
    }
}

/// Owns which auro this Mac is an owner or member device of, its Discovery session and the Keychain keys.
/// The node worker only ever receives W_node through the node coordinator's selection.
@MainActor
final class MacAurotroneIDDeviceStore {
    static let shared = MacAurotroneIDDeviceStore(
        defaults: AppDefaults.standard,
        databaseURL: MacNodeAurotroneIDSelectionStore.shared.databaseURL)

    private var localRemoval: UUID?
    private var signingIn: Task<Void, Error>?
    private var rejectedAccount = false
    private let defaults: UserDefaults
    private let removalKey = "aurotrone.mac.openAuroID.lastRemoval"
    private let pendingKey = "aurotrone.mac.openAuroID.pendingJoin"
    private let key = "aurotrone.mac.openAuroID.device"
    let databaseURL: URL

    private let sessionStorage: any AurotroneIDSessionStorage
    private let renewal: AurotroneIDSessionRenewal?
    let http: any AurotroneIDNodeEnrollmentHTTP

    init(
        defaults: UserDefaults,
        databaseURL: URL,
        sessionStorage: any AurotroneIDSessionStorage = AurotroneIDSessionKeychainStore(
            service: AppProfile.current.keychainService(base: "ai.aurotrone.aurotrone-id-session")),
        configuration: MacAurotroneIDConfiguration? = .current(),
        http: any AurotroneIDNodeEnrollmentHTTP = AurotroneIDNodeEnrollmentURLSession())
    {
        self.defaults = defaults
        self.databaseURL = databaseURL
        self.sessionStorage = sessionStorage
        self.http = http
        self.renewal = configuration.map {
            AurotroneIDSessionRenewal(
                storage: sessionStorage,
                issuer: AurotroneIDIssuer(issuer: $0.issuer, clientID: $0.clientID, http: http),
                discovery: AurotroneIDDiscoveryAccount(origin: $0.discoveryOrigin, http: http))
        }
    }

    private let pendingRecoveryKey = "aurotrone.mac.openAuroID.pendingRecovery"

    func load() -> MacAurotroneIDDevice? {
        self.readDevice(self.key)
    }

    func pendingRecovery() -> MacAurotroneIDDevice? {
        guard let pending = self.readDevice(self.pendingRecoveryKey), pending.approvedWith == .recoveryV2,
              pending.deviceEnrollmentID != self.load()?.deviceEnrollmentID else { return nil }
        return pending
    }

    func stageRecovery(_ device: MacAurotroneIDDevice, replacing previousID: UUID? = nil) throws {
        try Task.checkCancellation()
        let pending = self.pendingRecovery()
        guard device.approvedWith == .recoveryV2, pending?.deviceEnrollmentID == previousID,
              device.deviceEnrollmentID != previousID else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
        if let pending {
            guard pending.hostname == device.hostname, pending.auroID == device.auroID,
                  pending.discoveryOrigin == device.discoveryOrigin
            else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
        }
        self.writeDevice(device, key: self.pendingRecoveryKey)
        if let previousID { AurotroneIDV2Credential.forget(enrollmentID: previousID) }
    }

    func clearPendingRecovery(_ id: UUID) {
        guard self.readDevice(self.pendingRecoveryKey)?.deviceEnrollmentID == id else { return }
        self.defaults.removeObject(forKey: self.pendingRecoveryKey)
        if self.load()?.deviceEnrollmentID != id { AurotroneIDV2Credential.forget(enrollmentID: id) }
    }

    private func readDevice(_ key: String) -> MacAurotroneIDDevice? {
        guard let fields = self.defaults.dictionary(forKey: key) as? [String: String],
              let hostname = fields["hostname"], let auroID = fields["auroID"],
              let origin = fields["discoveryOrigin"].flatMap(URL.init(string:)),
              let device = fields["deviceEnrollmentID"].flatMap(UUID.init(uuidString:)),
              let approval = fields["approvedWith"].flatMap(MacAurotroneIDDevice.Approval.init(rawValue:))
        else { return nil }
        return .init(
            hostname: hostname,
            auroID: auroID,
            discoveryOrigin: origin,
            deviceEnrollmentID: device,
            nodeEnrollmentID: fields["nodeEnrollmentID"].flatMap(UUID.init(uuidString:)),
            approvedWith: approval,
            memberRole: fields["memberRole"],
            memberAccountID: fields["memberAccountID"],
            ownerAccountID: fields["ownerAccountID"])
    }

    func requiresV2(hostname: String, auroID: String) -> Bool {
        self.v2Devices.contains { $0.hostname == hostname || $0.auroID == auroID }
    }

    var holdsV2: Bool {
        !self.v2Devices.isEmpty
    }

    private var v2Devices: [MacAurotroneIDDevice] {
        [self.load(), self.pendingRecovery()].compactMap(\.self).filter { $0.approvedWith == .recoveryV2 }
    }

    func save(_ device: MacAurotroneIDDevice?) {
        guard let device else {
            self.defaults.removeObject(forKey: self.key)
            return
        }
        self.writeDevice(device, key: self.key)
        self.clearRemoval()
    }

    private func writeDevice(_ device: MacAurotroneIDDevice, key: String) {
        var fields = [
            "hostname": device.hostname,
            "auroID": device.auroID,
            "discoveryOrigin": device.discoveryOrigin.absoluteString,
            "deviceEnrollmentID": device.deviceEnrollmentID.uuidString,
            "approvedWith": device.approvedWith.rawValue,
        ]
        fields["nodeEnrollmentID"] = device.nodeEnrollmentID?.uuidString
        fields["memberRole"] = device.memberRole
        fields["memberAccountID"] = device.memberAccountID
        fields["ownerAccountID"] = device.ownerAccountID
        self.defaults.set(fields, forKey: key)
    }

    func pendingJoin() -> MacAurotroneIDPendingJoin? {
        guard let fields = self.defaults.dictionary(forKey: self.pendingKey),
              let hostname = fields["hostname"] as? String, let auroID = fields["auroID"] as? String,
              let root = fields["rootFingerprint"] as? String,
              let origin = (fields["discoveryOrigin"] as? String).flatMap(URL.init(string:)),
              let device = (fields["deviceEnrollmentID"] as? String).flatMap(UUID.init(uuidString:)),
              let account = fields["accountID"] as? String, let requested = fields["requestedAt"] as? Double
        else { return nil }
        return .init(
            hostname: hostname,
            auroID: auroID,
            rootFingerprint: root,
            discoveryOrigin: origin,
            deviceEnrollmentID: device,
            accountID: account,
            requestedAt: Date(timeIntervalSince1970: requested),
            comparisonCode: fields["comparisonCode"] as? String)
    }

    func savePendingJoin(_ join: MacAurotroneIDPendingJoin?) {
        guard let join else {
            self.defaults.removeObject(forKey: self.pendingKey)
            return
        }
        var fields: [String: Any] = [
            "hostname": join.hostname, "auroID": join.auroID, "rootFingerprint": join.rootFingerprint,
            "discoveryOrigin": join.discoveryOrigin.absoluteString,
            "deviceEnrollmentID": join.deviceEnrollmentID.uuidString, "accountID": join.accountID,
            "requestedAt": join.requestedAt.timeIntervalSince1970,
        ]
        fields["comparisonCode"] = join.comparisonCode
        self.defaults.set(fields, forKey: self.pendingKey)
    }

    struct PendingNode {
        let id: UUID
        let origin: URL
        let join: AurotroneIDV2Join
    }

    private func pendingNodeKey(owner: UUID?) -> String {
        owner.map { "aurotrone.mac.openAuroID.pendingTools." + $0.uuidString } ?? "aurotrone.mac.openAuroID.pendingNode"
    }

    func stageNode(_ node: PendingNode, owner: UUID? = nil) throws {
        let key = self.pendingNodeKey(owner: owner)
        let current = self.defaults.dictionary(forKey: key)?["id"] as? String
        guard current == nil || current == node.id.uuidString else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
        try node.join.savePending(id: node.id, origin: node.origin)
        self.defaults.set(["id": node.id.uuidString, "origin": node.origin.absoluteString], forKey: key)
    }

    func pendingNode(owner: UUID? = nil) throws -> PendingNode? {
        let key = self.pendingNodeKey(owner: owner)
        guard let fields = self.defaults.dictionary(forKey: key) as? [String: String],
              let id = fields["id"].flatMap(UUID.init(uuidString:)), let text = fields["origin"] else { return nil }
        let origin = try AurotroneIDNodeEnrollmentLink.discoveryOrigin(text)
        let join = try AurotroneIDV2Join.resume(id: id, origin: origin)
        _ = try join.nodeDescription()
        return .init(id: id, origin: origin, join: join)
    }

    func clearPendingNode(_ id: UUID, owner: UUID? = nil) {
        let key = self.pendingNodeKey(owner: owner)
        guard self.defaults.dictionary(forKey: key)?["id"] as? String == id.uuidString else { return }
        self.defaults.removeObject(forKey: key)
        AurotroneIDV2Join.forgetPending(id: id)
    }

    func movePendingTools(from previous: UUID, to next: UUID) {
        let key = self.pendingNodeKey(owner: previous)
        guard let fields = self.defaults.dictionary(forKey: key) else { return }
        self.defaults.set(fields, forKey: self.pendingNodeKey(owner: next))
        self.defaults.removeObject(forKey: key)
    }

    func lastRemoval() -> MacAurotroneIDRemoval? {
        guard let fields = self.defaults.dictionary(forKey: self.removalKey),
              let hostname = fields["hostname"] as? String,
              let timestamp = fields["timestamp"] as? Double,
              let origin = (fields["origin"] as? String).flatMap(MacAurotroneIDRemoval.Origin.init(rawValue:))
        else { return nil }
        return .init(
            hostname: hostname,
            date: Date(timeIntervalSince1970: timestamp),
            origin: origin,
            member: fields["member"] as? Bool ?? false)
    }

    func clearRemoval() {
        self.defaults.removeObject(forKey: self.removalKey)
    }

    /// Retain the local intent while the signed revocation and its lost-response verification run.
    func beginLocalRemoval(_ device: MacAurotroneIDDevice) {
        self.localRemoval = device.deviceEnrollmentID
    }

    func endLocalRemoval(_ device: MacAurotroneIDDevice) {
        if self.localRemoval == device.deviceEnrollmentID { self.localRemoval = nil }
    }

    /// Both local removal and a verified remote removal retire the same device-local state.
    func remove(
        _ device: MacAurotroneIDDevice,
        origin: MacAurotroneIDRemoval.Origin,
        now: Date = Date(),
        stopRoute: () -> Void = { MacAurotroneIDOperatorRoute.shared.stop() },
        deselectNode: (() -> Void)? = nil,
        forgetKeys: ((MacAurotroneIDDevice) async -> Void)? = nil,
        clearPrimary: () -> Void = { try? AppStateStore.shared.setPrimaryGateway(.clear) }) async
    {
        guard let current = self.load(), current.deviceEnrollmentID == device.deviceEnrollmentID else { return }
        let device = current
        let removal = MacAurotroneIDRemoval(
            hostname: device.hostname,
            date: now,
            origin: self.localRemoval == device.deviceEnrollmentID ? .here : origin,
            member: device.memberRole != nil)
        self.defaults.set([
            "hostname": removal.hostname, "shortName": removal.shortName,
            "timestamp": removal.date.timeIntervalSince1970, "origin": removal.origin.rawValue,
            "member": removal.member,
        ], forKey: self.removalKey)
        stopRoute()
        if let deselectNode {
            deselectNode()
        } else if let nodeID = device.nodeEnrollmentID {
            MacNodeModeCoordinator.shared.deselectAurotroneIDTarget(enrollmentID: nodeID)
        }
        if let pending = try? self.pendingNode(owner: device.deviceEnrollmentID) {
            self.clearPendingNode(pending.id, owner: device.deviceEnrollmentID)
        }
        self.save(nil)
        clearPrimary()
        if let forgetKeys {
            await forgetKeys(device)
        } else {
            await self.signOut()
            await self.forgetKeys(device)
        }
    }

    /// The node coordinator's selection for this device's W_node, if it runs tools.
    func nodeTarget(_ device: MacAurotroneIDDevice) -> MacNodeAurotroneIDTarget? {
        guard device.memberRole == nil, device.memberAccountID == nil else { return nil }
        return device.nodeEnrollmentID.map {
            MacNodeAurotroneIDTarget(
                hostname: device.hostname,
                enrollmentID: $0,
                databaseURL: self.databaseURL,
                identityStore: AurotroneIDNodeIdentityKeychainStore(enrollmentID: $0, purpose: .node),
                auroID: device.approvedWith == .recoveryV2 ? device.auroID : nil,
                discoveryOrigin: device.approvedWith == .recoveryV2 ? device.discoveryOrigin : nil)
        }
    }

    /// What the operator route dials with: W, re-verified against the pin before every dial. The
    /// node key and Discovery session are read again for each verification, so turning tools on or
    /// off, or signing in again, takes effect without replacing the route.
    func operatorEnrollment() -> MacAurotroneIDOperatorEnrollment? {
        guard let device = self.load() else { return nil }
        let databaseURL = self.databaseURL
        return .init(id: device.deviceEnrollmentID, hostname: device.hostname) {
            if device.approvedWith == .recoveryV2 {
                let store = AurotroneIDNodeNativeTrustStore(
                    databaseURL: databaseURL,
                    enrollmentID: device.deviceEnrollmentID,
                    assertCurrent: {})
                let enrolled = try await AurotroneIDV2Credential.restore(
                    enrollmentID: device.deviceEnrollmentID,
                    hostname: device.hostname,
                    auroID: device.auroID,
                    discoveryOrigin: device.discoveryOrigin,
                    store: store)
                await store.close()
                guard enrolled.matchesOperator(memberAccountID: device.memberAccountID),
                      (device.memberRole == nil) == (device.memberAccountID == nil)
                else {
                    throw AurotroneIDNodeEnrollmentError.notAdmitted
                }
                let route = await MacAurotroneIDV2Route(store: self, device: device, channel: enrolled.channel)
                return MacAurotroneIDOperatorCredential(
                    identity: enrolled.identity,
                    verifiedTarget: { (enrolled.serverKey, enrolled.relayURL) },
                    close: {},
                    verifiedChannel: { try await route.resolve() },
                    signMembership: { statement in
                        try route.requireSelected()
                        return try enrolled.channel.dashboardMembershipProof(statement)
                    })
            }
            let peer = try await AurotroneIDNodeIdentity.loadOrCreate(store: AurotroneIDNodeIdentityKeychainStore(
                enrollmentID: device.deviceEnrollmentID, purpose: .devicePeer))
            let store = AurotroneIDNodeNativeTrustStore(
                databaseURL: databaseURL, enrollmentID: device.deviceEnrollmentID, assertCurrent: {})
            return MacAurotroneIDOperatorCredential(
                identity: peer,
                verifiedTarget: {
                    let nodeID = await MainActor.run { self.load()?.nodeEnrollmentID }
                    let node = try await nodeID.asyncMap {
                        try await AurotroneIDNodeIdentity.loadOrCreate(
                            store: AurotroneIDNodeIdentityKeychainStore(enrollmentID: $0, purpose: .node))
                    }
                    var used: AurotroneIDDiscoverySession?
                    do {
                        let target = try await AurotroneIDDeviceRoute.refresh(
                            hostname: device.hostname,
                            discoveryOrigin: device.discoveryOrigin,
                            peer: peer,
                            admission: device.admission,
                            node: node,
                            session: {
                                used = try await self.renewedSession(for: device)
                                return used
                            },
                            store: store)
                        return (target.serverKey, target.relayURL)
                    } catch let error as AurotroneIDNodeEnrollmentError
                        where error == .notAdmitted || error == .ownerReset
                    {
                        await self.remove(device, origin: .elsewhere)
                        throw error
                    } catch AurotroneIDNodeEnrollmentError.discoveryRejected(401) {
                        if let used { _ = await self.renewal?.refused(used) }
                        throw AurotroneIDNodeEnrollmentError.discoveryRejected(401)
                    }
                },
                close: { await store.close() })
        }
    }

    /// D for this device's own membership writes; it never crosses the node bridge.
    func deviceKey(_ device: MacAurotroneIDDevice) async throws -> AurotroneIDNodeIdentity {
        guard device.approvedWith != .recoveryV2 else { throw AurotroneIDNodeEnrollmentError.unsupportedVersion }
        return try await AurotroneIDNodeIdentity.loadOrCreate(store: AurotroneIDNodeIdentityKeychainStore(
            enrollmentID: device.deviceEnrollmentID, purpose: .device))
    }

    /// Deletes only the retired enrollment's keys, not a newly joined device's preferences.
    private func forgetKeys(_ device: MacAurotroneIDDevice) async {
        await Self.forgetKeys(device: device.deviceEnrollmentID, node: device.nodeEnrollmentID)
    }

    /// Deletes D and W (and W_node) of one enrollment from the Keychain.
    static func forgetKeys(device: UUID, node: UUID? = nil) async {
        AurotroneIDV2Credential.forget(enrollmentID: device)
        var stores = [
            AurotroneIDNodeIdentityKeychainStore(enrollmentID: device, purpose: .device),
            AurotroneIDNodeIdentityKeychainStore(enrollmentID: device, purpose: .devicePeer),
        ]
        if let node {
            AurotroneIDV2Credential.forget(enrollmentID: node)
            stores.append(AurotroneIDNodeIdentityKeychainStore(enrollmentID: node, purpose: .node))
        }
        for store in stores {
            try? await store.delete()
        }
    }

    // MARK: Discovery session (Keychain, device-only; it authenticates the person to Discovery only)

    func session() -> AurotroneIDDiscoverySession? {
        guard let session = self.sessionStorage.load(), session.expiresAt > Int64(Date().timeIntervalSince1970)
        else { return nil }
        return session
    }

    func session(for device: MacAurotroneIDDevice) -> AurotroneIDDiscoverySession? {
        self.session().flatMap { Self.readable($0, by: device) }
    }

    /// Like `session(for:)`, renewing the saved session first when it is missing or about to end.
    /// Throws `renewalUnavailable` while a saved refresh token can still renew it later.
    func renewedSession(for device: MacAurotroneIDDevice) async throws -> AurotroneIDDiscoverySession? {
        guard let renewal = self.renewal else { return self.session(for: device) }
        let now = Int64(Date().timeIntervalSince1970)
        if let session = await renewal.session().flatMap({ Self.readable($0, by: device) }),
           session.expiresAt > now + AurotroneIDDeviceRoute.minimumSessionLifetime
        {
            return session
        }
        guard self.signInEnded(for: device) else { throw AurotroneIDDeviceRouteError.renewalUnavailable }
        return nil
    }

    /// Whether only a new sign-in lets `device` re-read its auro. A v1 owner device with a node key
    /// reads the auro without a session; a v2 device always reads it with a session.
    func needsSignIn(_ device: MacAurotroneIDDevice) -> Bool {
        (device.approvedWith == .recoveryV2 || device.nodeEnrollmentID == nil) && self.signInEnded(for: device)
    }

    private func signInEnded(for device: MacAurotroneIDDevice) -> Bool {
        Self.signInEnded(saved: self.sessionStorage.load(), device: device, now: Int64(Date().timeIntervalSince1970))
    }

    /// Renewal deletes the saved session once the issuer refuses its refresh token and keeps it
    /// through an outage, so a saved refresh token means the sign-in has not ended.
    nonisolated static func signInEnded(
        saved: AurotroneIDDiscoverySession?,
        device: MacAurotroneIDDevice,
        now: Int64) -> Bool
    {
        guard let saved = saved.flatMap({ Self.readable($0, by: device) }) else { return true }
        return saved.refreshToken == nil && saved.expiresAt <= now + AurotroneIDDeviceRoute.minimumSessionLifetime
    }

    /// Signs the person in again for this device's auro and reconnects. A sign-in already running
    /// is joined rather than started twice.
    func signInAgain() async throws {
        try await self.signInAgain(authenticate: { freshLogin in
            guard let configuration = MacAurotroneIDConfiguration.current() else {
                throw AurotroneIDDeviceRouteError.signInRequired
            }
            let tokens = try await MacAurotroneIDSignIn(configuration: configuration).signIn(freshLogin: freshLogin)
            return try await AurotroneIDDiscoveryAccount(origin: configuration.discoveryOrigin)
                .createSession(idToken: tokens.idToken, refreshToken: tokens.refreshToken)
        }, reconnect: {
            MacAurotroneIDOperatorRoute.shared.stop()
            await GatewayEndpointStore.shared.refresh()
        })
    }

    func signInAgain(
        authenticate: @escaping @MainActor (Bool) async throws -> AurotroneIDDiscoverySession,
        reconnect: @escaping @MainActor () async -> Void) async throws
    {
        if let signingIn = self.signingIn { return try await signingIn.value }
        let task = Task { @MainActor in
            defer { self.signingIn = nil }
            let session = try await authenticate(self.rejectedAccount)
            if let device = self.load(), Self.readable(session, by: device) == nil {
                self.rejectedAccount = true
                throw MacAurotroneIDSignInAgainError.differentAccount(auro: device.hostname)
            }
            self.rejectedAccount = false
            self.saveSession(session)
            await reconnect()
        }
        self.signingIn = task
        try await task.value
    }

    func renewalDeferred(afterRefusalOf session: AurotroneIDDiscoverySession) async -> Bool {
        guard let renewal = self.renewal, await renewal.refused(session) == nil,
              let saved = self.sessionStorage.load() else { return false }
        return saved.token == session.token && saved.refreshToken != nil
    }

    private nonisolated static func readable(
        _ session: AurotroneIDDiscoverySession,
        by device: MacAurotroneIDDevice) -> AurotroneIDDiscoverySession?
    {
        if let account = device.memberAccountID ?? device.ownerAccountID,
           !account.utf8.elementsEqual(session.accountID.utf8) { return nil }
        return session
    }

    /// Saves a newly signed-in session with its refresh token, replacing any earlier one. A
    /// replaced refresh token is revoked at the issuer in the background.
    func saveSession(_ session: AurotroneIDDiscoverySession?) {
        guard let renewal = self.renewal else { return self.sessionStorage.save(session) }
        renewal.replace(with: session)
    }

    /// Revokes the refresh token at the issuer, then deletes it and the session.
    func signOut() async {
        guard let renewal = self.renewal else { return self.saveSession(nil) }
        await renewal.signOut()
    }
}

@MainActor
final class MacAurotroneIDV2Route {
    private let store: MacAurotroneIDDeviceStore
    private var device: MacAurotroneIDDevice
    private let route: AurotroneIDV2DialRoute
    private let retire: @MainActor (MacAurotroneIDDevice) async -> Void

    init(
        store: MacAurotroneIDDeviceStore,
        device: MacAurotroneIDDevice,
        channel: AurotroneIDV2Channel,
        retire: (@MainActor (MacAurotroneIDDevice) async -> Void)? = nil)
    {
        self.store = store
        self.device = device
        self.route = AurotroneIDV2DialRoute(channel)
        self.retire = retire ?? { [store] in await store.remove($0, origin: .elsewhere) }
    }

    func requireSelected() throws {
        guard self.store.load()?.sameOperator(as: self.device) == true else { throw CancellationError() }
    }

    func resolve() async throws -> AurotroneIDV2Channel {
        try await self.resolve { try await self.persist($0) }
    }

    func resolve(persist: @Sendable (AurotroneIDV2Auro) async throws -> Void) async throws -> AurotroneIDV2Channel {
        try self.requireSelected()
        let session: AurotroneIDDiscoverySession?
        do {
            session = try await self.store.renewedSession(for: self.device)
        } catch AurotroneIDDeviceRouteError.renewalUnavailable {
            session = nil
        }
        try self.requireSelected()
        let discovery = AurotroneIDDiscoveryAccount(origin: self.device.discoveryOrigin, http: self.store.http)
        let channel: AurotroneIDV2Channel
        do {
            channel = try await self.route.resolve(session: session, discovery: discovery, persist: persist)
        } catch AurotroneIDNodeEnrollmentError.discoveryRejected(401) {
            guard let session, await self.store.renewalDeferred(afterRefusalOf: session) else {
                throw AurotroneIDNodeEnrollmentError.discoveryRejected(401)
            }
            try Task.checkCancellation()
            channel = try await self.route.resolve(session: nil, discovery: discovery, persist: persist)
        } catch let error as AurotroneIDNodeEnrollmentError where error == .notAdmitted || error == .ownerReset {
            await self.retire(self.device)
            throw error
        }
        try self.requireSelected()
        return channel
    }

    private func persist(_ auro: AurotroneIDV2Auro) async throws {
        let previous = self.device
        let id = try await AurotroneIDV2Credential.updateRoute(
            .discovered(auro),
            enrollmentID: previous.deviceEnrollmentID,
            hostname: previous.hostname,
            auroID: previous.auroID,
            discoveryOrigin: previous.discoveryOrigin,
            databaseURL: self.store.databaseURL)
        guard id != previous.deviceEnrollmentID else { return }
        guard let current = self.store.load(), current.sameOperator(as: previous), !Task.isCancelled else {
            AurotroneIDV2Credential.forget(enrollmentID: id)
            throw CancellationError()
        }
        self.device = current
        self.device.deviceEnrollmentID = id
        self.device.memberRole = auro.memberRole
        self.store.save(self.device)
        self.store.movePendingTools(from: previous.deviceEnrollmentID, to: id)
        MacAurotroneIDOperatorRoute.shared.didRefreshRoute(from: previous.deviceEnrollmentID, to: id)
        AurotroneIDV2Credential.forget(enrollmentID: previous.deviceEnrollmentID)
    }
}

extension Optional {
    fileprivate func asyncMap<T>(_ transform: (Wrapped) async throws -> T) async rethrows -> T? {
        guard let self else { return nil }
        return try await transform(self)
    }
}
