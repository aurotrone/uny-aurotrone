import CryptoKit
import Foundation

@available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
struct AurotroneIDV2Device: Sendable {
    private static let profile = "Ed25519+ML-DSA-87"
    private let ed25519: Curve25519.Signing.PrivateKey
    private let mlDsa87: MLDSA87.PrivateKey
    let keys: AurotroneIDCanonicalJSON

    init(edSeed: Data, mlSeed: Data) throws {
        guard edSeed.count == 32, mlSeed.count == 32 else { throw AurotroneIDNodeEnrollmentError.malformed }
        self.ed25519 = try Curve25519.Signing.PrivateKey(rawRepresentation: edSeed)
        self.mlDsa87 = try MLDSA87.PrivateKey(seedRepresentation: mlSeed, publicKey: nil)
        self.keys = .object([
            "ed25519": .string(AurotroneIDNodeIdentity.base64URL(self.ed25519.publicKey.rawRepresentation)),
            "mlDsa87": .string(AurotroneIDNodeIdentity.base64URL(self.mlDsa87.publicKey.rawRepresentation)),
        ])
    }

    func sign(context: AurotroneIDClientRecoveryContext, purpose: String, payload: Data) throws -> Data {
        let message = try self.message(context: context, purpose: purpose, payload: payload)
        let signatures = try self.signatures(for: message)
        return signatures.ed25519 + signatures.mlDsa87
    }

    static func recoveryKey(kit: String, context: AurotroneIDClientRecoveryContext) throws -> String {
        let key = try self.recoverySigner(kit: kit, context: context)
        return AurotroneIDNodeIdentity.base64URL(key.publicKey.rawRepresentation)
    }

    struct Enrollment: Sendable {
        let digest: Data
        let message: Data
    }

    func proof(
        kit: String?,
        context: AurotroneIDClientRecoveryContext,
        enrollment: Enrollment) throws -> AurotroneIDCanonicalJSON
    {
        var proof: [String: AurotroneIDCanonicalJSON] = try [
            "device": self.signaturePair(for: enrollment.message),
        ]
        if let kit {
            let signer = try Self.recoverySigner(kit: kit, context: context)
            let message = Data("aurotrone/client-recovery/enroll/v2\0".utf8) + enrollment.message
            let recovery = try signer.signature(for: message)
            proof["recovery"] = .string(AurotroneIDNodeIdentity.base64URL(recovery))
        }
        return .object(proof)
    }

    private static func recoverySigner(
        kit: String,
        context: AurotroneIDClientRecoveryContext) throws -> MLDSA87.PrivateKey
    {
        try context.withRecoverySeed(from: kit) { try MLDSA87.PrivateKey(seedRepresentation: $0, publicKey: nil) }
    }

    private func signatures(for message: Data) throws -> (ed25519: Data, mlDsa87: Data) {
        try (self.ed25519.signature(for: message), self.mlDsa87.signature(for: message))
    }

    private func message(context: AurotroneIDClientRecoveryContext, purpose: String, payload: Data) throws -> Data {
        try self.message(
            role: context.role,
            auroID: context.auroID,
            generation: context.generation,
            purpose: purpose,
            payload: payload)
    }

    func joinProof(
        role: AurotroneIDClientRecoveryContext.Role,
        auroID: String,
        generation: String,
        payload: Data) throws -> AurotroneIDCanonicalJSON
    {
        guard role != .owner else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
        let message = try self.message(
            role: role, auroID: auroID, generation: generation, purpose: "enroll", payload: payload)
        return try self.signaturePair(for: message)
    }

    func membershipProof(context: AurotroneIDClientRecoveryContext, statement: AurotroneIDCanonicalJSON) throws
        -> AurotroneIDCanonicalJSON
    {
        guard context.role != .node else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
        let payload = Data("aurotrone/membership-mutation/v2\0".utf8) + statement.encoded
        return try self.signaturePair(for: self.message(context: context, purpose: "statement", payload: payload))
    }

    private func signaturePair(for message: Data) throws -> AurotroneIDCanonicalJSON {
        let proof = try self.signatures(for: message)
        return .object([
            "ed25519": .string(AurotroneIDNodeIdentity.base64URL(proof.ed25519)),
            "mlDsa87": .string(AurotroneIDNodeIdentity.base64URL(proof.mlDsa87)),
        ])
    }

