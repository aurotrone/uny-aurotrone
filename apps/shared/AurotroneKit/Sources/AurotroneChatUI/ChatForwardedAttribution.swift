#if os(iOS)
import Combine
import SwiftUI

struct ChatForwardedSource: Equatable {
    let name: String?
    let link: AurotroneChatSessionLink?
    var isAutomation = false

    func needsAccessRefresh(for key: String?) -> Bool {
        guard let link, case let .key(sourceKey) = link.reference else { return false }
        return key == nil || key == sourceKey
    }
}

public struct AurotroneForwardedSessionAccess {
    public let generation: UInt64
    let canRead: @MainActor (AurotroneChatSessionLink) async -> Bool

    public init(generation: UInt64, canRead: @escaping @MainActor (AurotroneChatSessionLink) async -> Bool) {
        self.generation = generation
        self.canRead = canRead
    }
}

extension EnvironmentValues {
    @Entry public var openAuroForwardedSessionAccess: AurotroneForwardedSessionAccess?
    @Entry public var openAuroForwardedSession: ((AurotroneChatSessionLink) -> Void)?
}

extension AurotroneChatViewModel {
    func refreshForwardedAccessIfNeeded(_ event: AurotroneChatTransportEvent) {
        guard case let .sessionsChanged(change) = event, change.reason == "sharing" else { return }
        self.forwardedSharingChanges.send(change.sessionKey ?? change.session?.key)
    }

    func forwardedSource(for message: AurotroneChatMessage) -> ChatForwardedSource? {
        guard message.role == "assistant" || message.role == "user" else { return nil }
        let sender = message.senderSession?.dictionaryValue
        let provenance = message.provenance
        let automation = message.aurotroneAutomation
        let directRun = message.role == "assistant" && automation?.kind == "cron" &&
            ChatPayloadDecoding.trimmedNonEmptyString(automation?.jobId) != nil &&
            ChatPayloadDecoding.trimmedNonEmptyString(automation?.runId) != nil
        let forwardedRun = provenance?.kind == "internal_system" && provenance?.sourceTool == "cron" &&
            ChatPayloadDecoding.trimmedNonEmptyString(provenance?.jobId) != nil &&
            ChatPayloadDecoding.trimmedNonEmptyString(provenance?.runId) != nil &&
            ChatPayloadDecoding.trimmedNonEmptyString(provenance?.sourceSessionKey) != nil
        let isAutomation = directRun || forwardedRun
        guard message.isForwardedTurnBoundary || isAutomation || sender?["sessionKey"]?.stringValue != nil else {
            return nil
        }
        let key = ChatPayloadDecoding.trimmedNonEmptyString(sender?["sessionKey"]?.stringValue)
        let link = key.flatMap(AurotroneChatSessionLink.key)
        let name = ChatPayloadDecoding.trimmedNonEmptyString(sender?["label"]?.stringValue)
            ?? key.flatMap(addressedChatName(for:))
            ?? key.map(ChatSessionSidebarModel.displayName(forKey:))
            ?? ChatPayloadDecoding.trimmedNonEmptyString(sender?["agentId"]?.stringValue)
        return ChatForwardedSource(name: name, link: link, isAutomation: isAutomation)
    }
}

struct ChatForwardedAttributionLine: View {
    @Environment(\.openAuroAssistantRunContent) private var isRunContent
    @Environment(\.openAuroForwardedSession) private var open
    @Environment(\.openAuroForwardedSessionAccess) private var access
    @State private var checked: (target: AccessTarget, readable: Bool)?
    @State private var sharingRevision: UInt64 = 0
    let source: ChatForwardedSource
    let sharingChanges: PassthroughSubject<String?, Never>
    let showsAssistantAvatar: Bool

    private struct AccessTarget: Equatable {
        let generation: UInt64
        let sharingRevision: UInt64
        let link: AurotroneChatSessionLink
    }

    var body: some View {
        let target = self.source.link.flatMap { link in
            self.access.map {
                AccessTarget(generation: $0.generation, sharingRevision: self.sharingRevision, link: link)
            }
        }
        let pending = target != nil && self.checked?.target != target && self.open != nil
        let canOpen = target != nil && !pending && self.checked?.readable == true && self.open != nil
        Group {
            let format = canOpen || pending ? String(localized: "From %@") : String(localized: "Forwarded from %@")
            let title = self.source.name.map { String(format: format, $0) }
                ?? String(localized: "Forwarded message")
            let label = HStack(spacing: 5) {
                Image(systemName: self.source.isAutomation ? "clock" : "arrowshape.turn.up.right")
                    .font(AurotroneChatTypography.footnoteSemiBold)
                    .imageScale(.small)
                    .accessibilityHidden(true)
                self.sourceTitle(title, canOpen: canOpen)
                    .font(AurotroneChatTypography.footnote)
                    .lineLimit(1)
                    .truncationMode(.tail)
                if canOpen {
                    Image(systemName: "chevron.forward")
                        .font(AurotroneChatTypography.caption)
                        .imageScale(.small)
                        .accessibilityHidden(true)
                }
            }
            .foregroundStyle(AurotroneChatTheme.placeholder)
            Group {
                if canOpen, let link = source.link, let open {
                    Button { open(link) } label: {
                        label
                            .accessibilityHidden(true)
                            .padding(.vertical, 13)
                            .contentShape(Rectangle())
                            .padding(.vertical, -13)
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text(verbatim: title))
                    .accessibilityHint(Text("Opens the source chat"))
                    .accessibilityAddTraits(.isLink)
                } else {
                    label
                }
            }
            .accessibilityIdentifier("chat-forwarded-attribution")
            .padding(.leading, self.showsAssistantAvatar && !self.isRunContent ? 38 : 0)
        }
        .onReceive(self.sharingChanges) { key in
            guard self.source.needsAccessRefresh(for: key) else { return }
            self.sharingRevision &+= 1
        }
        .task(id: target) {
            guard let target, let access else { return }
            let readable = await access.canRead(target.link)
            guard !Task.isCancelled else { return }
            self.checked = (target, readable)
        }
    }

    private func sourceTitle(_ title: String, canOpen: Bool) -> Text {
        guard canOpen, let name = self.source.name else { return Text(verbatim: title) }
        var text = AttributedString(title)
        if let range = text.range(of: name, options: .backwards) {
            text[range].font = AurotroneChatTypography.footnoteSemiBold
            text[range].foregroundColor = AurotroneChatTheme.muted
        }
        return Text(text)
    }
}
#endif
