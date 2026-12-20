import CryptoKit
import Foundation

@available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
public struct AurotroneIDV2Credential: Sendable {
    public let identity: AurotroneIDNodeIdentity
    public let channel: AurotroneIDV2Channel
    public let serverKey: String
    public let relayURL: URL

    private let nodeRoute: AurotroneIDV2NodeRoute?
    public var isNode: Bool {
        self.channel.context.role == .node
    }

    public func matchesBinding(digest: String, generation: String, accountID: String) -> Bool {
        self.channel.route.bindingDigest == digest &&
            self.channel.context.generation.utf8.elementsEqual(generation.utf8) &&
            self.channel.context.accountID.utf8.elementsEqual(accountID.utf8)
    }

    public func matchesOperator(memberAccountID: String?) -> Bool {
        let context = self.channel.context
        if let memberAccountID {
            return context.role == .member && context.accountID.utf8.elementsEqual(memberAccountID.utf8)
        }
        return context.role == .owner
    }

    private static let service = "ai.aurotrone.aurotrone-id-v2"

    public static func forget(enrollmentID: UUID) {
        GenericPasswordKeychainStore.delete(service: self.service, account: enrollmentID.uuidString)
        AurotroneIDV2NodeRoute.forget(enrollmentID: enrollmentID)
        AurotroneIDV2Join.forgetPending(id: enrollmentID)
    }

    public static func restore(
        enrollmentID: UUID,
        hostname: String,
        auroID: String,
        discoveryOrigin: URL,
        store: AurotroneIDNodeNativeTrustStore) async throws -> Self
    {
        try await self.load(
            enrollmentID: enrollmentID,
            hostname: hostname,
            auroID: auroID,
            discoveryOrigin: discoveryOrigin,
            store: store).credential
    }

    private static func load(
        enrollmentID: UUID,
        hostname: String,
        auroID: String,
        discoveryOrigin: URL,
        store: AurotroneIDNodeNativeTrustStore) async throws -> (credential: Self, secret: SymmetricKey, evidence: Data)
    {
        guard let record = try await store.savedEnrollment(hostname: hostname),
              record.enrollmentID == enrollmentID, record.discoveryOrigin == discoveryOrigin,
              let encoded = GenericPasswordKeychainStore.loadString(service: service, account: enrollmentID.uuidString)
        else { throw AurotroneIDNodeEnrollmentError.invalidIdentity }
        var bytes = try AurotroneIDNodeIdentity.decodeBase64URL(encoded, count: 128)
        defer { bytes.resetBytes(in: 0..<bytes.count) }
        guard bytes.suffix(32).elementsEqual(SHA256.hash(data: record.evidence)) else {
            throw AurotroneIDNodeEnrollmentError.invalidIdentity
        }
        let credential = try self.restore(
            evidence: record.evidence,
            secret: SymmetricKey(data: bytes.prefix(96)),
            hostname: hostname,
            auroID: auroID,
            nodeRoute: { try AurotroneIDV2NodeRoute(enrollmentID: enrollmentID) })
        guard credential.identity.peerKey == record.peerKey, credential.serverKey == record.serverKey,
              credential.relayURL == record.relayURL else { throw AurotroneIDNodeEnrollmentError.invalidIdentity }
        return (credential, SymmetricKey(data: bytes.prefix(96)), record.evidence)
    }

