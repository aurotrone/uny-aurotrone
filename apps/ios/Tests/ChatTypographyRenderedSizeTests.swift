import SwiftUI
import Testing
import UIKit
@testable import AurotroneChatUI

/// Resolves every chat text role the way SwiftUI renders it, at every Dynamic Type setting, and checks
/// the reading size: body is the system body at the default setting, Dynamic Type moves it both ways,
/// and no role resolves under 11 points. The composer draft has its own test in ChatTypographyScaleTests.
///
/// Inter follows `relativeTo:` along UIFontMetrics' curve for custom fonts. That curve equals the San
/// Francisco table at the default setting only (Inter body is 15 pt at xS and 37 pt at AX3, where the
/// system body is 14 and 40), so body is pinned to the system mechanism, not to the SF table.
extension AurotroneTypographyTests {
    @MainActor
    @Test func `chat text roles follow Dynamic Type and never render under 11 points`() throws {
        let inter = try #require(UIFont(name: "Inter-Regular", size: 17), "The app host registers Inter")
        let roles: [(name: String, font: Font)] = [
            ("body", AurotroneChatTypography.body),
            ("callout (thinking)", AurotroneChatTypography.callout),
            ("footnote (actions glyphs)", AurotroneChatTypography.footnote),
            ("footnote semibold", AurotroneChatTypography.footnoteSemiBold),
            ("caption", AurotroneChatTypography.caption),
            ("caption semibold", AurotroneChatTypography.captionSemiBold),
            ("caption2 (timestamp)", AurotroneChatTypography.caption2),
            ("headline", AurotroneChatTypography.headline),
            ("heading 1", AurotroneChatTypography.heading(level: 1)),
            ("heading 2", AurotroneChatTypography.heading(level: 2)),
            ("heading 3", AurotroneChatTypography.heading(level: 3)),
            ("heading 4", AurotroneChatTypography.heading(level: 4)),
            ("heading 5", AurotroneChatTypography.heading(level: 5)),
            ("heading 6", AurotroneChatTypography.heading(level: 6)),
            ("reaction emoji", AurotroneChatTypography.reactionEmoji),
            ("reaction count", AurotroneChatTypography.reactionCount),
            ("code block", AurotroneChatTypography.mono(size: 13, relativeTo: .footnote)),
            ("inline code", AurotroneChatTypography.mono(size: 12, relativeTo: .footnote)),
            ("tool detail", AurotroneChatTypography.mono(size: 10, relativeTo: .caption2)),
            ("audio time", AurotroneChatTypography.mono(size: 11, relativeTo: .caption)),
        ]
        var body: [DynamicTypeSize: CGFloat] = [:]
        for size in DynamicTypeSize.allCases {
            var environment = EnvironmentValues()
            environment.dynamicTypeSize = size
            let category = UIContentSizeCategory(size)
            let traits = UITraitCollection(preferredContentSizeCategory: category)
            let system = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits).pointSize
            let mechanism = UIFontMetrics(forTextStyle: .body).scaledFont(for: inter, compatibleWith: traits).pointSize
            print("CHAT_TYPE setting=\(size) role=system body (SF) points=\(system)")
            for role in roles {
                let points = role.font.resolve(in: environment.fontResolutionContext).pointSize
                print("CHAT_TYPE setting=\(size) role=\(role.name) points=\(points)")
                #expect(points >= 11, "\(role.name) resolves to \(points) pt at \(size)")
                if role.name == "body" {
                    body[size] = points
                    #expect(points == mechanism, "body follows UIFontMetrics for Inter at \(size)")
                }
            }
        }
        #expect(body[.large] == 17)
        #expect(try #require(body[.xSmall]) < 17 && (try #require(body[.accessibility3])) > 17)
    }
}
