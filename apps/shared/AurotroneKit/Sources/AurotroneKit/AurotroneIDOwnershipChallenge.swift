import CryptoKit
import Foundation

struct AurotroneIDOwnershipChallenge: Sendable {
    enum Purpose: String {
        case ownership
    }

    static let profile = "ML-DSA-87"

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    static func keyID(_ key: MLDSA87.PublicKey, purpose: Purpose) -> String {
        let body = AurotroneIDCanonicalJSON.object([
            "profile": .string(Self.profile),
            "purpose": .string(purpose.rawValue),
            "publicKey": .string(AurotroneIDNodeIdentity.base64URL(key.rawRepresentation)),
        ])
        let digest = SHA256.hash(data: Data("aurotrone/key-id/v2\0".utf8) + body.encoded)
        return AurotroneIDNodeIdentity.base64URL(Data(digest))
    }
}
