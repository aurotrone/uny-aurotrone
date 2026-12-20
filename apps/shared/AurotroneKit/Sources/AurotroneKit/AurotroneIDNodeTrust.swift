import CryptoKit
import Foundation

public struct AurotroneIDNodeTrustState: Codable, Sendable, Equatable {
    public let auroID: String
    public let rootFingerprint: String
    public let bindingSequence: Int64
    public let snapshotSequence: Int64
    public let snapshotIssuedAt: Int64
    public let snapshotBindingSequence: Int64
    public let snapshotGatewayKey: String?
    public let bindingGatewayKey: String?

    public init(
        auroID: String,
        rootFingerprint: String,
        bindingSequence: Int64,
        snapshotSequence: Int64,
        snapshotIssuedAt: Int64,
        snapshotBindingSequence: Int64,
        snapshotGatewayKey: String? = nil,
        bindingGatewayKey: String? = nil)
    {
        self.auroID = auroID
        self.rootFingerprint = rootFingerprint
        self.bindingSequence = bindingSequence
        self.snapshotSequence = snapshotSequence
        self.snapshotIssuedAt = snapshotIssuedAt
        self.snapshotBindingSequence = snapshotBindingSequence
        self.snapshotGatewayKey = snapshotGatewayKey
        self
            .bindingGatewayKey = bindingGatewayKey ??
            (snapshotBindingSequence == bindingSequence ? snapshotGatewayKey : nil)
    }

    public func clampedLegacy() -> Self {
        guard self.snapshotGatewayKey == nil else { return self }
        return .init(
            auroID: self.auroID,
            rootFingerprint: self.rootFingerprint,
            bindingSequence: self.bindingSequence,
            snapshotSequence: 0,
            snapshotIssuedAt: 0,
            snapshotBindingSequence: min(self.snapshotBindingSequence, self.bindingSequence),
            bindingGatewayKey: self.bindingGatewayKey)
    }

    func orders(_ gatewayKey: String?) -> Bool {
        (self.snapshotGatewayKey ?? gatewayKey) == gatewayKey
    }
}

public protocol AurotroneIDNodeTrustStore: Sendable {
    func load(hostname: String) async throws -> AurotroneIDNodeTrustState?
    func observe(hostname: String, state: AurotroneIDNodeTrustState) async throws
    func commit(_ target: AurotroneIDNodeTrustTarget) async throws
    func prepareEnrollment(_ request: AurotroneIDEnrollmentTrustRequest) async throws
}

public struct AurotroneIDNodeTrustTarget: Sendable {
    public let hostname: String
    public let discoveryOrigin: URL
    public let relayURL: URL
    public let serverKey: String
    public let peerKey: String
    public let state: AurotroneIDNodeTrustState
    public let evidence: Data
}

struct AurotroneIDNodeTrustAssessment: Sendable {
    let observation: AurotroneIDNodeTrustState?
    let verdict: Result<AurotroneIDNodeTrustTarget, AurotroneIDNodeEnrollmentError>
}

public enum AurotroneIDAdmission: Sendable {
    case node, owner, member
}

enum AurotroneIDNodeTrust {
    static func assess(
        response: Data,
        link: AurotroneIDNodeEnrollmentLink,
        discoveryOrigin: URL,
        peerKey: String,
        previous: AurotroneIDNodeTrustState?,
        now: Int64) throws
        -> AurotroneIDNodeTrustAssessment
    {
        try self.assess(
            response: response,
            hostname: link.hostname,
            pin: (link.auroID, link.rootFingerprint),
            discoveryOrigin: discoveryOrigin,
            listed: (peerKey, .node),
            previous: previous,
            now: now)
    }

    static func assessRefresh(
        response: Data,
        hostname: String,
        discoveryOrigin: URL,
        peerKey: String,
        previous: AurotroneIDNodeTrustState,
        now: Int64) throws
        -> AurotroneIDNodeTrustAssessment
    {
        try self.assess(
            response: response,
            hostname: hostname,
            pin: (previous.auroID, previous.rootFingerprint),
            discoveryOrigin: discoveryOrigin,
            listed: (peerKey, .node),
            previous: previous,
            now: now)
    }

