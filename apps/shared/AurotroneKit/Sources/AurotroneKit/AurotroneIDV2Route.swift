import CryptoKit
import Foundation

@available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
struct AurotroneIDV2Route: Sendable {
    private typealias JSON = AurotroneIDCanonicalJSON
    private typealias Identity = AurotroneIDNodeIdentity

    let serverKey: String
    let routeDigest: String
    let revision: Int64
    let gatewayKey: String
    let bindingDigest: String
    let text: String

    init(
        binding: AurotroneIDCanonicalJSON,
        bindingDigest: String,
        context: AurotroneIDClientRecoveryContext,
        hostname: String,
        text: String,
        previous: AurotroneIDV2Route?) throws
    {
        if let previous {
            guard previous.bindingDigest == bindingDigest else { throw AurotroneIDNodeEnrollmentError.rootMismatch }
            if previous.text.utf8.elementsEqual(text.utf8) {
                _ = try Self.verifyBinding(binding, bindingDigest: bindingDigest, context: context, hostname: hostname)
                self = previous
                return
            }
        }
        try self.init(
            binding: binding,
            bindingDigest: bindingDigest,
            context: context,
            hostname: hostname,
            text: text,
            predecessor: previous?.checkpoint ?? .null)
    }

    var checkpoint: AurotroneIDCanonicalJSON {
        .object([
            "bindingDigest": .string(self.bindingDigest), "routeDigest": .string(self.routeDigest),
            "revision": .integer(self.revision),
        ])
    }

    init(
        binding: AurotroneIDCanonicalJSON,
        bindingDigest: String,
        context: AurotroneIDClientRecoveryContext,
        hostname: String,
        text: String,
        predecessor: AurotroneIDCanonicalJSON) throws
    {
        let gateway = try Self.verifyBinding(
            binding,
            bindingDigest: bindingDigest,
            context: context,
            hostname: hostname)
        let revision: Int64
        let prior: JSON
        if predecessor == .null {
            revision = 0
            prior = .null
        } else {
            let fields = try predecessor.fields(["bindingDigest", "routeDigest", "revision"])
            guard fields["bindingDigest"] == .string(bindingDigest)
            else { throw AurotroneIDNodeEnrollmentError.rollback }
            revision = try fields["revision"]!.number() + 1
            guard revision <= 9_007_199_254_740_991 else { throw AurotroneIDNodeEnrollmentError.malformed }
            prior = fields["routeDigest"]!
            _ = try Identity.decodeBase64URL(prior.text(), count: 32)
        }
        guard text.utf8.count <= 8192 else { throw AurotroneIDNodeEnrollmentError.responseTooLarge }
        let data = Data(text.utf8)
        guard case let .object(route) = try JSON.parse(data),
              case let .string(serverKey) = route["serverKey"],
              case let .string(signature) = route["signature"]
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        _ = try Identity.unhex(serverKey, prefix: "iroh:")
        guard route["revision"] == .integer(revision), route["predecessorDigest"] == prior else {
            throw AurotroneIDNodeEnrollmentError.rollback
        }
        var body: [String: JSON] = [
            "v": .integer(2), "kind": .string("discovery-route"),
            "profile": .string(AurotroneIDOwnershipChallenge.profile),
            "bindingDigest": .string(bindingDigest), "serverKey": .string(serverKey),
            "revision": .integer(revision), "predecessorDigest": prior,
        ]
        let message = Data("aurotrone/discovery-route/v2\0".utf8) + JSON.object(body).encoded
        body["signature"] = .string(signature)
        guard JSON.object(body).encoded == data else { throw AurotroneIDNodeEnrollmentError.malformed }
        let proof = try Identity.decodeBase64URL(signature, count: 4627)
        guard gateway.isValidSignature(proof, for: message) else { throw AurotroneIDNodeEnrollmentError.badSignature }

        self.serverKey = serverKey
        self.routeDigest = Self.digest(message)
        self.revision = revision
        self.gatewayKey = Identity.base64URL(gateway.rawRepresentation)
        self.bindingDigest = bindingDigest
        self.text = text
    }

