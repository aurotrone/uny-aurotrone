import CryptoKit
import Foundation

public struct AurotroneIDInviteLink: Sendable {
    public let hostname: String
    public let inviteID: String
    public let rootFingerprint: String
    private var secret: Data

    public init(_ text: String) throws {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text.utf16.count <= 2048, let url = URLComponents(string: text), url.scheme == "https",
              let host = url.host?.lowercased(), url.user == nil, url.password == nil, url.path == "/join",
              url.query == nil, let fragment = url.percentEncodedFragment
        else { throw AurotroneIDNodeEnrollmentError.invalidLink }
        let hostname = url.port.map { "\(host):\($0)" } ?? host
        var fields: [String: String] = [:]
        for pair in fragment.split(separator: "&") {
            let parts = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
            guard parts.count == 2,
                  let key = String(parts[0]).replacingOccurrences(of: "+", with: " ").removingPercentEncoding,
                  let value = String(parts[1]).replacingOccurrences(of: "+", with: " ").removingPercentEncoding
            else { throw AurotroneIDNodeEnrollmentError.invalidLink }
            guard !["v", "generation", "bindingDigest", "auroId", "inviteId", "secret"].contains(key) else {
                throw AurotroneIDNodeEnrollmentError.invalidLink
            }
            guard key == "i" || key == "r" else { continue }
            guard fields[key] == nil else { throw AurotroneIDNodeEnrollmentError.invalidLink }
            fields[key] = value
        }
        let invite = (fields["i"] ?? "").split(separator: ".", omittingEmptySubsequences: false)
        guard AurotroneIDNodeEnrollmentLink.validHostname(hostname), invite.count == 2,
              AurotroneIDNodeEnrollmentLink.matches(String(invite[0]), "^[0-9a-f]{32}$"),
              AurotroneIDNodeEnrollmentLink.matches(fields["r"] ?? "", "^[0-9a-f]{64}$")
        else { throw AurotroneIDNodeEnrollmentError.invalidLink }
        do {
            self.secret = try AurotroneIDNodeIdentity.decodeBase64URL(String(invite[1]), count: 32)
        } catch {
            throw AurotroneIDNodeEnrollmentError.invalidLink
        }
        self.hostname = hostname
        self.inviteID = String(invite[0])
        self.rootFingerprint = "fp:" + fields["r"]!
    }

    mutating func consumeProofKey() -> SymmetricKey {
        defer {
            self.secret.resetBytes(in: 0..<self.secret.count)
            self.secret.removeAll(keepingCapacity: false)
        }
        return HKDF<SHA256>.deriveKey(
            inputKeyMaterial: SymmetricKey(data: self.secret),
            salt: Data("aurotrone/invite/v1".utf8),
            info: Data("proof-key".utf8),
            outputByteCount: 32)
    }
}

public struct AurotroneIDMemberJoined: Sendable, Equatable {
    public let hostname: String
    public let auroID: String
    public let rootFingerprint: String
    public let role: String
}

public struct AurotroneIDMemberJoinClient: Sendable {
    private let discovery: AurotroneIDDiscoveryAccount
    private let trustStore: any AurotroneIDNodeTrustStore
    private let now: @Sendable () -> Int64

    public init(
        discoveryOrigin: URL,
        trustStore: any AurotroneIDNodeTrustStore,
        http: any AurotroneIDNodeEnrollmentHTTP = AurotroneIDNodeEnrollmentURLSession(),
        now: @escaping @Sendable () -> Int64 = { Int64(Date().timeIntervalSince1970) })
    {
        self.discovery = .init(origin: discoveryOrigin, http: http, now: now)
        self.trustStore = trustStore
        self.now = now
    }

    public func auroID(hostname: String, session: AurotroneIDDiscoverySession) async throws -> String {
        if let auro = try await self.discovery.listAuros(session).first(where: { $0.hostname == hostname }) {
            return auro.id
        }
        do {
            return try await self.discovery.joinTicketAuroID(session, hostname: hostname)
        } catch AurotroneIDNodeEnrollmentError.discoveryRejected(404) {
            throw AurotroneIDNodeEnrollmentError.wrongHost
        }
    }

