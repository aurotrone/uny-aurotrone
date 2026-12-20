#if os(iOS)
import Foundation
import AurotroneKit
import SwiftUI

public struct AurotroneCreatedAutomation: Hashable, Sendable, Identifiable {
    public let id: String
    public let name: String
}

extension EnvironmentValues {
    @Entry public var openAuroCreatedAutomations: (@MainActor ([AurotroneCreatedAutomation]) -> AnyView)?
}

struct ChatCreatedAutomationsContent: View {
    let jobs: [AurotroneCreatedAutomation]
    @Environment(\.openAuroCreatedAutomations) private var card

    var body: some View {
        self.card?(self.jobs)
    }
}

struct ChatAutomationReceipt: Codable, Hashable, Sendable {
    struct Slot: Codable, Hashable, Sendable {
        let slotId: String
        let name: String
    }

    let type: String
    let planId: String
    var slots: [Slot]?
    var status: String?
    var slotId: String?
    var jobId: String?
}

enum ChatCreatedAutomations {
    private enum Scope: Hashable { case installer, run(String) }
    private struct Key: Hashable {
        let scope: Scope
        let plan: String
    }

    private struct Call: Hashable {
        let run: String
        let id: String
    }

    private struct Plan {
        let source: AurotroneChatMessage
        let slots: [ChatAutomationReceipt.Slot]
        var position: Int
        var jobs: [String: String] = [:]
    }

    static func project(_ messages: [AurotroneChatMessage]) -> [AurotroneChatMessage] {
        guard messages.contains(where: { $0.installerAutomationReceipt != nil || self.scheduler($0.toolName) ||
                ($0.isNestedToolActivity && $0.content.contains { self.scheduler($0.name) })
        }) else { return messages }
        var plans: [Key: Plan] = [:]
        var current: [Scope: Key] = [:]
        var calls: [Call: [String: AnyCodable]] = [:]
        var installerRows: Set<UUID> = []

        func record(_ event: ChatAutomationReceipt, in scope: Scope, at index: Int, args: [String: AnyCodable]?) {
            let key = Key(scope: scope, plan: event.planId)
            guard self.valid(event.planId) else { return }
            switch event.type {
            case "automation_creation_plan":
                guard args == nil || args?["action"]?.stringValue == "plan", let slots = event.slots, !slots.isEmpty,
                      slots
                          .allSatisfy({
                              valid($0.slotId) && !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }),
                          Set(slots.map(\.slotId)).count == slots.count else { return }
                if plans[key] == nil { plans[key] = Plan(source: messages[index], slots: slots, position: index) }
                current[scope] = key
            case "automation_creation_result":
                guard event.status == "created", let id = event.jobId, valid(id), let slot = event.slotId,
                      let plan = plans[key], plan.slots.contains(where: { $0.slotId == slot }),
                      plan.jobs[slot] == nil else { return }
                if let args {
                    guard args["action"]?.stringValue == "add" else { return }
                    if args["planId"] != nil || args["slotId"] != nil {
                        guard args["planId"]?.stringValue == key.plan,
                              args["slotId"]?.stringValue == slot else { return }
                    } else {
                        let ordinal = args["position"] == nil && plan.slots.count == 1 ? 1 : args["position"]?.intValue
                        guard current[scope] == key, let ordinal, ordinal > 0, ordinal <= plan.slots.count,
                              plan.slots[ordinal - 1].slotId == slot else { return }
                    }
                }
                plans[key]?.jobs[slot] = id
                plans[key]?.position = index
            default: return
            }
        }

        for (index, message) in messages.enumerated() {
            if message.sourceMetadata?.catalogSource == true { continue }
            if message.role == "user" {
                calls.removeAll(keepingCapacity: true)
                continue
            }
            if let event = message.installerAutomationReceipt {
                installerRows.insert(message.id)
                record(event, in: .installer, at: index, args: nil)
                continue
            }
            guard let run = message.workRunID else { continue }
            func terminal(id: String, name: String?, failed: Bool?, details: AnyCodable?) {
                guard let args = calls.removeValue(forKey: Call(run: run, id: id)), scheduler(name), failed == false,
                      let details, let event = try? GatewayPayloadDecoding.decode(
                          details.dictionaryValue?["automationCreation"] ?? details, as: ChatAutomationReceipt.self)
                else { return }
                record(event, in: .run(run), at: index, args: args)
            }
            if message.isToolResult, let id = message.toolCallId {
                terminal(id: id, name: message.toolName, failed: message.isError, details: message.details)
            } else if message.role == "assistant" || message.isNestedToolActivity {
                for block in message.content {
                    guard let id = block.id else { continue }
                    if block.isToolCall {
                        calls[Call(run: run, id: id)] = self.scheduler(block.name) ? block.arguments?
                            .dictionaryValue : nil
                    } else if message.isNestedToolActivity, block.isToolResult {
                        terminal(id: id, name: block.name, failed: block.isError, details: block.details)
                    }
                }
            }
        }

        var cards: [Int: AurotroneChatMessage] = [:]
        for plan in plans.values where !plan.jobs.isEmpty {
            var seen: Set<String> = []
            let rows = plan.slots.compactMap { slot -> AurotroneCreatedAutomation? in
                guard let id = plan.jobs[slot.slotId], seen.insert(id).inserted else { return nil }
                return .init(id: id, name: slot.name)
            }
            var bytes = plan.source.id.uuid
            bytes.1 ^= 0x40
            var card = AurotroneChatMessage(
                id: UUID(uuid: bytes),
                role: "custom",
                content: [],
                timestamp: messages[plan.position].timestamp,
                transcriptRunID: plan.source.workRunID)
            card.createdAutomations = rows
            cards[plan.position] = card
        }
        guard !cards.isEmpty || !installerRows.isEmpty else { return messages }
        var result: [AurotroneChatMessage] = []
        for (index, message) in messages.enumerated() {
            if !installerRows.contains(message.id) { result.append(message) }
            if let card = cards[index] { result.append(card) }
        }
        return result
    }

