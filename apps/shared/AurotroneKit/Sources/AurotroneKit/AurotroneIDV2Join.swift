import CryptoKit
import Foundation

public struct AurotroneIDV2Invitation: Sendable {
    public enum Kind: String, Sendable { case member, node }

    public let kind: Kind
    public let hostname: String
    public let auroID: String
    public let inviteID: String
    public let generation: String
    public let bindingDigest: String
    fileprivate let secret: SymmetricKey

    public init(_ text: String, kind: Kind) throws {
        let scheme = kind == .node ? "aurotrone-node" : "https"
        guard text.utf8.count <= 4096, let url = URLComponents(string: text), let host = url.host,
              AurotroneIDNodeEnrollmentLink.validHostname(host), !host.contains(":"),
              text.hasPrefix("\(scheme)://\(host)/join#"), let fragment = url.percentEncodedFragment,
              let items = URLComponents(string: "?" + fragment)?.queryItems, items.count == 6
        else { throw AurotroneIDNodeEnrollmentError.invalidLink }
        var fields: [String: String] = [:]
        for item in items {
            guard let value = item.value,
                  fields[item.name] == nil else { throw AurotroneIDNodeEnrollmentError.invalidLink }
            fields[item.name] = value
        }
        guard fields["v"] == "2", let auroID = fields["auroId"], let generation = fields["generation"],
              AurotroneIDNodeEnrollmentLink.matches(auroID, "^[a-zA-Z0-9_-]{1,256}$"),
              AurotroneIDClientRecoveryContext.validField(generation),
              let inviteID = fields["inviteId"], UUID(uuidString: inviteID) != nil,
              let digest = fields["bindingDigest"], let secret = fields["secret"]
        else { throw AurotroneIDNodeEnrollmentError.invalidLink }
        _ = try AurotroneIDNodeIdentity.decodeBase64URL(digest, count: 32)
        self.secret = try SymmetricKey(data: AurotroneIDNodeIdentity.decodeBase64URL(secret, count: 32))
        self.kind = kind
        self.hostname = host
        self.auroID = auroID
        self.generation = generation
        self.bindingDigest = digest
        self.inviteID = inviteID
    }
}

@available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
public struct AurotroneIDV2Join: Sendable {
    typealias JSON = AurotroneIDCanonicalJSON
    typealias Identity = AurotroneIDNodeIdentity
    typealias Failure = AurotroneIDNodeEnrollmentError
    private static let service = "ai.aurotrone.aurotrone-id-v2.pending-join"
    private let keys: AurotroneIDV2Keys
    let proof: JSON
    private let target: [String: JSON]
    private let generation: String
    private let bindingDigest: String
    public let inviteID: String
    private var requestID: String?
    public let hostname: String
    public let auroID: String
    public let code: String
    public let accountID: String?
    public var peerKey: String {
        self.keys.peer.peerKey
    }

    public var submitted: Bool {
        self.requestID != nil
    }

    public func nodeDescription() throws -> AurotroneIDNodeEnrollmentDescription {
        guard self.target["role"] == .string("node"), self.accountID == nil,
              let fields = try self.target["description"]?.fields(["display_name", "platform", "commands", "caps"])
        else { throw Failure.invalidIdentity }
        return try .init(
            displayName: fields["display_name"]!.text(),
            platform: fields["platform"]!.text(),
            commands: fields["commands"]!.list().map { try $0.text() },
            caps: fields["caps"]!.list().map { try $0.text() })
    }

    public init(invitation: AurotroneIDV2Invitation, accountID: String, label: String) throws {
        guard invitation.kind == .member, AurotroneIDClientRecoveryContext.validField(accountID),
              AurotroneIDClientRecoveryContext.validField(label) else { throw Failure.invalidLink }
        try self.init(invitation: invitation, target: [
            "role": .string("member"), "accountId": .string(accountID), "label": .string(label),
        ])
    }

    public init(invitation: AurotroneIDV2Invitation, node: AurotroneIDNodeEnrollmentDescription) throws {
        guard invitation.kind == .node else { throw Failure.invalidLink }
        try self.init(invitation: invitation, target: ["role": .string("node"), "description": node.json])
    }

    private init(invitation: AurotroneIDV2Invitation, target: [String: JSON]) throws {
        try self.init(invitation: invitation, target: target, keys: AurotroneIDV2Keys())
    }