    static func assessDevice(
        response: Data,
        hostname: String,
        pin: (auroID: String, rootFingerprint: String),
        discoveryOrigin: URL,
        listed: (peerKey: String, admission: AurotroneIDAdmission),
        previous: AurotroneIDNodeTrustState?,
        now: Int64) throws -> AurotroneIDNodeTrustAssessment
    {
        try self.assess(
            response: response,
            hostname: hostname,
            pin: pin,
            discoveryOrigin: discoveryOrigin,
            listed: (listed.peerKey, listed.admission),
            previous: previous,
            now: now)
    }

    static func verifiedSnapshotSequence(
        response: Data,
        hostname: String,
        auroID: String,
        rootFingerprint: String,
        discoveryOrigin: URL,
        previous: AurotroneIDNodeTrustState?,
        now: Int64) throws -> Int64
    {
        try self.assess(
            response: response,
            hostname: hostname,
            pin: (auroID, rootFingerprint),
            discoveryOrigin: discoveryOrigin,
            listed: ("", nil),
            previous: previous,
            now: now)
            .verdict.get().state.snapshotSequence
    }

    static func assess(
        response: Data,
        hostname expectedHostname: String,
        pin: (auroID: String, rootFingerprint: String),
        discoveryOrigin: URL,
        listed: (peerKey: String, admission: AurotroneIDAdmission?),
        previous: AurotroneIDNodeTrustState?,
        now: Int64) throws -> AurotroneIDNodeTrustAssessment
    {
        guard now >= 0, now <= 9_007_199_254_740_991 else { throw AurotroneIDNodeEnrollmentError.malformed }
        let response = try AurotroneIDCanonicalJSON.parse(response).fields(["descriptor", "snapshot"])
        let descriptor = try response["descriptor"]!.fields([
            "v", "auro_id", "transport", "relay_url", "root_pub", "binding", "published_at",
        ], optional: ["reset"])
        try self.version(descriptor["v"]!)
        guard try descriptor["transport"]!.text() == "iroh" else { throw AurotroneIDNodeEnrollmentError.malformed }
        if let reset = descriptor["reset"] { try self.validateReset(reset) }
        let auro = try identifier(descriptor["auro_id"]!)
        guard auro == pin.auroID else { throw AurotroneIDNodeEnrollmentError.wrongAuro }
        let root = try key(descriptor["root_pub"]!, prefix: "ed25519:")
        let rootBytes = try AurotroneIDNodeIdentity.unhex(root, prefix: "ed25519:")
        guard "fp:" + AurotroneIDNodeIdentity.hex(SHA256.hash(data: rootBytes)) == pin.rootFingerprint else {
            try self.rejectChangedRoot(descriptor: descriptor, hostname: expectedHostname, previous: previous)
        }
        let relay = try AurotroneIDNodeEnrollmentLink.routingURL(descriptor["relay_url"]!.text(), originOnly: false)
        _ = try descriptor["published_at"]!.number()
        let binding = try envelope(descriptor["binding"]!, type: "ServerBinding", signer: root)
        let body = try binding.fields([
            "auro_id",
            "hostname",
            "k_srv",
            "k_gw",
            "binding_seq",
            "root_epoch",
            "issued_at",
        ])
        guard try self.identifier(body["auro_id"]!) == auro else { throw AurotroneIDNodeEnrollmentError.wrongAuro }
        let hostname = try body["hostname"]!.text()
        guard AurotroneIDNodeEnrollmentLink.validHostname(hostname), hostname == expectedHostname else {
            throw AurotroneIDNodeEnrollmentError.wrongHost
        }
        let server = try key(body["k_srv"]!, prefix: "iroh:")
        let gateway = try key(body["k_gw"]!, prefix: "ed25519:")
        let bindingSequence = try body["binding_seq"]!.number(minimum: 1)
        guard try body["root_epoch"]!.number() == 1 else { throw AurotroneIDNodeEnrollmentError.malformed }
        _ = try body["issued_at"]!.number()
        if let previous {
            guard previous.auroID == auro, previous.rootFingerprint == pin.rootFingerprint else {
                throw AurotroneIDNodeEnrollmentError.rootMismatch
            }
            guard bindingSequence >= previous.bindingSequence else { throw AurotroneIDNodeEnrollmentError.rollback }
        }
        let pinned = AurotroneIDNodeTrustState(
            auroID: auro,
            rootFingerprint: pin.rootFingerprint,
            bindingSequence: bindingSequence,
            snapshotSequence: previous?.snapshotSequence ?? 0,
            snapshotIssuedAt: previous?.snapshotIssuedAt ?? 0,
            snapshotBindingSequence: previous?
                .snapshotBindingSequence ?? bindingSequence,
            snapshotGatewayKey: previous?.snapshotGatewayKey,
            bindingGatewayKey: gateway)
        do {
            let snapshot = try envelope(response["snapshot"]!, type: "MembershipSnapshot", signer: gateway)
            let fields = try validateSnapshot(snapshot)
            guard try self.identifier(fields["auro_id"]!) == auro else { throw AurotroneIDNodeEnrollmentError.wrongAuro }
            let sequence = try fields["seq"]!.number()
            let issued = try fields["issued_at"]!.number()
            let snapshotBinding = try fields["binding_seq"]!.number(minimum: 1)
            if snapshotBinding > bindingSequence {
                return .init(observation: pinned, verdict: .failure(.rollback))
            }
            let candidate = AurotroneIDNodeTrustState(
                auroID: auro,
                rootFingerprint: pin.rootFingerprint,
                bindingSequence: bindingSequence,
                snapshotSequence: sequence,
                snapshotIssuedAt: issued,
                snapshotBindingSequence: bindingSequence,
                snapshotGatewayKey: gateway,
                bindingGatewayKey: gateway)
            let observation = issued <= now + 300 ? try self.mergeObservation(candidate, with: previous) : pinned
            let refusal: AurotroneIDNodeEnrollmentError? = if (previous?.snapshotBindingSequence ?? 0) >
                bindingSequence
            {
                .rollback
            } else if issued > now + 300 || issued < now - 10800 {
                .staleSnapshot
            } else if let previous, previous.orders(gateway), olderSnapshot(candidate, than: previous) {
                .rollback
            } else if snapshotBinding < bindingSequence {
                .rollback
            } else if try !self.admits(fields, peerKey: listed.peerKey, as: listed.admission) {
                .notAdmitted
            } else {
                nil
            }
            if let refusal {
                return .init(observation: observation, verdict: .failure(refusal))
            }
            let target = AurotroneIDNodeTrustTarget(
                hostname: hostname,
                discoveryOrigin: discoveryOrigin,
                relayURL: relay,
                serverKey: server,
                peerKey: listed.peerKey,
                state: observation ?? candidate,
                evidence: AurotroneIDCanonicalJSON.object(response).encoded)
            return .init(observation: observation, verdict: .success(target))
        } catch let error as AurotroneIDNodeEnrollmentError {
            return .init(observation: pinned, verdict: .failure(error))
        }
    }