    private func message(
        role: AurotroneIDClientRecoveryContext.Role,
        auroID: String,
        generation: String,
        purpose: String,
        payload: Data) throws -> Data
    {
        guard !auroID.isEmpty, !generation.isEmpty, !payload.isEmpty,
              ["enroll", "channel", "statement"].contains(purpose)
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        let statement = AurotroneIDCanonicalJSON.object([
            "v": .integer(2), "profile": .string(Self.profile), "keys": self.keys,
            "auroId": .string(auroID), "generation": .string(generation),
            "role": .string(role.rawValue), "purpose": .string(purpose),
            "payload": .string(AurotroneIDNodeIdentity.base64URL(payload)),
        ])
        let domain = role == .node ? "aurotrone/node-device/v2\0" : "aurotrone/browser-device/v2\0"
        return Data(domain.utf8) + statement.encoded
    }

    static func enrollmentFields(_ request: AurotroneIDCanonicalJSON) throws -> [String: AurotroneIDCanonicalJSON] {
        try request.fields([
            "auroId", "generation", "role", "rootPin", "accountId", "recoveryKey", "bindingDigest", "grantId",
            "scopeDigest", "predecessorRevision", "predecessorDigest", "operationId", "keys", "challenge",
            "expiresAtMs", "peerKey", "method",
        ])
    }

    func enrollment(
        context: AurotroneIDClientRecoveryContext,
        request: AurotroneIDCanonicalJSON,
        recoveryKey: String,
        peerKey: String,
        method: String,
        nowMs: Int64) throws -> Enrollment
    {
        let fields = try Self.enrollmentFields(request)
        let expires = try fields["expiresAtMs"]!.number(minimum: 1)
        _ = try fields["predecessorRevision"]!.number()
        _ = try AurotroneIDNodeIdentity.unhex(peerKey, prefix: "iroh:")
        if !recoveryKey.isEmpty || context.role != .member || method != "approval" {
            let recovery = try AurotroneIDNodeIdentity.decodeBase64URL(recoveryKey, count: 2592)
            guard recovery != self.mlDsa87.publicKey.rawRepresentation else {
                throw AurotroneIDNodeEnrollmentError.malformed
            }
        }
        guard context.role != .node, ["kit", "approval"].contains(method),
              nowMs >= 0, expires > nowMs, expires - nowMs <= 120_000,
              try AurotroneIDClientRecoveryContext.validField(fields["grantId"]!.text()),
              try AurotroneIDClientRecoveryContext.validField(fields["operationId"]!.text())
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        for name in ["rootPin", "bindingDigest", "scopeDigest", "predecessorDigest", "challenge"] {
            let text = try fields[name]!.text()
            guard text.utf8.count == 43 else { throw AurotroneIDNodeEnrollmentError.malformed }
            _ = try AurotroneIDNodeIdentity.decodeBase64URL(text, count: 32)
        }
        var expected = context.subject
        expected["role"] = .string(context.role.rawValue)
        expected["rootPin"] = .string(context.rootPin)
        expected["recoveryKey"] = .string(recoveryKey)
        expected["keys"] = self.keys
        expected["peerKey"] = .string(peerKey)
        expected["method"] = .string(method)
        let supplied = AurotroneIDCanonicalJSON.object(fields.filter { expected[$0.key] != nil })
        guard supplied.encoded == AurotroneIDCanonicalJSON.object(expected).encoded else {
            throw AurotroneIDNodeEnrollmentError.malformed
        }
        let digest = Self.enrollmentDigest(fields)
        let payload = AurotroneIDCanonicalJSON.object([
            "kind": .string("client-recovery-enrollment"), "profile": .string("ML-DSA-87"),
            "accountId": .string(context.accountID), "rootPin": .string(context.rootPin),
            "recoveryKey": .string(recoveryKey), "challenge": fields["challenge"]!,
            "requestDigest": .string(AurotroneIDNodeIdentity.base64URL(digest)),
        ]).encoded
        let message = try self.message(context: context, purpose: "enroll", payload: payload)
        return Enrollment(digest: digest, message: message)
    }

    static func enrollmentDigest(_ request: [String: AurotroneIDCanonicalJSON]) -> Data {
        var fields = request
        fields["v"] = .integer(2)
        fields["kind"] = .string("client-recovery-request")
        fields["profile"] = .string(Self.profile)
        let body = AurotroneIDCanonicalJSON.object(fields).encoded
        let statement = Data("aurotrone/client-recovery/request/v2\0".utf8) + body
        return Data(SHA256.hash(data: statement))
    }
}