    static func predecessor(text: String, bindingDigest: String) throws -> AurotroneIDCanonicalJSON {
        guard text.utf8.count <= 8192, case let .object(route) = try JSON.parse(Data(text.utf8)),
              let revision = try route["revision"]?.number(), let prior = route["predecessorDigest"]
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        guard revision > 0 else { return .null }
        return .object([
            "bindingDigest": .string(bindingDigest), "routeDigest": prior, "revision": .integer(revision - 1),
        ])
    }

    static func verifyBinding(
        _ binding: AurotroneIDCanonicalJSON,
        bindingDigest: String,
        context: AurotroneIDClientRecoveryContext,
        hostname: String) throws -> MLDSA87.PublicKey
    {
        guard AurotroneIDNodeEnrollmentLink.validHostname(hostname), !hostname.contains(":") else {
            throw AurotroneIDNodeEnrollmentError.wrongHost
        }
        guard case let .object(fields) = binding,
              case let .string(ownerID) = fields["accountId"],
              case let .string(ownerKey) = fields["ownerKey"],
              case let .string(gatewayKey) = fields["gatewayKey"],
              case let .string(grantDigest) = fields["grantDigest"],
              ownerKey != gatewayKey,
              [ownerID, context.auroID, context.generation].allSatisfy(AurotroneIDClientRecoveryContext.validField),
              context.role == .node ? context.accountID.isEmpty :
              AurotroneIDClientRecoveryContext.validField(context.accountID),
              ownerID.utf8.elementsEqual(context.accountID.utf8) == (context.role == .owner)
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        _ = try Identity.decodeBase64URL(grantDigest, count: 32)
        let profile = JSON.string(AurotroneIDOwnershipChallenge.profile)
        let expected = JSON.object([
            "v": .integer(2), "kind": .string("auro-binding"), "profile": profile,
            "role": .string("owner"), "auroId": .string(context.auroID), "generation": .string(context.generation),
            "accountId": .string(ownerID), "rootPin": .string(context.rootPin), "hostname": .string(hostname),
            "ownerKey": .string(ownerKey), "gatewayKey": .string(gatewayKey), "grantDigest": .string(grantDigest),
            "revision": .integer(0), "keyRevision": .integer(0), "predecessorDigest": .null,
        ]).encoded
        let digest = Self.digest(Data("aurotrone/auro-binding/v2\0".utf8) + expected)
        guard binding.encoded == expected, digest.utf8.elementsEqual(bindingDigest.utf8)
        else { throw AurotroneIDNodeEnrollmentError.rootMismatch }

        let owner = try MLDSA87.PublicKey(rawRepresentation: Identity.decodeBase64URL(ownerKey, count: 2592))
        let gateway = try MLDSA87.PublicKey(rawRepresentation: Identity.decodeBase64URL(gatewayKey, count: 2592))
        let gatewayID = Self.digest(Data("aurotrone/key-id/v2\0".utf8) + JSON.object([
            "profile": profile, "purpose": .string("gateway"), "publicKey": .string(gatewayKey),
        ]).encoded)
        let pin = Self.digest(Data("aurotrone/initial-trust/v2\0".utf8) + JSON.object([
            "accountId": .string(ownerID), "auroId": .string(context.auroID), "generation": .string(context.generation),
            "ownerKeyId": .string(AurotroneIDOwnershipChallenge.keyID(owner, purpose: .ownership)),
            "gatewayKeyId": .string(gatewayID),
        ]).encoded)
        guard pin.utf8.elementsEqual(context.rootPin.utf8) else { throw AurotroneIDNodeEnrollmentError.rootMismatch }
        return gateway
    }

    private static func digest(_ data: Data) -> String {
        Identity.base64URL(Data(SHA256.hash(data: data)))
    }
}
