import Foundation

public struct AurotroneSessionsCompactResponse: Decodable, Sendable {
    public let ok: Bool
    public let reason: String?

    public static func requireSuccess(from data: Data) throws {
        let response = try JSONDecoder().decode(Self.self, from: data)
        guard response.ok else {
            throw AurotroneSessionsCompactError(reason: response.reason)
        }
    }
}

struct AurotroneSessionsCompactError: Error, LocalizedError, Sendable {
    let reason: String?

    var errorDescription: String? {
        self.reason?.trimmedNonEmpty ?? "Thread compaction failed"
    }
}
