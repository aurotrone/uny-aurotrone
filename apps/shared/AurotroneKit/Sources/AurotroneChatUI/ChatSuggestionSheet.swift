#if os(iOS)
import SwiftUI

/// The owner decides a suggestion: send it now or queue it, take it into the composer to edit, or
/// dismiss it. Every decision floats at the bottom: Dismiss and Edit as round buttons on the left,
/// Queue and Send now on the right. Swiping the sheet down leaves the suggestion waiting.
@available(iOS 26.0, *)
struct ChatSuggestionSheet: View {
    let viewModel: AurotroneChatViewModel
    let suggestionID: String
    @Environment(\.dismiss) private var dismiss
    @ScaledMetric(relativeTo: .caption) private var avatarSize: CGFloat = 18
    /// The resolution waiting for the Gateway, so its button shows the wait.
    @State private var pending: String?
    /// The sheet's height with all of its content shown; a long suggestion grows up to the large detent.
    @State private var fittedHeight: CGFloat?

    private var suggestion: AurotroneSessionSuggestion? {
        self.viewModel.sessionParticipation.suggestions.pending.first { $0.id == self.suggestionID }
    }

    var body: some View {
        NavigationStack {
            Group {
                if let suggestion {
                    ScrollView {
                        Text(verbatim: suggestion.text)
                            .textSelection(.enabled)
                            .chatReadingText()
                            .chatSectionSurface()
                            .padding(.horizontal, 16)
                            .padding(.top, 4)
                    }
                    .safeAreaBar(edge: .bottom) { self.actions(suggestion) }
                    .onScrollGeometryChange(for: CGFloat.self) {
                        $0.contentSize.height + $0.contentInsets.top + $0.contentInsets.bottom
                    } action: { _, height in
                        if height > 0 { self.fittedHeight = height }
                    }
                } else {
                    Color.clear
                }
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .principal) { self.header }
            }
        }
        .tint(.primary)
        .presentationDetents([.height(self.fittedHeight ?? 300), .large])
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("chat-suggestion-sheet")
        // Decided here or elsewhere, the suggestion is gone; so is its sheet.
        .onChange(of: self.suggestion == nil) { _, gone in if gone { self.dismiss() } }
    }

    private var header: some View {
        VStack(spacing: 1) {
            Text("Suggestion")
                .font(AurotroneChatTypography.headline)
            if let author = self.suggestion?.author {
                // "From <avatar> <name>", the avatar centered on the line, as over the author's messages.
                HStack(spacing: 4) {
                    Text("From")
                    // Drawn as its own layer: the toolbar's vibrancy otherwise lightens the disc in dark
                    // mode and darkens it in light, away from the color the chat shows.
                    AurotroneChatPersonInitials(
                        name: author.displayName,
                        hue: AurotroneChatParticipantColors.hue(for: author.id),
                        size: self.avatarSize)
                        .drawingGroup()
                    Text(verbatim: author.displayName)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }
                .font(AurotroneChatTypography.caption)
                .foregroundStyle(AurotroneChatTheme.muted)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }

    /// Dismiss and Edit on the left, Queue and Send now on the right; Send now is the prominent one.
    /// When the titles don't fit on one line, as at accessibility text sizes, Queue and Send now take
    /// a full-width row each under Dismiss and Edit, in the same order.
    private func actions(_ suggestion: AurotroneSessionSuggestion) -> some View {
        GlassEffectContainer(spacing: 10) {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 10) {
                    self.dismissButton(suggestion)
                    self.editButton(suggestion)
                    Spacer(minLength: 0)
                    self.queueButton(suggestion, fills: false)
                    self.sendButton(suggestion, fills: false)
                }
                VStack(spacing: 10) {
                    HStack(spacing: 10) {
                        self.dismissButton(suggestion)
                        self.editButton(suggestion)
                        Spacer(minLength: 0)
                    }
                    self.queueButton(suggestion, fills: true)
                    self.sendButton(suggestion, fills: true)
                }
            }
            .disabled(self.isResolving(suggestion))
        }
        .padding(.horizontal, 16)
        .padding(.bottom, 6)
    }

    private func dismissButton(_ suggestion: AurotroneSessionSuggestion) -> some View {
        Button { self.resolve(suggestion, "dismiss") } label: {
            self.symbol("xmark", resolution: "dismiss")
        }
        .accessibilityLabel(Text("Dismiss suggestion"))
        .accessibilityIdentifier("chat-suggestion-dismiss")
        .openAuroFloatingAction(.circle)
    }

    private func editButton(_ suggestion: AurotroneSessionSuggestion) -> some View {
        Button { self.resolve(suggestion, "edit") } label: {
            self.symbol("pencil", resolution: "edit")
        }
        .accessibilityLabel(Text("Edit in composer"))
        .accessibilityIdentifier("chat-suggestion-edit")
        .openAuroFloatingAction(.circle)
    }

    private func queueButton(_ suggestion: AurotroneSessionSuggestion, fills: Bool) -> some View {
        Button { self.resolve(suggestion, "queue") } label: {
            self.label("Queue", resolution: "queue")
                .frame(maxWidth: fills ? .infinity : nil)
        }
        .openAuroFloatingAction()
        .accessibilityIdentifier("chat-suggestion-queue")
    }

    private func sendButton(_ suggestion: AurotroneSessionSuggestion, fills: Bool) -> some View {
        Button { self.resolve(suggestion, "send") } label: {
            self.label("Send now", resolution: "send")
                .frame(maxWidth: fills ? .infinity : nil)
        }
        .openAuroFloatingAction(prominent: true)
        .accessibilityIdentifier("chat-suggestion-send")
    }

    /// The tapped action keeps its width and shows a spinner in place of its title while it waits.
    private func label(_ title: LocalizedStringKey, resolution: String) -> some View {
        Text(title)
            .opacity(self.pending == resolution ? 0 : 1)
            .overlay { if self.pending == resolution { ProgressView() } }
    }

    private func symbol(_ systemName: String, resolution: String) -> some View {
        AurotroneFloatingActionSymbol(systemName: systemName)
            .opacity(self.pending == resolution ? 0 : 1)
            .overlay { if self.pending == resolution { ProgressView() } }
    }

    private func isResolving(_ suggestion: AurotroneSessionSuggestion) -> Bool {
        self.viewModel.sessionParticipation.suggestions.resolving.contains(suggestion.id)
    }

    private func resolve(_ suggestion: AurotroneSessionSuggestion, _ resolution: String) {
        self.pending = resolution
        Task {
            let resolved = await self.viewModel.resolveSessionSuggestion(suggestion, resolution: resolution)
            self.pending = nil
            if resolved { self.dismiss() }
        }
    }
}
#endif