    public func bind(
        session: AurotroneIDDiscoverySession,
        device: AurotroneIDNodeIdentity,
        peer: AurotroneIDNodeIdentity,
        label: String) async throws
    {
        try await self.discovery.bindDevice(session, device: device, peer: peer, label: label)
    }

    public func redeem(
        _ link: inout AurotroneIDInviteLink,
        auroID: String,
        session: AurotroneIDDiscoverySession,
        device: AurotroneIDNodeIdentity,
        peer: AurotroneIDNodeIdentity,
        label: String) async throws
    {
        let redemption = try Self.redemption(
            link: &link,
            auroID: auroID,
            accountID: session.accountID,
            device: device,
            peer: peer,
            label: label,
            now: self.now())
        try await self.discovery.send(
            session, device: device, auroID: auroID, to: "gateway", payload: .object([
                "kind": .string("invite_redemption"),
                "redemption": redemption,
            ]))
    }

    public func admitted(
        hostname: String,
        auroID: String,
        rootFingerprint: String,
        session: AurotroneIDDiscoverySession,
        peer: AurotroneIDNodeIdentity) async throws -> AurotroneIDMemberJoined?
    {
        guard try await self.discovery.listAuros(session).contains(where: { $0.id == auroID }) else { return nil }
        let response = try await self.discovery.descriptorAndSnapshot(session, auroID: auroID)
        try await self.trustStore.prepareEnrollment(.init(
            hostname: hostname,
            auroID: auroID,
            rootFingerprint: rootFingerprint,
            discoveryOrigin: self.discovery.origin,
            response: response,
            now: self.now()))
        let assessment = try await AurotroneIDNodeTrust.assessDevice(
            response: response,
            hostname: hostname,
            pin: (auroID, rootFingerprint),
            discoveryOrigin: self.discovery.origin,
            listed: (peer.peerKey, .member),
            previous: self.trustStore.load(hostname: hostname),
            now: self.now())
        if let observation = assessment.observation {
            try await self.trustStore.observe(hostname: hostname, state: observation)
        }
        switch assessment.verdict {
        case .failure(.notAdmitted), .failure(.staleSnapshot): return nil
        case let .failure(error): throw error
        case let .success(target):
            let role = try Self.role(of: peer.peerKey, in: response)
            try await self.trustStore.commit(target)
            return .init(hostname: hostname, auroID: auroID, rootFingerprint: rootFingerprint, role: role)
        }
    }

    static func redemption(
        link: inout AurotroneIDInviteLink,
        auroID: String,
        accountID: String,
        device: AurotroneIDNodeIdentity,
        peer: AurotroneIDNodeIdentity,
        label: String,
        now: Int64) throws -> AurotroneIDCanonicalJSON
    {
        let parts: [String: AurotroneIDCanonicalJSON] = [
            "auro_id": .string(auroID),
            "invite_id": .string(link.inviteID),
            "account_id": .string(accountID),
            "device_pub": .string(device.signingKey),
            "peer_key": .string(peer.peerKey),
        ]
        let proof = HMAC<SHA256>.authenticationCode(
            for: Data("aurotrone/invite-proof/v1\0".utf8) + AurotroneIDCanonicalJSON.object(parts).encoded,
            using: link.consumeProofKey())
        var body = parts
        body["label"] = .string(label)
        body["proof"] = .string(AurotroneIDNodeIdentity.hex(proof))
        body["requested_at"] = .integer(now)
        return try AurotroneIDStatement.sign("InviteRedemption", body: .object(body), signer: device)
    }

    static func role(of peerKey: String, in response: Data) throws -> String {
        let snapshot = try AurotroneIDCanonicalJSON.parse(response).fields(["descriptor", "snapshot"])["snapshot"]!
        guard case let .object(envelope) = snapshot, case let .object(body)? = envelope["body"],
              let members = try body["members"]?.list()
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        for member in members {
            let fields = try member.fields(["account_id", "role", "peer_keys"])
            if try fields["peer_keys"]!.list().contains(.string(peerKey)) { return try fields["role"]!.text() }
        }
        throw AurotroneIDNodeEnrollmentError.notAdmitted
    }
}
