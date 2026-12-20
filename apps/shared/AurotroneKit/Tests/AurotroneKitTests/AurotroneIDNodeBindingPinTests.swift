import CryptoKit
import Foundation
import Testing
@testable import AurotroneKit

struct AurotroneIDNodeBindingPinTests {
    @Test(arguments: [false, true])
    func `refused snapshot retains verified binding`(future: Bool) async throws {
        let url = try #require(Bundle.module.url(
            forResource: "AurotroneIDNodeEnrollment",
            withExtension: "json",
            subdirectory: "Fixtures"))
        guard case let .object(fixture) = try AurotroneIDCanonicalJSON.parse(Data(contentsOf: url)) else {
            throw AurotroneIDNodeEnrollmentError.malformed
        }
        let now = try #require(fixture["now"]).number()
        let root = try Curve25519.Signing.PrivateKey(rawRepresentation: Data(repeating: 73, count: 32))
        let gateway = try Curve25519.Signing.PrivateKey(rawRepresentation:
            AurotroneIDNodeIdentity.unhex(#require(fixture["gateway_seed_hex"]).text()))
        let nextGateway = try Curve25519.Signing.PrivateKey(rawRepresentation: Data(repeating: 74, count: 32))
        let nextGatewayPublic = "ed25519:" + AurotroneIDNodeIdentity.hex(nextGateway.publicKey.rawRepresentation)
        let fingerprint = "fp:" + AurotroneIDNodeIdentity.hex(SHA256.hash(data: root.publicKey.rawRepresentation))
        let invite = try #require(fixture["node_invite"]).fields([
            "link",
            "verification_code",
            "secret_hex",
            "proof_key_hex",
            "proof",
        ])
        let originalLink = try AurotroneIDNodeEnrollmentLink(#require(invite["link"]).text())
        let linkText = try #require(invite["link"]).text().replacingOccurrences(
            of: String(originalLink.rootFingerprint.dropFirst(3)),
            with: String(fingerprint.dropFirst(3)))
        let link = try AurotroneIDNodeEnrollmentLink(linkText)
        try #require(link.rootFingerprint == fingerprint)
        let node = try #require(fixture["node_key"]).fields(["seed_hex", "ed25519", "iroh", "fp"])
        let peer = try #require(node["iroh"]).text()
        let origin = try #require(URL(string: "https://discovery.example"))
        let original = try #require(fixture["response"]).fields(["descriptor", "snapshot"])
        func signed(
            _ body: AurotroneIDCanonicalJSON,
            type: String,
            key: Curve25519.Signing.PrivateKey) throws -> AurotroneIDCanonicalJSON
        {
            let signature = try key.signature(for: Data("aurotrone/\(type)/v1\0".utf8) + body.encoded)
            return .object([
                "v": .integer(1),
                "type": .string(type),
                "body": body,
                "signer": .string("ed25519:" + AurotroneIDNodeIdentity.hex(key.publicKey.rawRepresentation)),
                "alg": .string("ed25519"),
                "sig": .string(AurotroneIDNodeIdentity.base64URL(signature)),
            ])
        }
        func response(bindingSequence: Int64, refused: Bool) throws -> Data {
            let descriptorValue = try #require(original["descriptor"])
            var descriptor = try descriptorValue.fields([
                "v",
                "auro_id",
                "transport",
                "relay_url",
                "root_pub",
                "binding",
                "published_at",
            ])
            let bindingValue = try #require(descriptor["binding"])
            let envelope = try bindingValue.fields([
                "v",
                "type",
                "body",
                "signer",
                "alg",
                "sig",
            ])
            guard case var .object(binding) = try #require(envelope["body"])
            else { throw AurotroneIDNodeEnrollmentError.malformed }
            binding["binding_seq"] = .integer(bindingSequence)
            if bindingSequence > 1 { binding["k_gw"] = .string(nextGatewayPublic) }
            descriptor["root_pub"] = .string("ed25519:" + AurotroneIDNodeIdentity.hex(root.publicKey.rawRepresentation))
            descriptor["binding"] = try signed(.object(binding), type: "ServerBinding", key: root)
            let snapshotValue = try #require(original["snapshot"])
            let snapshotEnvelope = try snapshotValue.fields([
                "v",
                "type",
                "body",
                "signer",
                "alg",
                "sig",
            ])
            guard case var .object(snapshot) = try #require(snapshotEnvelope["body"])
            else { throw AurotroneIDNodeEnrollmentError.malformed }
            snapshot["binding_seq"] = .integer(bindingSequence)
            snapshot["issued_at"] = .integer(refused && future ? now + 301 : now)
            var signedSnapshot = try signed(
                .object(snapshot),
                type: "MembershipSnapshot",
                key: bindingSequence > 1 ? nextGateway : gateway)
            if refused, !future {
                var fields = try signedSnapshot.fields(["v", "type", "body", "signer", "alg", "sig"])
                fields["sig"] = .string(AurotroneIDNodeIdentity.base64URL(Data(repeating: 0, count: 64)))
                signedSnapshot = .object(fields)
            }
            return AurotroneIDCanonicalJSON.object(["descriptor": .object(descriptor), "snapshot": signedSnapshot])
                .encoded
        }
        let oldResponse = try response(bindingSequence: 1, refused: false)
        let previous = try AurotroneIDNodeTrust.assess(
            response: oldResponse,
            link: link,
            discoveryOrigin: origin,
            peerKey: peer,
            previous: nil,
            now: now).verdict.get().state
        let directory = URL(fileURLWithPath: ProcessInfo.processInfo.environment["TMPDIR"] ?? NSTemporaryDirectory())
            .appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let database = directory.appendingPathComponent("trust.sqlite")
        let enrollmentID = UUID()
        let store = AurotroneIDNodeNativeTrustStore(databaseURL: database, enrollmentID: enrollmentID, assertCurrent: {})
        try await store.observe(hostname: link.hostname, state: previous)
        let assessment = try AurotroneIDNodeTrust.assess(
            response: response(bindingSequence: 2, refused: true),
            link: link,
            discoveryOrigin: origin,
            peerKey: peer,
            previous: previous,
            now: now)
        #expect(throws: (any Error).self) { try assessment.verdict.get() }
        let pin = try #require(assessment.observation)
        #expect(pin.bindingSequence == 2)
        #expect(pin.snapshotSequence == previous.snapshotSequence)
        #expect(pin.snapshotIssuedAt == previous.snapshotIssuedAt)
        #expect(pin.snapshotBindingSequence == previous.snapshotBindingSequence)
        try await store.observe(hostname: link.hostname, state: pin)
        await store.close()
        let reopened = AurotroneIDNodeNativeTrustStore(
            databaseURL: database,
            enrollmentID: enrollmentID,
            assertCurrent: {})
        let retained = try #require(await reopened.load(hostname: link.hostname))
        #expect(retained.bindingSequence == 2)
        #expect(retained.bindingGatewayKey == nextGatewayPublic)
        #expect(retained.snapshotGatewayKey == previous.snapshotGatewayKey)
        #expect(throws: AurotroneIDNodeEnrollmentError.rollback) {
            try AurotroneIDNodeTrust.assess(
                response: oldResponse,
                link: link,
                discoveryOrigin: origin,
                peerKey: peer,
                previous: retained,
                now: now).verdict.get()
        }
        await reopened.close()
    }
}
