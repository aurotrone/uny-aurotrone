@testable import AurotroneChatUI

struct ToolResultIngestionTransport: AurotroneChatTransport {
    func requestHistory(sessionKey: String) async throws -> AurotroneChatHistoryPayload {
        .init(sessionKey: sessionKey, sessionId: nil, messages: [], thinkingLevel: nil)
    }

    func sendMessage(
        sessionKey: String,
        message: String,
        thinking: String,
        idempotencyKey: String,
        attachments: [AurotroneChatAttachmentPayload]) async throws -> AurotroneChatSendResponse
    {
        .init(runId: idempotencyKey, status: "started")
    }

    func requestHealth(timeoutMs: Int) async throws -> Bool {
        true
    }

    func events() -> AsyncStream<AurotroneChatTransportEvent> {
        AsyncStream { $0.finish() }
    }
}
