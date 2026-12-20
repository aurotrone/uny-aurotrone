import Foundation
import AurotroneProtocol
import XCTest
@testable import Aurotrone
@testable import AurotroneChatUI

@MainActor
final class ChatModelFallbackTests: XCTestCase {
    func testRouteReplayIsNotAnAnswer() throws {
        let notice = try self.notice()
        let model = AurotroneChatViewModel(
            sessionKey: "main",
            transport: LocalFixtureChatTransport(fixture: .appScreenshots))
        defer { model.detachTransport() }
        for message in [notice, notice] {
            _ = model.handleTransportEvent(.sessionMessage(.init(
                sessionKey: "main", message: message, messageId: "route", messageSeq: 1)))
        }
        XCTAssertFalse(model.hasRecordedFinalMessage(runId: "run"))
        let stored = try JSONEncoder().encode(model.messages)
        let restored = try JSONDecoder().decode([AurotroneChatMessage].self, from: stored)
        let rows = ChatTranscriptRow.build(from: restored)
        XCTAssertEqual(rows.count, 1)
        guard case let .historyDivider(line) = rows.first else { return XCTFail("Expected a route notice") }
        XCTAssertTrue(line.label.contains("OpenAI"))
        XCTAssertTrue(line.label.contains("AuroRouter"))
        XCTAssertEqual(line.metric, "Rate limit reached")
    }

    func testHistoryKeepsDistinctTransitionsAndTheReply() async throws {
        let route = try self.notice()
        var replay = route
        replay.idempotencyKey = nil
        let switchModel = try self.notice(to: "anthropic/claude-sonnet-4", reason: "timeout", id: "switch")
        let restore = try self.notice(
            from: "anthropic/claude-sonnet-4", to: "openai/gpt-4o", reason: nil, phase: "restored", id: "back")
        let next = try self.notice(id: "next", run: "other")
        let reply = AurotroneChatMessage(role: "assistant", content: [.init(type: "text", text: "Done")], timestamp: 1)
        let compact = AurotroneChatMessage(
            role: "system", content: [], timestamp: 2,
            historyMarker: .init(kind: "compaction", id: "compact", tokensBefore: 200, tokensAfter: 100))
        let data = try JSONEncoder().encode([replay, route, reply, compact, switchModel, restore, next])
        let raw = try JSONDecoder().decode([AnyCodable].self, from: data)
        let history = await AurotroneChatViewModel.decodeMessages(raw)
        let rows = ChatTranscriptRow.build(from: history)
        XCTAssertEqual(rows.count, 6)
        let labels = rows.compactMap { row -> String? in
            guard case let .historyDivider(line) = row else { return nil }
            return line.label
        }
        XCTAssertEqual(labels, [
            "Route: OpenAI → AuroRouter", "Compacted history", "Model: GPT-4o → Claude Sonnet 4",
            "Back to GPT-4o", "Route: OpenAI → AuroRouter",
        ])
        guard rows.count == 6, case let .message(answer) = rows[1] else { return XCTFail("Missing reply") }
        XCTAssertEqual(answer.content.first?.text, "Done")
        XCTAssertEqual(AurotroneChatViewModel.dedupeMessages([route, replay]).count, 1)
    }

    func testOnlyCompleteAssistantNoticesReplaceProse() throws {
        let original = try self.notice()
        let prose = try XCTUnwrap(original.content.first?.text)
        for message in try [
            self.notice(role: "user"),
            self.notice(kind: "channel-final"),
            self.notice(phase: "retry"),
            self.notice(to: ""),
            self.notice(run: " "),
            self.notice(reason: 7),
            self.notice(mixed: true),
            AurotroneChatMessage(role: "assistant", content: original.content, timestamp: 0),
            AurotroneChatMessage(role: "user", content: original.content, timestamp: 0),
        ] {
            guard case let .message(kept) = ChatTranscriptRow(message) else { return XCTFail("Lost prose") }
            XCTAssertEqual(kept.content.first?.text, prose)
        }
        let unknown = try self.notice(reason: "unclassified")
        guard case let .historyDivider(line) = ChatTranscriptRow(unknown) else { return XCTFail("Missing notice") }
        XCTAssertNil(line.metric)
        let back = try self.notice(
            from: "aurorouter/openai/gpt-4o", to: "openai/gpt-4o", reason: nil, phase: "restored")
        guard case let .historyDivider(returned) = ChatTranscriptRow(back) else { return XCTFail("Missing return") }
        XCTAssertEqual(returned.label, "Back to GPT-4o via OpenAI")
        XCTAssertNil(returned.metric)
    }

    private func notice(
        role: String = "assistant", kind: String = "model-fallback", from: String = "openai/gpt-4o",
        to: String = "aurorouter/openai/gpt-4o", reason: Any? = "rate_limit", phase: String? = nil,
        id: String = "route", run: String = "run", mixed: Bool = false) throws -> AurotroneChatMessage
    {
        var marker: [String: Any] = ["kind": kind, "runId": run, "fromModel": from, "toModel": to]
        marker["reason"] = reason
        marker["phase"] = phase
        let text = "Model switched from openai/gpt-4o to aurorouter/openai/gpt-4o (rate_limit)."
        var content = [["type": "text", "text": text]]
        if mixed { content.append(["type": "text", "text": "Keep me"]) }
        let data = try JSONSerialization.data(withJSONObject: [
            "role": role, "provider": "aurotrone", "model": "delivery-mirror", "content": content,
            "__aurotrone": ["id": id, "runId": run, "idempotencyKey": "model-fallback:\(id)"],
            "aurotroneDeliveryMirror": marker,
        ] as [String: Any])
        return try JSONDecoder().decode(AurotroneChatMessage.self, from: data)
    }
}