    private static func admits(
        _ snapshot: [String: AurotroneIDCanonicalJSON],
        peerKey: String,
        as admission: AurotroneIDAdmission?) throws -> Bool
    {
        switch admission {
        case .node: try self.strings(snapshot["node_peer_keys"]!).contains(peerKey)
        case .owner: try self.strings(snapshot["owner_peer_keys"]!).contains(peerKey)
        case .member:
            try snapshot["members"]!.list().contains { member in
                try self.strings(member.fields(["account_id", "role", "peer_keys"])["peer_keys"]!).contains(peerKey)
            }
        case nil: true
        }
    }

    static func mergeObservation(
        _ candidate: AurotroneIDNodeTrustState,
        with current: AurotroneIDNodeTrustState?) throws -> AurotroneIDNodeTrustState
    {
        guard let current else { return candidate }
        guard candidate.auroID == current.auroID, candidate.rootFingerprint == current.rootFingerprint else {
            throw AurotroneIDNodeEnrollmentError.rootMismatch
        }
        let sameKey = current.orders(candidate.snapshotGatewayKey)
        let newest = sameKey
            ? (olderSnapshot(current, than: candidate) ? candidate : current)
            : (candidate.snapshotBindingSequence > current.snapshotBindingSequence ? candidate : current)
        return .init(
            auroID: candidate.auroID,
            rootFingerprint: candidate.rootFingerprint,
            bindingSequence: max(candidate.bindingSequence, current.bindingSequence),
            snapshotSequence: newest.snapshotSequence,
            snapshotIssuedAt: newest.snapshotIssuedAt,
            snapshotBindingSequence: max(candidate.snapshotBindingSequence, current.snapshotBindingSequence),
            snapshotGatewayKey: sameKey ? (candidate.snapshotGatewayKey ?? current.snapshotGatewayKey)
                : newest.snapshotGatewayKey,
            bindingGatewayKey: candidate.bindingSequence > current.bindingSequence
                ? candidate.bindingGatewayKey : (candidate.bindingSequence == current.bindingSequence
                    ? (candidate.bindingGatewayKey ?? current.bindingGatewayKey) : current.bindingGatewayKey))
    }

