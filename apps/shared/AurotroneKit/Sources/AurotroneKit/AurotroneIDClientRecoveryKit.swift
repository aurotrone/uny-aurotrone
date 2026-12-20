import CryptoKit
import Foundation

struct AurotroneIDClientRecoveryContext: Sendable {
    enum Role: String, Sendable {
        case owner, member, node
    }

    let role: Role
    let auroID: String
    let generation: String
    let rootPin: String
    let accountID: String

    func withRecoverySeed<Result>(
        from text: String,
        consume: (UnsafeRawBufferPointer) throws -> Result) throws -> Result
    {
        let secret = try self.kitSecret(from: text)
        let seed = HKDF<SHA256>.deriveKey(
            inputKeyMaterial: secret,
            salt: Data("aurotrone/client-recovery/v2".utf8),
            info: AurotroneIDCanonicalJSON.object(self.recoveryIdentity).encoded,
            outputByteCount: 32)
        return try seed.withUnsafeBytes(consume)
    }

    var subject: [String: AurotroneIDCanonicalJSON] {
        ["auroId": .string(self.auroID), "generation": .string(self.generation), "accountId": .string(self.accountID)]
    }

    private var recoveryIdentity: [String: AurotroneIDCanonicalJSON] {
        var identity = self.subject
        identity["v"] = .integer(2)
        identity["kind"] = .string("client-recovery")
        identity["role"] = .string(self.role.rawValue)
        identity["rootPin"] = .string(self.rootPin)
        return identity
    }

    private func kitSecret(from text: String) throws -> SymmetricKey {
        let fields = [self.auroID, self.generation, self.rootPin, self.accountID]
        guard self.role != .node, fields.allSatisfy(Self.validField), text.utf16.count <= 8192 else {
            throw AurotroneIDNodeEnrollmentError.malformed
        }
        let data = Data(text.utf8)
        guard case let .object(kit) = try AurotroneIDCanonicalJSON.parse(data),
              case let .string(encodedSecret) = kit["secret"]
        else { throw AurotroneIDNodeEnrollmentError.malformed }
        var secret = try AurotroneIDNodeIdentity.decodeBase64URL(encodedSecret, count: 32)
        defer { secret.resetBytes(in: 0..<secret.count) }

        var body = self.recoveryIdentity
        body["secret"] = .string(encodedSecret)
        let checksum = SHA256.hash(data: AurotroneIDCanonicalJSON.object(body).encoded)
        body["checksum"] = .string(AurotroneIDNodeIdentity.base64URL(Data(checksum)))
        guard AurotroneIDCanonicalJSON.object(body).encoded == data else {
            throw AurotroneIDNodeEnrollmentError.malformed
        }
        return SymmetricKey(data: secret)
    }

    static func validField(_ field: String) -> Bool {
        field.utf16.count <= 256 && field.unicodeScalars.contains {
            $0.value == 0x85 || (!$0.properties.isWhitespace && $0.value != 0xFEFF)
        }
    }
}
