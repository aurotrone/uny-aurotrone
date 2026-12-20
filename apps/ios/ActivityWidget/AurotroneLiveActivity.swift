import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

/// The agent's avatar, one status mark and one line, in the Dynamic Island, on the Lock Screen and
/// in StandBy.
struct AurotroneLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: AurotroneActivityAttributes.self) { context in
            let model = Model(context: context)
            AurotroneActivityLockScreenView(
                presentation: model.presentation,
                avatar: model.avatar,
                badge: model.badge,
                samples: model.samples,
                controls: model.controls)
                .activityBackgroundTint(AurotroneActivityPalette.lockBackground)
                .activitySystemActionForegroundColor(AurotroneActivityPalette.ink)
                .widgetURL(model.link)
        } dynamicIsland: { context in
            let model = Model(context: context)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    AurotroneActivityAvatar(
                        image: model.avatar,
                        badge: model.badge,
                        size: AurotroneActivityMetrics.expandedAvatar,
                        dims: model.presentation.dimsAvatar)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    AurotroneActivityExpandedBodyView(
                        presentation: model.presentation,
                        samples: model.samples,
                        controls: model.controls)
                }
            } compactLeading: {
                AurotroneActivityAvatar(
                    image: model.avatar,
                    badge: model.badge,
                    size: AurotroneActivityMetrics.compactAvatar,
                    dims: model.presentation.dimsAvatar)
            } compactTrailing: {
                AurotroneActivityMarkView(mark: model.presentation.compactMark, samples: model.samples)
            } minimal: {
                AurotroneActivityAvatar(
                    image: model.avatar,
                    badge: model.badge,
                    size: AurotroneActivityMetrics.compactAvatar,
                    dims: model.presentation.dimsAvatar,
                    tone: model.presentation.minimalTone)
            }
            // The board's insets: 20 pt at the sides, 12 above the avatar, 18 below the last row.
            // The system's larger defaults would push two rows of buttons past the 160 pt limit.
            .contentMargins(.horizontal, 20, for: .expanded)
            .contentMargins(.top, 12, for: .expanded)
            .contentMargins(.bottom, 18, for: .expanded)
            .widgetURL(model.link)
            .keylineTint(model.presentation.minimalTone.map(AurotroneActivityPalette.tone))
        }
    }
}

/// Everything one render needs, read once from the context.
private struct Model {
    let presentation: AurotroneActivityPresentation
    let avatar: UIImage?
    let badge: String
    let samples: [Double]
    let sessionKey: String
    let link: URL?
    let state: AurotroneActivityAttributes.ContentState

    init(context: ActivityViewContext<AurotroneActivityAttributes>) {
        self.sessionKey = context.attributes.sessionKey
        self.state = context.state
        self.presentation = AurotroneActivityPresentation(state: context.state, isStale: context.isStale)
        self.avatar = AurotroneActivityAvatarStore.image(named: context.state.avatarFile)
        self.badge = context.state.badge ?? Self.initials(context.attributes.agentName)
        self.samples = (context.state.voiceSamples ?? []).map { Double($0) / 255 }
        self.link = AurotroneActivityLink.url(sessionKey: context.attributes.sessionKey)
    }

    private static func initials(_ name: String) -> String {
        let words = name.split { $0.isWhitespace || $0 == "-" || $0 == "_" }
        let value = words.prefix(2).compactMap(\.first).map(String.init).joined()
        return value.isEmpty ? "OC" : value.uppercased()
    }

    var controls: AurotroneActivityControls<AnyView, AnyView, AnyView, AnyView> {
        let state = self.state
        let link = self.link
        return AurotroneActivityControls(
            action: { action in
                switch action {
                case .deny, .allowOnce:
                    let decision: AurotroneActivityDecision = action == .deny ? .deny : .allowOnce
                    return AnyView(Button(intent: AurotroneActivityApprovalIntent(
                        approvalID: state.approvalID ?? "",
                        decision: decision))
                    {
                        AurotroneActivityButtonLabel(title: action.title, primary: action.isPrimary)
                    }
                    .buttonStyle(.plain))
                case let .option(number, _):
                    return AnyView(Button(intent: AurotroneActivityAnswerIntent(
                        questionID: state.questionID ?? "",
                        optionNumber: number))
                    {
                        AurotroneActivityButtonLabel(title: action.title, primary: action.isPrimary)
                    }
                    .buttonStyle(.plain))
                case .review, .answer:
                    // Review and Answer open the session, where the request waits.
                    let label = AurotroneActivityButtonLabel(title: action.title, primary: true)
                    guard let link else { return AnyView(label) }
                    return AnyView(Link(destination: link) { label })
                }
            },
            mute: { isMuted, size in
                AnyView(Button(intent: AurotroneActivityMuteIntent()) {
                    AurotroneActivityRoundButtonLabel(kind: .mute(on: isMuted), size: size)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(isMuted ? Text("Unmute") : Text("Mute")))
            },
            endCall: { size in
                AnyView(Button(intent: AurotroneActivityEndCallIntent()) {
                    AurotroneActivityRoundButtonLabel(kind: .endCall, size: size)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(Text("End call")))
            },
            stop: {
                AnyView(Button(intent: AurotroneActivityStopWorkIntent(sessionKey: self.sessionKey)) {
                    AurotroneActivityStopLabel()
                }
                .buttonStyle(.plain))
            })
    }
}
