import SwiftUI

extension EnvironmentValues {
    #if os(iOS)
    @Entry public var openAuroChatPluginTile: (@MainActor (String, String) -> AnyView)?
    #endif
    @Entry public var openAuroChatIsObscured: Bool = false
    @Entry public var openAuroChatWrapCodeLines: Bool = false
    @Entry public var openAuroChatUsesFloatingComposer = false
    @Entry public var openAuroChatFloatingHeader: AnyView?
    @Entry public var openAuroOpenChildChat: (@MainActor (String, String) -> Void)?
    @Entry public var openAuroChatComposerAccessory: AnyView?
    @Entry public var openAuroChatStatusBarInset: CGFloat = 0
    @Entry public var openAuroChatInteractionsDisabled = false
    @Entry public var openAuroChatDraftIdentity: AnyView?
    @Entry public var openAuroChatShowsDisconnectNotice = true
    /// Pulling the transcript past its end opens this; nil turns the pull off.
    @Entry public var openAuroChatEndPull: AurotroneChatEndPull?
}

/// The transcript's visible height, between the chat header and the composer. The composer's slash panel sits
/// outside the transcript and reads it to stop below the header.
@MainActor @Observable
final class ChatTranscriptRoom {
    var height: CGFloat = 0

    struct Provider: ViewModifier {
        @State private var room = ChatTranscriptRoom()

        func body(content: Content) -> some View {
            content.environment(self.room)
        }
    }

    struct Reader: ViewModifier {
        @Environment(ChatTranscriptRoom.self) private var room: ChatTranscriptRoom?

        func body(content: Content) -> some View {
            content.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { self.room?.height = $0 }
        }
    }
}

#if os(iOS)
struct ChatSlashPanelAnchor: PreferenceKey {
    struct Presentation {
        let editor: Anchor<CGRect>
        let composer: AurotroneChatComposer
    }

    static var defaultValue: Presentation? {
        nil
    }

    static func reduce(value: inout Presentation?, nextValue: () -> Presentation?) {
        value = nextValue() ?? value
    }
}

struct ChatKeyboardDismissArea: UIViewRepresentable {
    final class Area: UIView {
        override func layoutSubviews() {
            super.layoutSubviews()
            self.keyboardLayoutGuide.keyboardDismissPadding = self.bounds.height
        }
    }

    func makeUIView(context: Context) -> Area {
        let area = Area()
        area.isUserInteractionEnabled = false
        return area
    }

    func updateUIView(_ uiView: Area, context: Context) {}
}

struct ChatSafeAreaBar<Bar: View>: ViewModifier {
    var edge: VerticalEdge
    @ViewBuilder let bar: () -> Bar

    func body(content: Content) -> some View {
        if #available(iOS 26, *) {
            content.safeAreaBar(edge: self.edge, spacing: 0, content: self.bar)
        } else {
            content.safeAreaInset(edge: self.edge, spacing: 0, content: self.bar)
        }
    }
}

extension AurotroneChatComposer {
    func focusDraft() {
        guard self.isComposerEnabled, self.interactionEnabled else { return }
        self.isFocused = true
    }
}

/// Only an explicitly requested draft takes focus, after the covering drawer finishes closing.
struct ChatNewDraftFocus: ViewModifier {
    @Environment(\.openAuroChatIsObscured) private var isObscured
    let composer: AurotroneChatComposer

    func body(content: Content) -> some View {
        let model = self.composer.viewModel
        let requested = model.newChatDraft?.requestsComposerFocus == true && model.isNewChatDraft && !self.isObscured
        content.onChange(of: requested, initial: true) { _, requested in
            guard requested else { return }
            model.newChatDraft?.requestsComposerFocus = false
            self.composer.focusDraft()
        }
    }
}
#endif

struct ChatTranscriptNoticeInset<Banner: View>: ViewModifier {
    let error: () -> String?
    @ViewBuilder let banner: (String) -> Banner

    func body(content: Content) -> some View {
        // Keep the transcript and its reading position alive as a notice appears or clears.
        content.safeAreaInset(edge: .top, spacing: 0) {
            if let error = self.error() { self.banner(error) }
        }
    }
}

public struct AurotroneChatDisplayOptions: OptionSet, Sendable {
    public let rawValue: UInt8

    public init(rawValue: UInt8) {
        self.rawValue = rawValue
    }

    public static let reasoning = Self(rawValue: 1 << 0)
    public static let toolActivity = Self(rawValue: 1 << 1)
    public static let assistantTrace: Self = [.reasoning, .toolActivity]
    /// Commentary streamed between tool calls goes away once its run finishes (web "Keep commentary"
    /// off, chat-thread-facts.ts `isHiddenChatCommentary`). The running turn keeps its own.
    public static let hidesFinishedCommentary = Self(rawValue: 1 << 2)

    public static func assistantTrace(_ isVisible: Bool) -> Self {
        isVisible ? .assistantTrace : []
    }
}

extension AurotroneChatDisplayOptions {
    /// What the View switches decide before the row's own content does; nil leaves it to the content.
    func presetVisibility(of message: AurotroneChatMessage, activeRunIDs: Set<String>) -> Bool? {
        if self.contains(.hidesFinishedCommentary), message.streamSegmentID != nil,
           !(message.workRunID.map(activeRunIDs.contains) ?? false)
        {
            return false
        }
        // Hidden tool calls keep the rows that hand work off (web chat-thread-build.ts:339-349).
        if !self.contains(.toolActivity), message.content.contains(where: { block in
            block.isToolCall && block.name.map { ChatToolActivityItem.handoffToolNames.contains($0) } == true
        }) {
            return true
        }
        return nil
    }
}

