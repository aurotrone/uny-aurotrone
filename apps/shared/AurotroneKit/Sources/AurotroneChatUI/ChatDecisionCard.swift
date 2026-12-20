#if os(iOS)
import AurotroneKit
import SwiftUI

/// A decision that waits in the chat: a question, an approval or a plan. The title says what is being decided;
/// the content holds the choices or the request; the footer holds at most one quiet action and one filled one.
public struct AurotroneDecisionCard<Trailing: View, Content: View, Footer: View>: View {
    private let title: Text
    private let error: String?
    private let trailing: Trailing
    private let content: Content
    private let footer: Footer

    public init(
        _ title: Text,
        error: String? = nil,
        @ViewBuilder trailing: () -> Trailing,
        @ViewBuilder content: () -> Content,
        @ViewBuilder footer: () -> Footer)
    {
        self.title = title
        self.error = error
        self.trailing = trailing()
        self.content = content()
        self.footer = footer()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                self.title
                    .font(AurotroneChatTypography.display(
                        size: AurotroneDecisionCardMetrics.textSize,
                        weight: .semibold,
                        relativeTo: .subheadline))
                    .foregroundStyle(Color(uiColor: AurotroneIOSBrand.strongText))
                    .fixedSize(horizontal: false, vertical: true)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityAddTraits(.isHeader)
                self.trailing
                    .font(AurotroneChatTypography.body(size: 13, weight: .regular, relativeTo: .footnote))
                    .monospacedDigit()
                    .foregroundStyle(Color(uiColor: AurotroneIOSBrand.tertiaryText))
            }
            .padding(.horizontal, 2)
            .padding(.top, 2)
            .padding(.bottom, 10)
            self.content
            if let error {
                HStack(alignment: .firstTextBaseline, spacing: 6) {
                    Image(systemName: "exclamationmark.circle")
                        .font(.system(size: 12, weight: .medium))
                        .accessibilityHidden(true)
                    Text(verbatim: error)
                        .font(AurotroneChatTypography.body(size: 13, weight: .regular, relativeTo: .footnote))
                        .fixedSize(horizontal: false, vertical: true)
                }
                .foregroundStyle(Color(uiColor: AurotroneIOSBrand.danger))
                .padding(.horizontal, 2)
                .padding(.top, 10)
            }
            HStack(spacing: 6) { self.footer }
                .frame(maxWidth: .infinity, alignment: .trailing)
                .padding(.top, 12)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .openAuroDecisionSurface()
    }
}

public enum AurotroneDecisionCardMetrics {
    /// The card's corner. The cell inside it keeps 10, so the corners stay concentric over the 12 pt margin.
    public static let cornerRadius: CGFloat = 22
    public static let wellRadius: CGFloat = 10
    public static let rowHeight: CGFloat = 44
    /// The card reads at the transcript's size, like the message beside it.
    public static let textSize: CGFloat = AurotroneChatTypography.transcriptBodySize
    public static let buttonHeight: CGFloat = 34
}

extension View {
    func openAuroDecisionSurface() -> some View {
        self.background(
            Color(uiColor: AurotroneIOSBrand.raisedSurface),
            in: RoundedRectangle(cornerRadius: AurotroneDecisionCardMetrics.cornerRadius, style: .continuous))
            .overlay {
                RoundedRectangle(cornerRadius: AurotroneDecisionCardMetrics.cornerRadius, style: .continuous)
                    .strokeBorder(Color(uiColor: AurotroneIOSBrand.border), lineWidth: 1)
                    .allowsHitTesting(false)
            }
    }

    /// The card's inner cell: the choices, the command or the request.
    public func openAuroDecisionWell() -> some View {
        self.background(
            Color(uiColor: AurotroneIOSBrand.mutedSurface),
            in: RoundedRectangle(cornerRadius: AurotroneDecisionCardMetrics.wellRadius, style: .continuous))
            .clipShape(RoundedRectangle(cornerRadius: AurotroneDecisionCardMetrics.wellRadius, style: .continuous))
    }
}

/// The footer's two buttons at the transcript's size: the quiet one is text only, the filled one is ink.
public struct AurotroneDecisionButtonStyle: ButtonStyle {
    private let isProminent: Bool
    @Environment(\.isEnabled) private var isEnabled

    public static var quiet: Self {
        Self(isProminent: false)
    }

    public static var prominent: Self {
        Self(isProminent: true)
    }

    private init(isProminent: Bool) {
        self.isProminent = isProminent
    }

    public func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(AurotroneChatTypography.body(
                size: AurotroneDecisionCardMetrics.textSize,
                weight: .medium,
                relativeTo: .subheadline))
            .lineLimit(1)
            .padding(.horizontal, self.isProminent ? 14 : 10)
            .frame(minHeight: AurotroneDecisionCardMetrics.buttonHeight)
            .foregroundStyle(Color(uiColor: self.isProminent ? AurotroneIOSBrand.prominentForeground : AurotroneIOSBrand
                    .strongText))
            .background {
                if self.isProminent {
                    Capsule().fill(Color(uiColor: AurotroneIOSBrand.prominentFill))
                }
            }
            // The touch area stays 44 pt tall over the smaller capsule; the layout keeps the capsule's height.
            .frame(minHeight: AurotroneDecisionCardMetrics.rowHeight)
            .contentShape(Rectangle())
            .padding(.vertical, (AurotroneDecisionCardMetrics.buttonHeight - AurotroneDecisionCardMetrics.rowHeight) / 2)
            .opacity(self.isEnabled ? (configuration.isPressed ? 0.7 : 1) : 0.38)
    }
}
#endif
