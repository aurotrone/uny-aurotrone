#if os(macOS)
import AurotroneProtocol

extension AurotroneChatGatewayRequests {
    static func sessionMenuTarget(_ session: AurotroneChatSessionEntry) -> [String: AnyCodable] {
        var params: [String: AnyCodable] = ["key": .init(session.key)]
        if let agent = AurotroneChatSessionKey.agentID(from: session.key) ?? session.agentId {
            params["agentId"] = .init(agent)
        }
        return params
    }

    static func sessionMenu(
        _ method: String, session: AurotroneChatSessionEntry, fields: [String: AnyCodable]) -> AurotroneChatGatewayRequest
    {
        var params = self.sessionMenuTarget(session).merging(fields) { _, value in value }
        if method == "sessions.patch", let id = session.sessionId { params["expectedSessionId"] = .init(id) }
        return .init(method: method, params: params, timeoutMs: 15000)
    }
}
#endif