    private static func olderSnapshot(
        _ candidate: AurotroneIDNodeTrustState,
        than current: AurotroneIDNodeTrustState) -> Bool
    {
        candidate.snapshotSequence < current.snapshotSequence ||
            (candidate.snapshotSequence == current.snapshotSequence && candidate.snapshotIssuedAt < current
                .snapshotIssuedAt)
    }

    static func validateCommit(
        _ candidate: AurotroneIDNodeTrustState,
        replacing current: AurotroneIDNodeTrustState?) throws
    {
        guard let current else { return }
        guard candidate.auroID == current.auroID, candidate.rootFingerprint == current.rootFingerprint else {
            throw AurotroneIDNodeEnrollmentError.rootMismatch
        }
        let ordered = current.orders(candidate.snapshotGatewayKey)
            ? !self.olderSnapshot(candidate, than: current)
            : candidate.snapshotBindingSequence > current.snapshotBindingSequence
        guard candidate.bindingSequence >= current.bindingSequence,
              candidate.bindingSequence >= current.snapshotBindingSequence, ordered
        else { throw AurotroneIDNodeEnrollmentError.rollback }
    }

    static func envelope(
        _ value: AurotroneIDCanonicalJSON,
        type: String,
        signer: String) throws -> AurotroneIDCanonicalJSON
    {
        let fields = try value.fields(["v", "type", "body", "signer", "alg", "sig"])
        try self.version(fields["v"]!)
        guard try fields["type"]!.text() == type, try fields["alg"]!.text() == "ed25519",
              try self.key(fields["signer"]!, prefix: "ed25519:") == signer
        else { throw AurotroneIDNodeEnrollmentError.badSignature }
        let signature = try AurotroneIDNodeIdentity.decodeBase64URL(fields["sig"]!.text(), count: 64)
        let publicKey = try Curve25519.Signing.PublicKey(rawRepresentation:
            AurotroneIDNodeIdentity.unhex(signer, prefix: "ed25519:"))
        let body = fields["body"]!
        guard publicKey.isValidSignature(signature, for: Data("aurotrone/\(type)/v1\0".utf8) + body.encoded) else {
            throw AurotroneIDNodeEnrollmentError.badSignature
        }
        return body
    }

    private static func validateSnapshot(_ value: AurotroneIDCanonicalJSON) throws -> [String: AurotroneIDCanonicalJSON] {
        let fields = try value.fields([
            "auro_id",
            "seq",
            "binding_seq",
            "owner_devices",
            "owner_peer_keys",
            "node_peer_keys",
            "members",
            "protocols",
            "issued_at",
        ])
        let capabilities = ["approve_device", "bind", "invite", "manage_members"]
        for item in try fields["owner_devices"]!.list() {
            let owner = try item.fields(["device_pub", "caps"])
            _ = try self.key(owner["device_pub"]!, prefix: "ed25519:")
            let caps = try strings(owner["caps"]!)
            guard caps.allSatisfy(capabilities.contains) else { throw AurotroneIDNodeEnrollmentError.malformed }
        }
        _ = try self.strings(fields["owner_peer_keys"]!, prefix: "iroh:")
        _ = try self.strings(fields["node_peer_keys"]!, prefix: "iroh:")
        for item in try fields["members"]!.list() {
            let member = try item.fields(["account_id", "role", "peer_keys"])
            let account = try member["account_id"]!.text()
            guard !account.isEmpty, account.utf16.count <= 256,
                  try AurotroneIDNodeEnrollmentLink.matches(member["role"]!.text(), "^[a-z][a-z0-9_-]{0,63}$")
            else { throw AurotroneIDNodeEnrollmentError.malformed }
            _ = try self.strings(member["peer_keys"]!, prefix: "iroh:")
        }
        let protocols = try fields["protocols"]!.fields(["statement", "descriptor"])
        for value in protocols.values {
            let versions = try value.list().map { try $0.number(minimum: 1) }
            guard !versions.isEmpty, zip(versions, versions.dropFirst()).allSatisfy({ pair in pair.0 < pair.1 }) else {
                throw AurotroneIDNodeEnrollmentError.malformed
            }
        }
        return fields
    }

