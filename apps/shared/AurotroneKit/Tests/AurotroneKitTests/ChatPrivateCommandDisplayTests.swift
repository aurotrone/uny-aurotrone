import Foundation
import AurotroneKit
import Testing
@testable import AurotroneChatUI

@Suite("Requester-private command display")
struct ChatPrivateCommandDisplayTests {
    @Test @MainActor
    func `canonical-first delivery survives history but retires with its connection`() async throws {
        let canonical = AnyCodable([
            "role": "assistant",
            "content": [["type": "text", "text": "Setup code: [login code redacted]"]],
            "__aurotrone": ["id": "pair-reply", "runId": "pair-run"],
        ] as [String: Any])
        let privateMessage = AnyCodable([
            "role": "assistant",
            "content": [["type": "text", "text": "Setup code: synthetic-requester-code"]],
            "__aurotrone": ["id": "pair-reply", "runId": "pair-run"],
            "aurotronePrivateCommand": [
                "content": [["type": "text", "text": "Setup code: [login code redacted]"]],
                "text": "Setup code: [login code redacted]",
            ],
        ] as [String: Any])
        let history = AurotroneChatHistoryPayload(
            sessionKey: "main", sessionId: "session-one", messages: [canonical], thinkingLevel: "off")
        let model = AurotroneChatViewModel(
            sessionKey: "main", transport: TestChatTransport(historyResponses: [history]))
        model.messages = try [GatewayPayloadDecoding.decode(canonical, as: AurotroneChatMessage.self)]
        let refresh = model.handleTransportEvent(.chat(AurotroneChatEventPayload(
            runId: "pair-run", sessionKey: "main", state: "final", message: privateMessage, errorMessage: nil)))
        #expect(model.messages.first?.rawText == "Setup code: synthetic-requester-code")
        await refresh?.value
        #expect(model.messages.count == 1)
        let retained = try #require(model.messages.first)
        #expect(retained.rawText == "Setup code: synthetic-requester-code")
        let encoded = try String(decoding: JSONEncoder().encode(retained), as: UTF8.self)
        #expect(!encoded.contains("synthetic-requester-code"))
        #expect(!model.exportTranscriptMarkdown().contains("synthetic-requester-code"))
        #expect(!model.retainedTranscriptPresentation.contains { $0.rawText.contains("synthetic-requester-code") })
        model.handleTransportEvent(.health(ok: false))
        #expect(model.messages.first?.rawText == "Setup code: [login code redacted]")
    }
}
