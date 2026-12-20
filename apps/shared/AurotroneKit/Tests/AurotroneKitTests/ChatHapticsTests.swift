import Foundation
import AurotroneKit
import Testing
@testable import AurotroneChatUI

private final class HapticRecorder: @unchecked Sendable {
    private let lock = NSLock()
    private var recordedEvents: [AurotroneChatHaptics.Event] = []

    var events: [AurotroneChatHaptics.Event] {
        self.lock.lock()
        defer { self.lock.unlock() }
        return self.recordedEvents
    }

    func record(_ event: AurotroneChatHaptics.Event) {
        self.lock.lock()
        defer { self.lock.unlock() }
        self.recordedEvents.append(event)
    }
}

private final class HapticsTestTransport: @unchecked Sendable, ChatTransportStub {
    private let response: AurotroneChatSendResponse
    // History rows are built per fetch so fixtures can stamp timestamps at
    // request time; every fetch in the send flow happens after the optimistic
    // user echo exists, which keeps fixture rows ordered after the user turn
    // regardless of how long the test was starved before sending.
    private let historyMessages: @Sendable () -> [AnyCodable]

    init(status: String, historyMessages: @escaping @Sendable () -> [AnyCodable] = { [] }) {
        self.response = AurotroneChatSendResponse(runId: "run-1", status: status)
        self.historyMessages = historyMessages
    }

    func requestHistory(sessionKey: String) async throws -> AurotroneChatHistoryPayload {
        AurotroneChatHistoryPayload(
            sessionKey: sessionKey,
            sessionId: "session-1",
            messages: self.historyMessages(),
            thinkingLevel: "off")
    }

    func sendMessage(
        sessionKey _: String,
        message _: String,
        thinking _: String,
        idempotencyKey _: String,
        attachments _: [AurotroneChatAttachmentPayload]) async throws -> AurotroneChatSendResponse
    {
        self.response
    }
}

private func makeHapticsViewModel(
    status: String,
    historyMessages: @escaping @Sendable () -> [AnyCodable] = { [] }) async -> (
    AurotroneChatViewModel,
    HapticRecorder)
{
    let transport = HapticsTestTransport(status: status, historyMessages: historyMessages)
    let recorder = HapticRecorder()
    let haptics = AurotroneChatHaptics(performer: recorder.record)
    let viewModel = await MainActor.run {
        AurotroneChatViewModel(sessionKey: "main", transport: transport, haptics: haptics)
    }
    return (viewModel, recorder)
}

private func sendHapticsTestMessage(_ viewModel: AurotroneChatViewModel) async throws {
    let send = await MainActor.run {
        viewModel.input = "hello"
        return viewModel.send()
    }
    try await #require(send).value
}

struct ChatHapticsTests {
    @Test func `completion fires once for duplicate terminal events`() async throws {
        let (viewModel, recorder) = await makeHapticsViewModel(status: "started")
        try await sendHapticsTestMessage(viewModel)
        #expect(recorder.events == [.messageSent])

        let final = AurotroneChatTransportEvent.chat(AurotroneChatEventPayload(
            runId: "run-1",
            sessionKey: "main",
            state: "final",
            message: nil,
            errorMessage: nil))
        let refreshes = await MainActor.run {
            (viewModel.handleTransportEvent(final), viewModel.handleTransportEvent(final))
        }
        await refreshes.0?.value
        await refreshes.1?.value
        #expect(recorder.events == [.messageSent, .runCompleted])
    }

    @Test(arguments: ["error", "aborted"])
    func `durable assistant failure fires run failed`(stopReason: String) async throws {
        // The run-failed drain only fires for assistant rows timestamped at or
        // after the optimistic user echo. Stamp the durable failure when history
        // is fetched (always post-send) instead of at test start, where a >1s
        // scheduling stall before send() left the row permanently "older" than
        // the user turn and the wait timed out on loaded CI runners.
        let (viewModel, recorder) = await makeHapticsViewModel(status: "started") {
            [AnyCodable([
                "role": "assistant",
                "content": [],
                "timestamp": Date().timeIntervalSince1970 * 1000,
                "stopReason": stopReason,
                "errorMessage": "provider failed",
            ] as [String: Any])]
        }
        try await sendHapticsTestMessage(viewModel)
        #expect(recorder.events == [.messageSent, .runFailed])
    }
}
