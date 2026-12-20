@testable import AurotroneChatUI

protocol ChatTransportStub: AurotroneChatTransport {}

extension ChatTransportStub {
    func requestHealth(timeoutMs _: Int) async throws -> Bool {
        true
    }

    func events() -> AsyncStream<AurotroneChatTransportEvent> {
        AsyncStream { $0.finish() }
    }
}

protocol CancellingChatTransportStub: ChatTransportStub {}

extension CancellingChatTransportStub {
    func requestHistory(sessionKey _: String) async throws -> AurotroneChatHistoryPayload {
        throw CancellationError()
    }

    func sendMessage(
        sessionKey _: String,
        message _: String,
        thinking _: String,
        idempotencyKey _: String,
        attachments _: [AurotroneChatAttachmentPayload]) async throws -> AurotroneChatSendResponse
    {
        throw CancellationError()
    }
}