    init(invitation: AurotroneIDV2Invitation, target: [String: JSON], keys: AurotroneIDV2Keys) throws {
        guard target["role"] == .string(invitation.kind.rawValue) else { throw Failure.invalidLink }
        let request = JSON.object([
            "auroId": .string(invitation.auroID), "generation": .string(invitation.generation),
            "bindingDigest": .string(invitation.bindingDigest), "inviteId": .string(invitation.inviteID),
            "keys": keys.device.keys, "peerKey": .string(keys.peer.peerKey), "target": .object(target),
        ])
        let payload = Data("aurotrone/join/v2\0".utf8) + request.encoded
        let mac = HMAC<SHA256>.authenticationCode(for: payload, using: invitation.secret)
        let device = try keys.device.joinProof(
            role: invitation.kind == .node ? .node : .member,
            auroID: invitation.auroID,
            generation: invitation.generation,
            payload: payload)
        try self.init(
            hostname: invitation.hostname,
            keys: keys,
            proof: .object([
                "request": request, "proof": .string(Identity.base64URL(Data(mac))), "device": device,
            ]),
            requestID: nil)
    }

    private init(hostname: String, keys: AurotroneIDV2Keys, proof: JSON, requestID: String?) throws {
        let fields = try proof.fields(["request", "proof", "device"])
        let request = try fields["request"]!.fields([
            "auroId", "generation", "bindingDigest", "inviteId", "keys", "peerKey", "target",
        ])
        guard request["keys"] == keys.device.keys, request["peerKey"] == .string(keys.peer.peerKey),
              case let .object(target) = request["target"] else { throw Failure.invalidIdentity }
        let payload = Data("aurotrone/join/v2\0".utf8) + fields["request"]!.encoded
        self.code = try AurotroneIDV2Enrollment.comparisonCode(Data(SHA256.hash(data: payload)))
        self.hostname = hostname
        self.keys = keys
        self.proof = proof
        self.requestID = requestID
        self.target = target
        self.accountID = try target["accountId"]?.text()
        self.auroID = try request["auroId"]!.text()
        self.generation = try request["generation"]!.text()
        self.bindingDigest = try request["bindingDigest"]!.text()
        self.inviteID = try request["inviteId"]!.text()
    }

    func pendingRecord(origin: URL) -> JSON {
        let secret = self.keys.secret.withUnsafeBytes { Identity.base64URL(Data($0)) }
        return .object([
            "hostname": .string(self.hostname), "origin": .string(origin.absoluteString),
            "seed": .string(secret), "join": self.proof, "requestId": self.requestID.map(JSON.string) ?? .null,
        ])
    }

    public func savePending(id: UUID, origin: URL) throws {
        try Task.checkCancellation()
        try GenericPasswordKeychainStore.saveStringResult(
            self.pendingRecord(origin: origin).canonical, service: Self.service, account: id.uuidString).get()
    }

    public static func forgetPending(id: UUID) {
        GenericPasswordKeychainStore.delete(service: self.service, account: id.uuidString)
    }

    public static func resume(id: UUID, origin: URL) throws -> Self {
        guard let text = GenericPasswordKeychainStore.loadString(service: self.service, account: id.uuidString) else {
            throw Failure.invalidIdentity
        }
        return try self.resume(record: JSON.parse(Data(text.utf8)), origin: origin)
    }

    static func resume(record: JSON, origin: URL) throws -> Self {
        let fields = try record.fields(["hostname", "origin", "seed", "join", "requestId"])
        guard fields["origin"] == .string(origin.absoluteString) else { throw Failure.wrongHost }
        var bytes = try Identity.decodeBase64URL(fields["seed"]!.text(), count: 96)
        defer { bytes.resetBytes(in: 0..<bytes.count) }
        return try Self(
            hostname: fields["hostname"]!.text(),
            keys: AurotroneIDV2Keys(secret: SymmetricKey(data: bytes)),
            proof: fields["join"]!,
            requestID: fields["requestId"] == .null ? nil : fields["requestId"]!.text())
    }

    private var path: String {
        get throws { try "/v2/auros/\(AurotroneIDV2Relay.segment(self.auroID))/join-requests" }
    }

    public func submit(discovery: AurotroneIDDiscoveryAccount, idToken: String?) async throws -> Self {
        guard !self.submitted, (self.accountID == nil) == (idToken == nil),
              idToken?.isEmpty != true, idToken?.hasPrefix("ds_") != true else { throw Failure.notAdmitted }
        let data = try await discovery.call(
            "POST", self.path, body: self.proof.encoded, bearer: idToken, expectedStatus: 201)
        let response = try JSON.parse(data).fields(["requestId"])
        var submitted = self
        submitted.requestID = try AurotroneIDV2Relay.segment(response["requestId"]!.text())
        return submitted
    }