    private static func validateReset(_ value: AurotroneIDCanonicalJSON) throws {
        let reset = try value.fields(["previous_root_pub", "previous_binding", "statement"])
        _ = try self.key(reset["previous_root_pub"]!, prefix: "ed25519:")
        let previous = try resetStatementBody(reset["previous_binding"]!, type: "ServerBinding").fields([
            "auro_id", "hostname", "k_srv", "k_gw", "binding_seq", "root_epoch", "issued_at",
        ])
        _ = try self.identifier(previous["auro_id"]!)
        guard try AurotroneIDNodeEnrollmentLink.validHostname(previous["hostname"]!.text()),
              try previous["root_epoch"]!.number() == 1 else { throw AurotroneIDNodeEnrollmentError.malformed }
        _ = try self.key(previous["k_srv"]!, prefix: "iroh:")
        _ = try self.key(previous["k_gw"]!, prefix: "ed25519:")
        _ = try previous["binding_seq"]!.number(minimum: 1)
        _ = try previous["issued_at"]!.number()
        let statement = try resetStatementBody(reset["statement"]!, type: "RootReset").fields([
            "auro_id", "new_root_pub", "binding_seq", "issued_at",
        ])
        _ = try self.identifier(statement["auro_id"]!)
        _ = try self.key(statement["new_root_pub"]!, prefix: "ed25519:")
        _ = try statement["binding_seq"]!.number(minimum: 1)
        _ = try statement["issued_at"]!.number()
    }

    private static func resetStatementBody(
        _ value: AurotroneIDCanonicalJSON,
        type: String) throws -> AurotroneIDCanonicalJSON
    {
        let fields = try value.fields(["v", "type", "body", "signer", "alg", "sig"])
        try self.version(fields["v"]!)
        guard try fields["type"]!.text() == type, try fields["alg"]!.text() == "ed25519",
              try AurotroneIDNodeEnrollmentLink.matches(fields["sig"]!.text(), "^[A-Za-z0-9_-]{86}$")
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        _ = try self.key(fields["signer"]!, prefix: "ed25519:")
        return fields["body"]!
    }

    private static func version(_ value: AurotroneIDCanonicalJSON) throws {
        guard try value.number(minimum: 1) == 1 else { throw AurotroneIDNodeEnrollmentError.unsupportedVersion }
    }

    private static func identifier(_ value: AurotroneIDCanonicalJSON) throws -> String {
        let text = try value.text()
        guard AurotroneIDNodeEnrollmentLink.matches(text, "^[0-9a-f]{32}$") else {
            throw AurotroneIDNodeEnrollmentError.malformed
        }
        return text
    }

    private static func key(_ value: AurotroneIDCanonicalJSON, prefix: String) throws -> String {
        let text = try value.text()
        _ = try AurotroneIDNodeIdentity.unhex(text, prefix: prefix)
        return text
    }

    private static func strings(_ value: AurotroneIDCanonicalJSON, prefix: String? = nil) throws -> [String] {
        let items = try value.list().map { try $0.text() }
        guard Set(items.map { Data($0.utf8) }).count == items.count
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        if let prefix { for item in items {
            _ = try AurotroneIDNodeIdentity.unhex(item, prefix: prefix)
        } }
        return items
    }
}

public struct AurotroneIDEnrollmentTrustRequest: Sendable {
    public let hostname: String
    let auroID: String
    let rootFingerprint: String
    let discoveryOrigin: URL
    let response: Data
    let now: Int64

    public init(
        hostname: String,
        auroID: String,
        rootFingerprint: String,
        discoveryOrigin: URL,
        response: Data,
        now: Int64)
    {
        self.hostname = hostname
        self.auroID = auroID
        self.rootFingerprint = rootFingerprint
        self.discoveryOrigin = discoveryOrigin
        self.response = response
        self.now = now
    }