extension AurotroneChatView {
    public enum Style {
        case standard
        case onboarding
    }

    public enum ComposerChrome {
        case full
        case clean
    }

    public struct StarterPrompt: Hashable, Identifiable, Sendable {
        public let id: String
        public let title: String
        public let prompt: String

        public init(id: String, title: String, prompt: String) {
            self.id = id
            self.title = title
            self.prompt = prompt
        }
    }
}

func chatErrorPresentation(
    for error: String) -> (title: String, message: String, systemImage: String, tint: Color)
{
    if chatErrorIsDisconnected(error) {
        return ("Disconnected", "Reconnect to your gateway to continue.", "wifi.slash", .orange)
    }
    if error.lowercased().contains("timed out") {
        return ("Timed out", "The gateway took too long to respond.", "clock.badge.exclamationmark", .orange)
    }
    // Unknown errors: keep the raw text as the description so it stays actionable.
    return ("Something went wrong", error, "exclamationmark.triangle.fill", .orange)
}

/// A failed history read, kept with the text it put in `errorText` so the empty chat can tell it from a later
/// error, and with the reason the app recognized while it still had the error itself.
struct ChatLoadFailure: Equatable {
    enum Reason: Equatable {
        case timedOut
        case unrecognized
    }

    let errorText: String
    let reason: Reason

    init(errorText: String, error: any Error) {
        self.errorText = errorText
        self.reason = Self.timedOut(error) ? .timedOut : .unrecognized
    }

    private static func timedOut(_ error: any Error) -> Bool {
        let native = error as NSError
        if native.domain == NSURLErrorDomain, native.code == URLError.timedOut.rawValue { return true }
        return native.localizedDescription.lowercased().contains("timed out")
    }
}

/// What an empty iPhone chat says when its history couldn't load: the title names what failed, and the line
/// under it is a reason the app recognizes, in words. An unrecognized error has no line; its raw text never shows.
func chatLoadFailurePresentation(
    for reason: ChatLoadFailure.Reason) -> (title: String, message: String?, systemImage: String)
{
    let title = String(localized: "Couldn’t load this chat")
    switch reason {
    case .timedOut:
        return (title, String(localized: "The gateway took too long to respond."), "exclamationmark.bubble")
    case .unrecognized:
        return (title, nil, "exclamationmark.bubble")
    }
}

/// What a toast says for the chat's failure text, or nil when it belongs somewhere else: an empty
/// transcript shows it in place with its own action, a lost connection has its own notice, and an outdated
/// Gateway's missing plans are not something the person just did.
func chatErrorToastText(_ errorText: String?, transcriptHasContent: Bool) -> String? {
    guard transcriptHasContent,
          let text = ChatPayloadDecoding.trimmedNonEmptyString(errorText),
          !chatErrorIsDisconnected(text),
          text != AurotroneChatTransportUpgradeMessage.progressCardAgentScope
    else { return nil }
    return text
}

struct ChatColumnLayout: Equatable {
    static let maxColumnWidth: CGFloat = 768
    private static let compactMargin: CGFloat = 16

    #if os(iOS)
    /// The safe-area bar travels with the keyboard; count the surface's inset toward the gap.
    @MainActor static func keyboardPadding(
        style: AurotroneChatView.Style, chrome: AurotroneChatView.ComposerChrome, visible: Bool) -> CGFloat
    {
        guard visible, UIDevice.current.userInterfaceIdiom == .phone else { return 0 }
        let inset = AurotroneChatComposer.surfaceInset(style: style, chrome: chrome)
        return max(0, Self.compactMargin / 2 - inset)
    }
    #endif

    let margin: CGFloat
    let columnWidth: CGFloat

    @MainActor var composerMargin: CGFloat {
        #if os(iOS)
        if self.margin == Self.compactMargin, UIDevice.current.userInterfaceIdiom == .phone { return 8 }
        #endif
        return self.margin
    }

    /// An unmeasured pane (width 0, before its first layout) assumes the widest column.
    init(paneWidth: CGFloat) {
        let width = paneWidth > 0 ? paneWidth : .infinity
        self.margin = width < 700 ? Self.compactMargin : 24
        self.columnWidth = max(0, min(Self.maxColumnWidth, width - 2 * self.margin))
    }

    /// User bubbles and media from either speaker leave room on the opposite side of the column.
    var bubbleAndMediaMaxWidth: CGFloat {
        (self.columnWidth < 600 ? 0.82 : 0.68) * self.columnWidth
    }
}

extension EnvironmentValues {
    @Entry var openAuroChatColumn = ChatColumnLayout(paneWidth: 0)
}

extension View {
    func chatColumn(_ layout: ChatColumnLayout) -> some View {
        self.chatColumn(margin: layout.margin)
    }

    func chatColumn(margin: CGFloat, inset: CGFloat = 0) -> some View {
        self.frame(maxWidth: ChatColumnLayout.maxColumnWidth + 2 * inset)
            .padding(.horizontal, margin - inset)
            .frame(maxWidth: .infinity)
    }
}