    static func cachedArguments(_ item: AurotroneChatMessageContent) -> AnyCodable? {
        guard self.scheduler(item.name), item.isToolCall, let args = item.arguments?.dictionaryValue,
              let action = args["action"]?.stringValue, action == "add" || action == "plan" else { return nil }
        var fields = ["action": AnyCodable(action)]
        if action == "add" {
            if args["planId"] != nil || args["slotId"] != nil {
                guard let plan = args["planId"]?.stringValue, self.valid(plan),
                      let slot = args["slotId"]?.stringValue, self.valid(slot) else { return nil }
                fields["planId"] = AnyCodable(plan)
                fields["slotId"] = AnyCodable(slot)
            } else if let value = args["position"] {
                guard let position = value.intValue, position > 0 else { return nil }
                fields["position"] = AnyCodable(position)
            }
        }
        return AnyCodable(fields)
    }

    static func cachedReceipt(name: String?, failed: Bool?, details: AnyCodable?) -> AnyCodable? {
        guard self.scheduler(name), failed == false, let details,
              let event = try? GatewayPayloadDecoding.decode(
                  details.dictionaryValue?["automationCreation"] ?? details, as: ChatAutomationReceipt.self),
              self.valid(event.planId) else { return nil }
        var fields = ["type": AnyCodable(event.type), "planId": AnyCodable(event.planId)]
        switch event.type {
        case "automation_creation_plan":
            guard let slots = event.slots, !slots.isEmpty else { return nil }
            fields["slots"] = AnyCodable(slots.map { AnyCodable(["slotId": $0.slotId, "name": $0.name]) })
        case "automation_creation_result":
            guard event.status == "created", let job = event.jobId, self.valid(job),
                  let slot = event.slotId, self.valid(slot) else { return nil }
            fields["status"] = AnyCodable("created")
            fields["jobId"] = AnyCodable(job)
            fields["slotId"] = AnyCodable(slot)
        default: return nil
        }
        return AnyCodable(fields)
    }

    private static func scheduler(_ name: String?) -> Bool {
        name == "automations" || name == "cron"
    }

    private static func valid(_ id: String) -> Bool {
        !id.isEmpty && id.utf16.count <= 1024 && id.trimmingCharacters(in: .whitespacesAndNewlines) == id
    }
}
#endif