    public func replacement(for current: AurotroneIDNodeTrustState?) throws -> AurotroneIDNodeTrustState? {
        guard let current else { return nil }
        guard current.auroID == self.auroID else { throw AurotroneIDNodeEnrollmentError.wrongAuro }
        guard current.rootFingerprint != self.rootFingerprint else { return nil }
        let fields = try AurotroneIDCanonicalJSON.parse(self.response).fields(["descriptor", "snapshot"])
        let descriptor = try fields["descriptor"]!.fields([
            "v", "auro_id", "transport", "relay_url", "root_pub", "binding", "published_at",
        ], optional: ["reset"])
        do {
            try AurotroneIDNodeTrust.verifyOwnerReset(descriptor: descriptor, hostname: self.hostname, previous: current)
        } catch { throw AurotroneIDNodeEnrollmentError.rootMismatch }
        return try AurotroneIDNodeTrust.assess(
            response: self.response,
            hostname: self.hostname,
            pin: (self.auroID, self.rootFingerprint),
            discoveryOrigin: self.discoveryOrigin,
            listed: ("", nil),
            previous: nil,
            now: self.now).verdict.get().state
    }
}

extension AurotroneIDNodeTrust {
    private static func rejectChangedRoot(
        descriptor: [String: AurotroneIDCanonicalJSON],
        hostname: String,
        previous: AurotroneIDNodeTrustState?) throws -> Never
    {
        guard let previous else { throw AurotroneIDNodeEnrollmentError.rootMismatch }
        do {
            try self.verifyOwnerReset(descriptor: descriptor, hostname: hostname, previous: previous)
        } catch { throw AurotroneIDNodeEnrollmentError.rootMismatch }
        throw AurotroneIDNodeEnrollmentError.ownerReset
    }

    static func verifyOwnerReset(
        descriptor: [String: AurotroneIDCanonicalJSON],
        hostname: String,
        previous: AurotroneIDNodeTrustState) throws
    {
        guard let evidence = descriptor["reset"], let pinnedGateway = previous.bindingGatewayKey else {
            throw AurotroneIDNodeEnrollmentError.rootMismatch
        }
        let reset = try evidence.fields(["previous_root_pub", "previous_binding", "statement"])
        let oldRoot = try key(reset["previous_root_pub"]!, prefix: "ed25519:")
        let newRoot = try key(descriptor["root_pub"]!, prefix: "ed25519:")
        guard try AurotroneIDStatement.fingerprint(oldRoot) == previous.rootFingerprint,
              oldRoot != newRoot,
              try self.identifier(descriptor["auro_id"]!) == previous.auroID
        else {
            throw AurotroneIDNodeEnrollmentError.rootMismatch
        }
        let before = try resetBinding(
            reset["previous_binding"]!,
            root: oldRoot,
            hostname: hostname,
            auroID: previous.auroID)
        guard before.gateway == pinnedGateway, before.sequence >= previous.bindingSequence else {
            throw AurotroneIDNodeEnrollmentError.rootMismatch
        }
        let statement = try envelope(reset["statement"]!, type: "RootReset", signer: pinnedGateway)
            .fields(["auro_id", "new_root_pub", "binding_seq", "issued_at"])
        let sequence = try statement["binding_seq"]!.number(minimum: 1)
        _ = try statement["issued_at"]!.number()
        guard try self.identifier(statement["auro_id"]!) == previous.auroID,
              try self.key(statement["new_root_pub"]!, prefix: "ed25519:") == newRoot,
              sequence > before.sequence else { throw AurotroneIDNodeEnrollmentError.rootMismatch }
        let after = try resetBinding(
            descriptor["binding"]!,
            root: newRoot,
            hostname: hostname,
            auroID: previous.auroID)
        guard after.sequence == sequence, after.server == before.server,
              after.gateway != before.gateway else { throw AurotroneIDNodeEnrollmentError.rootMismatch }
    }

    private static func resetBinding(
        _ value: AurotroneIDCanonicalJSON, root: String, hostname: String, auroID: String) throws
        -> (server: String, gateway: String, sequence: Int64)
    {
        let body = try envelope(value, type: "ServerBinding", signer: root).fields([
            "auro_id", "hostname", "k_srv", "k_gw", "binding_seq", "root_epoch", "issued_at",
        ])
        guard try self.identifier(body["auro_id"]!) == auroID,
              try body["hostname"]!.text() == hostname,
              AurotroneIDNodeEnrollmentLink.validHostname(hostname),
              try body["root_epoch"]!.number() == 1 else { throw AurotroneIDNodeEnrollmentError.rootMismatch }
        _ = try body["issued_at"]!.number()
        return try (
            self.key(body["k_srv"]!, prefix: "iroh:"),
            self.key(body["k_gw"]!, prefix: "ed25519:"),
            body["binding_seq"]!.number(minimum: 1))
    }
}