    func approval(discovery: AurotroneIDDiscoveryAccount, session: AurotroneIDDiscoverySession?, relayURL: URL)
        async throws -> (evidence: Data, auro: AurotroneIDV2Auro)?
    {
        guard let requestID, self.accountID.map({ Data($0.utf8) }) == session.map({ Data($0.accountID.utf8) }) else {
            throw Failure.notAdmitted
        }
        let path = try self.path + "/" + AurotroneIDV2Relay.segment(requestID)
        let data = try await discovery.call("GET", path, bearer: session?.token, expectedStatus: 200)
        let response = try JSON.parse(data).fields([], optional: ["result", "auro"])
        guard let result = response["result"] else { return nil }
        let fields = try result.fields(["ok"], optional: ["grantId", "scopeDigest"])
        guard fields["ok"] == .bool(true) else { throw AurotroneIDOwnerEnrollmentError.denied }
        guard let id = fields["grantId"], let scope = fields["scopeDigest"], let row = response["auro"],
              case var .object(listing) = row else { throw Failure.malformed }
        if let session, listing["memberRole"] == nil {
            let auros = try await discovery.accessibleAuros(session)
            guard let member = auros.first(where: { $0.route.bindingDigest == self.bindingDigest }),
                  let role = member.memberRole else { throw Failure.notAdmitted }
            listing["memberRole"] = .string(role)
        }
        let auro = try AurotroneIDV2Auro(.object(listing), accountID: self.accountID)
        let context = auro.context
        guard auro.route.bindingDigest == self.bindingDigest, auro.hostname == self.hostname,
              auro.auroID.utf8.elementsEqual(self.auroID.utf8),
              context.generation.utf8.elementsEqual(self.generation.utf8),
              self.target["role"] == .string(context.role.rawValue) else { throw Failure.rootMismatch }
        let digest: String
        if let description = self.target["description"] {
            digest = Identity
                .base64URL(Data(SHA256.hash(data: Data("aurotrone/node-scope/v2\0".utf8) + description.encoded)))
        } else if let memberScope = auro.memberScope {
            digest = memberScope
        } else {
            throw Failure.notAdmitted
        }
        guard scope == .string(digest) else { throw Failure.notAdmitted }
        var grant = context.subject
        grant["role"] = .string(context.role.rawValue)
        grant["rootPin"] = .string(context.rootPin)
        grant["bindingDigest"] = .string(self.bindingDigest)
        grant["grantId"] = id
        grant["scopeDigest"] = scope
        grant["recoveryKey"] = .string("")
        let evidence = JSON.object([
            "v": .integer(2), "approval": auro.evidence(grant: grant, relayURL: relayURL),
            "grantId": id, "scopeDigest": scope, "keys": self.keys.device.keys,
            "peerKey": .string(self.peerKey), "route": .string(auro.route.text), "operationId": .string(self.inviteID),
        ]).encoded
        return (evidence, auro)
    }

    public func finish(
        id: UUID,
        discovery: AurotroneIDDiscoveryAccount,
        session: AurotroneIDDiscoverySession?,
        relayURL: URL,
        databaseURL: URL) async throws -> AurotroneIDV2Auro?
    {
        guard let approved = try await self.approval(discovery: discovery, session: session, relayURL: relayURL) else {
            return nil
        }
        let credential = try AurotroneIDV2Credential.restore(
            evidence: approved.evidence, secret: self.keys.secret, hostname: self.hostname, auroID: self.auroID)
        #if os(macOS) || os(iOS)
        if let session { try await credential.confirmAdmission(accountID: session.accountID) }
        #endif
        try Task.checkCancellation()
        let store = AurotroneIDNodeNativeTrustStore(databaseURL: databaseURL, enrollmentID: id, assertCurrent: {})
        try await store.saveV2Evidence(.init(
            enrollmentID: id,
            discoveryOrigin: discovery.origin,
            relayURL: credential.relayURL,
            serverKey: credential.serverKey,
            peerKey: self.peerKey,
            evidence: approved.evidence), hostname: self.hostname)
        await store.close()
        try Task.checkCancellation()
        try AurotroneIDV2Credential.retain(secret: self.keys.secret, evidence: approved.evidence, enrollmentID: id)
        if credential.isNode, let requestID {
            do {
                try AurotroneIDV2NodeRoute.retain(requestID, enrollmentID: id)
            } catch {
                AurotroneIDV2Credential.forget(enrollmentID: id)
                throw error
            }
        }
        return approved.auro
    }
}
