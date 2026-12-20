import CryptoKit
import Foundation

@available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
public struct AurotroneIDV2Channel: Sendable {
    let device: AurotroneIDV2Device
    let context: AurotroneIDClientRecoveryContext
    let route: AurotroneIDV2Route
    let grantID: String
    let scopeDigest: String
    let clientKey: String

    private static let nonceSize = 32
    private static let signatureSize = 4627

    func authenticate(_ connection: any AurotroneIDNodeConnection) async throws {
        try Task.checkCancellation()
        guard let bound = connection as? any AurotroneIDNodeChannelConnection else {
            throw AurotroneIDNodeTransportError.wrongRoute
        }
        var facts = try bound.channelBinding()
        defer { facts.exporter.resetBytes(in: 0..<facts.exporter.count) }
        guard facts.clientKey == self.clientKey, facts.serverKey == self.route.serverKey,
              facts.clientKey != facts.serverKey, facts.exporter.count == Self.nonceSize,
              AurotroneIDClientRecoveryContext.validField(self.grantID)
        else { throw AurotroneIDNodeTransportError.wrongRoute }
        _ = try AurotroneIDNodeIdentity.unhex(facts.clientKey, prefix: "iroh:")
        _ = try AurotroneIDNodeIdentity.decodeBase64URL(self.scopeDigest, count: 32)
        let gateway = try MLDSA87.PublicKey(rawRepresentation: AurotroneIDNodeIdentity.decodeBase64URL(
            self.route.gatewayKey, count: 2592))
        let stream = try await connection.openBi()
        let reader = AurotroneIDNodeFrameReader(stream: stream)
        let hello = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        try Task.checkCancellation()
        try await stream.write(AurotroneIDNodeTunnelCodec.frame(hello))
        let challengeSize = Self.nonceSize + Self.signatureSize
        guard let challenge = try await reader.next(limit: challengeSize), challenge.count == challengeSize else {
            throw AurotroneIDNodeTransportError.malformedFrame
        }
        let body = self.transcript(hello: hello, challenge: challenge.prefix(Self.nonceSize), exporter: facts.exporter)
        let message = Data("aurotrone/gateway-channel/v2\0".utf8) + body
        guard gateway.isValidSignature(Data(challenge.dropFirst(Self.nonceSize)), for: message) else {
            throw AurotroneIDNodeTransportError.wrongRoute
        }
        try Task.checkCancellation()
        let proof = try self.device.sign(context: self.context, purpose: "channel", payload: body)
        guard proof.count == 64 + Self.signatureSize else { throw AurotroneIDNodeTransportError.malformedFrame }
        try Task.checkCancellation()
        try await stream.write(AurotroneIDNodeTunnelCodec.frame(proof))
        try await stream.finish()
        guard let receipt = try await reader.next(limit: Self.signatureSize), receipt.count == Self.signatureSize,
              try await stream.read(maxBytes: 1) == nil
        else { throw AurotroneIDNodeTransportError.malformedFrame }
        let accepted = Data("aurotrone/channel-accepted/v2\0".utf8) + body + Data([0]) + Data(SHA256.hash(data: proof))
        guard gateway.isValidSignature(receipt, for: accepted) else { throw AurotroneIDNodeTransportError.wrongRoute }
        try Task.checkCancellation()
    }

    private func transcript(hello: Data, challenge: Data, exporter: Data) -> Data {
        AurotroneIDCanonicalJSON.object([
            "v": .integer(2),
            "alpn": .string(AurotroneIDNodeTunnelProtocol.channelALPN),
            "profile": .string("Ed25519+ML-DSA-87"),
            "auroId": .string(self.context.auroID),
            "generation": .string(self.context.generation),
            "bindingDigest": .string(self.route.bindingDigest),
            "routeDigest": .string(self.route.routeDigest),
            "revision": .integer(self.route.revision),
            "clientKey": .string(self.clientKey),
            "serverKey": .string(self.route.serverKey),
            "role": .string(self.context.role.rawValue),
            "grantId": .string(self.grantID),
            "scopeDigest": .string(self.scopeDigest),
            "keys": self.device.keys,
            "connection": .string(AurotroneIDNodeIdentity.base64URL(exporter)),
            "clientChallenge": .string(AurotroneIDNodeIdentity.base64URL(hello)),
            "gatewayChallenge": .string(AurotroneIDNodeIdentity.base64URL(challenge)),
        ]).encoded
    }
}