    public func resolveNodeChannel(
        discovery: AurotroneIDDiscoveryAccount,
        assertCurrent: @Sendable () throws -> Void = {}) async throws -> AurotroneIDV2Channel
    {
        guard self.isNode, let nodeRoute else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
        let context = self.channel.context
        let path = try "/v2/auros/\(AurotroneIDV2Relay.segment(context.auroID))/node-route/\(nodeRoute.requestID)"
        let data = try await discovery.call("GET", path, bearer: nil, expectedStatus: 200)
        let state = try AurotroneIDCanonicalJSON.parse(data).fields(["result", "auro"])
        let result = try state["result"]!.fields(["ok", "grantId", "scopeDigest"])
        let auro = try AurotroneIDV2Auro(state["auro"]!, accountID: nil)
        guard result["ok"] == .bool(true), result["grantId"] == .string(self.channel.grantID),
              result["scopeDigest"] == .string(self.channel.scopeDigest),
              auro.route.bindingDigest == self.channel.route.bindingDigest
        else {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        try nodeRoute.accept(auro.route, enrolled: self.channel.route, assertCurrent: assertCurrent)
        return AurotroneIDV2Channel(
            device: self.channel.device,
            context: context,
            route: auro.route,
            grantID: self.channel.grantID,
            scopeDigest: self.channel.scopeDigest,
            clientKey: self.channel.clientKey)
    }

    public enum RouteUpdate: Sendable {
        case signed(String)
        case discovered(AurotroneIDV2Auro)
    }

    public static func updateRoute(
        _ update: RouteUpdate,
        enrollmentID: UUID,
        hostname: String,
        auroID: String,
        discoveryOrigin: URL,
        databaseURL: URL) async throws -> UUID
    {
        let source = AurotroneIDNodeNativeTrustStore(
            databaseURL: databaseURL,
            enrollmentID: enrollmentID,
            assertCurrent: {})
        let current = try await Self.load(
            enrollmentID: enrollmentID,
            hostname: hostname,
            auroID: auroID,
            discoveryOrigin: discoveryOrigin,
            store: source)
        await source.close()
        let next = try current.credential.updatingRoute(update, evidence: current.evidence)
        if next == current.evidence { return enrollmentID }
        let id = UUID()
        let updated = AurotroneIDNodeNativeTrustStore(databaseURL: databaseURL, enrollmentID: id, assertCurrent: {})
        let credential = try self.restore(evidence: next, secret: current.secret, hostname: hostname, auroID: auroID)
        try await updated.saveV2Evidence(
            .init(
                enrollmentID: id,
                discoveryOrigin: discoveryOrigin,
                relayURL: credential.relayURL,
                serverKey: credential.serverKey,
                peerKey: credential.identity.peerKey,
                evidence: next),
            hostname: hostname)
        await updated.close()
        do {
            try current.credential.nodeRoute?.accept(
                credential.channel.route,
                enrolled: current.credential.channel.route,
                assertCurrent: {},
                replacingWith: id)
            try Self.retain(secret: current.secret, evidence: next, enrollmentID: id)
        } catch {
            Self.forget(enrollmentID: id)
            throw error
        }
        return id
    }

    func updatingRoute(_ update: RouteUpdate, evidence: Data) throws -> Data {
        typealias JSON = AurotroneIDCanonicalJSON
        guard case var .object(record) = try JSON.parse(evidence), let approval = record["approval"],
              case var .object(fields) = approval else { throw AurotroneIDNodeEnrollmentError.malformed }
        let current = self.channel.route
        let route: AurotroneIDV2Route
        let predecessor: JSON
        switch update {
        case let .signed(text):
            let target = try AurotroneIDV2Target(approval)
            route = try AurotroneIDV2Route(
                binding: target.binding,
                bindingDigest: current.bindingDigest,
                context: target.context,
                hostname: target.hostname,
                text: text,
                previous: current)
            predecessor = current.checkpoint
        case let .discovered(auro):
            guard auro.route.bindingDigest == current.bindingDigest,
                  auro.context.role == self.channel.context.role,
                  auro.context.accountID.utf8.elementsEqual(self.channel.context.accountID.utf8),
                  auro.route.revision > current.revision || auro.route.checkpoint == current.checkpoint
            else {
                throw AurotroneIDNodeEnrollmentError.rollback
            }
            if let scope = auro.memberScope, scope != self.channel.scopeDigest {
                guard case var .object(grant) = fields["grant"] else { throw AurotroneIDNodeEnrollmentError.malformed }
                grant["scopeDigest"] = .string(scope)
                fields["grant"] = .object(grant)
                record["scopeDigest"] = .string(scope)
            }
            route = auro.route
            predecessor = auro.predecessor
        }
        if route.revision == current.revision {
            record["approval"] = .object(fields)
            return JSON.object(record).encoded
        }
        fields["previousRoute"] = .object([
            "serverKey": .string(route.serverKey), "checkpoint": route.checkpoint,
            "text": .string(route.text), "predecessor": predecessor,
        ])
        fields["routeText"] = .string(route.text)
        record["approval"] = .object(fields)
        record["route"] = .string(route.text)
        return JSON.object(record).encoded
    }

    static func restore(
        evidence: Data,
        secret: SymmetricKey,
        hostname: String,
        auroID: String,
        nodeRoute: () throws -> AurotroneIDV2NodeRoute? = { nil }) throws -> Self
    {
        let record = try AurotroneIDCanonicalJSON.parse(evidence).fields([
            "v", "approval", "grantId", "scopeDigest", "keys", "peerKey", "route", "operationId",
        ])
        guard record["v"] == .integer(2) else { throw AurotroneIDNodeEnrollmentError.unsupportedVersion }
        let target = try AurotroneIDV2Target(record["approval"]!)
        let keys = try AurotroneIDV2Keys(secret: secret)
        guard target.hostname == hostname, target.context.auroID.utf8.elementsEqual(auroID.utf8),
              record["keys"] == keys.device.keys, record["peerKey"] == .string(keys.peer.peerKey)
        else { throw AurotroneIDNodeEnrollmentError.invalidIdentity }
        let id = try record["grantId"]!.text()
        let scope = try record["scopeDigest"]!.text()
        try target.verifyGrant(id: id, scope: scope)
        let route = try target.verifiedRoute(record["route"]!.text())
        return try Self(
            identity: keys.peer,
            channel: AurotroneIDV2Channel(
                device: keys.device,
                context: target.context,
                route: route,
                grantID: id,
                scopeDigest: scope,
                clientKey: keys.peer.peerKey),
            serverKey: route.serverKey,
            relayURL: target.relayURL,
            nodeRoute: target.context.role == .node ? nodeRoute() : nil)
    }

    #if os(macOS) || os(iOS)
    public func confirmAdmission(accountID: String) async throws {
        guard !self.isNode, accountID.utf8.elementsEqual(self.channel.context.accountID.utf8) else {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        let endpoint = try await AurotroneIDNodeNativeEndpoint.bind(identity: self.identity, relayURL: self.relayURL)
        let tunnel = AurotroneIDNodeTunnel(endpoint: endpoint, channel: self.channel, relayURL: self.relayURL)
        do {
            try await tunnel.authenticate()
            await tunnel.shutdown()
        } catch {
            await tunnel.shutdown()
            throw error
        }
    }
    #endif

    static func retain(secret: SymmetricKey, evidence: Data, enrollmentID: UUID) throws {
        var bytes = secret.withUnsafeBytes { Data($0) }
        defer { bytes.resetBytes(in: 0..<bytes.count) }
        bytes.append(contentsOf: SHA256.hash(data: evidence))
        try GenericPasswordKeychainStore.saveStringResult(
            AurotroneIDNodeIdentity.base64URL(bytes), service: Self.service, account: enrollmentID.uuidString).get()
    }
}

@available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
extension AurotroneIDV2Enrollment {
    public func enroll(
        kit: String?,
        askOwner: Bool = false,
        withdrawing: @Sendable () -> Bool = { false },
        session: AurotroneIDDiscoverySession,
        idToken: String,
        discovery: AurotroneIDDiscoveryAccount,
        databaseURL: URL,
        confirm: @Sendable (String) async throws -> Bool,
        onStaged: @escaping @MainActor @Sendable (_ id: UUID, _ replacing: UUID?) throws -> Void) async throws -> UUID
    {
        try await self.enroll(
            kit: kit,
            askOwner: askOwner,
            withdrawing: withdrawing,
            session: session,
            idToken: idToken,
            discovery: discovery,
            confirm: confirm,
            stage: { record, id, previous in
                let evidence = record.encoded
                let credential = try AurotroneIDV2Credential.restore(
                    evidence: evidence,
                    secret: self.keys.secret,
                    hostname: self.target.hostname,
                    auroID: self.target.auroID)
                let store = AurotroneIDNodeNativeTrustStore(
                    databaseURL: databaseURL,
                    enrollmentID: id,
                    assertCurrent: {})
                try await store.saveV2Evidence(
                    .init(
                        enrollmentID: id,
                        discoveryOrigin: discovery.origin,
                        relayURL: credential.relayURL,
                        serverKey: credential.serverKey,
                        peerKey: self.keys.peer.peerKey,
                        evidence: evidence),
                    hostname: self.target.hostname)
                await store.close()
                try AurotroneIDV2Credential.retain(secret: self.keys.secret, evidence: evidence, enrollmentID: id)
                do {
                    try await onStaged(id, previous)
                } catch {
                    AurotroneIDV2Credential.forget(enrollmentID: id)
                    throw error
                }
            })
    }
}

@available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
public actor AurotroneIDV2DialRoute {
    private var channel: AurotroneIDV2Channel

    public init(_ channel: AurotroneIDV2Channel) {
        self.channel = channel
    }

    public func resolve(
        session: AurotroneIDDiscoverySession?,
        discovery: AurotroneIDDiscoveryAccount,
        persist: @Sendable (AurotroneIDV2Auro) async throws -> Void) async throws -> AurotroneIDV2Channel
    {
        let context = self.channel.context
        guard let session, session.accountID.utf8.elementsEqual(context.accountID.utf8) else { return self.channel }
        let owned: [AurotroneIDV2Auro]
        do {
            owned = try await discovery.accessibleAuros(session)
        } catch AurotroneIDNodeEnrollmentError.discoveryRejected(401) {
            throw AurotroneIDNodeEnrollmentError.discoveryRejected(401)
        } catch {
            try Task.checkCancellation()
            return self.channel
        }
        try Task.checkCancellation()
        guard let auro = owned.first(where: { $0.auroID.utf8.elementsEqual(context.auroID.utf8) }) else {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        guard auro.context.generation.utf8.elementsEqual(context.generation.utf8) else {
            throw AurotroneIDNodeEnrollmentError.ownerReset
        }
        guard auro.context.role == context.role, auro.route.bindingDigest == self.channel.route.bindingDigest else {
            throw AurotroneIDNodeEnrollmentError.notAdmitted
        }
        let scope = auro.memberScope ?? self.channel.scopeDigest
        guard auro.route.revision > self.channel.route.revision ||
            (auro.route.checkpoint == self.channel.route.checkpoint && scope != self.channel.scopeDigest)
        else { return self.channel }
        try await persist(auro)
        self.channel = AurotroneIDV2Channel(
            device: self.channel.device,
            context: context,
            route: auro.route,
            grantID: self.channel.grantID,
            scopeDigest: scope,
            clientKey: self.channel.clientKey)
        return self.channel
    }
}
