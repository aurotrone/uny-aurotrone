import SwiftUI
import UIKit

/// Colors of the Live Activity. Only the status mark uses color: amber, green and red.
enum AurotroneActivityPalette {
    static let ink = Color.white
    static let ink2 = Color(red: 235 / 255, green: 235 / 255, blue: 245 / 255).opacity(0.62)
    static let ink3 = Color(red: 235 / 255, green: 235 / 255, blue: 245 / 255).opacity(0.36)
    static let fill = Color.white.opacity(0.15)
    static let amber = Color(red: 245 / 255, green: 158 / 255, blue: 11 / 255)
    static let green = Color(red: 48 / 255, green: 209 / 255, blue: 88 / 255)
    static let red = Color(red: 255 / 255, green: 90 / 255, blue: 79 / 255)
    static let avatarFill = Color(red: 28 / 255, green: 28 / 255, blue: 30 / 255)
    /// Lock Screen card: dark glass, so white text reads on any wallpaper.
    static let lockBackground = Color(red: 24 / 255, green: 24 / 255, blue: 27 / 255).opacity(0.72)

    static func tone(_ tone: AurotroneActivityPresentation.Tone) -> Color {
        switch tone {
        case .amber: self.amber
        case .green: self.green
        case .red: self.red
        }
    }
}

/// Sizes measured from Apple's published Live Activity dimensions.
enum AurotroneActivityMetrics {
    static let compactAvatar: CGFloat = 24
    static let compactMark: CGFloat = 24
    static let expandedAvatar: CGFloat = 28
    static let indicator: CGFloat = 16
    static let lineHeight: CGFloat = 24
    static let buttonHeight: CGFloat = 40
    static let callButton: CGFloat = 44
}

// MARK: - Atoms

struct AurotroneActivityAvatar: View {
    var image: UIImage?
    var badge: String
    var size: CGFloat
    var dims = false
    var tone: AurotroneActivityPresentation.Tone?
    /// The color around the tone dot, so it reads as cut out of the avatar.
    var cutout: Color = .black

    var body: some View {
        ZStack {
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
            } else {
                AurotroneActivityPalette.avatarFill
                Text(verbatim: self.badge)
                    .font(AurotroneActivityType.badge(size: self.size * 0.42))
                    .foregroundStyle(AurotroneActivityPalette.ink)
                    .minimumScaleFactor(0.5)
                    .lineLimit(1)
                    .padding(self.size * 0.12)
            }
        }
        .frame(width: self.size, height: self.size)
        .clipShape(Circle())
        .overlay(Circle().strokeBorder(Color.white.opacity(0.2), lineWidth: 0.5))
        .grayscale(self.dims ? 1 : 0)
        .opacity(self.dims ? 0.72 : 1)
        .overlay(alignment: .topTrailing) {
            if let tone {
                Circle()
                    .fill(AurotroneActivityPalette.tone(tone))
                    .frame(width: 9, height: 9)
                    .background(Circle().fill(self.cutout).padding(-2))
                    .offset(x: 1.5, y: -1.5)
            }
        }
        .accessibilityHidden(true)
    }
}

/// Three dots for work in the compact island. They hop in a wave each time `wave` changes.
struct AurotroneActivityDots: View {
    var wave = 0
    var animates = false
    @State private var lifted = [false, false, false]

    var body: some View {
        HStack(spacing: 3) {
            ForEach(0..<3, id: \.self) { index in
                Circle()
                    .fill(AurotroneActivityPalette.ink)
                    .frame(width: 4.5, height: 4.5)
                    .offset(y: self.lifted[index] ? -4.5 : 0)
            }
        }
        .onChange(of: self.wave) { _, _ in
            guard self.animates else { return }
            for index in 0..<3 {
                let delay = Double(index) * 0.11
                withAnimation(.timingCurve(0.3, 0, 0.3, 1, duration: 0.21).delay(delay)) {
                    self.lifted[index] = true
                }
                withAnimation(.timingCurve(0.3, 0, 0.3, 1, duration: 0.29).delay(delay + 0.21)) {
                    self.lifted[index] = false
                }
            }
        }
    }
}

/// Audio bars. The heights follow the real levels the app sends.
struct AurotroneActivityWave: View {
    var samples: [Double]
    var muted = false
    var loud = false

    var body: some View {
        HStack(spacing: 2) {
            ForEach(Array(self.heights.enumerated()), id: \.offset) { _, height in
                Capsule()
                    .fill(self.muted ? AurotroneActivityPalette.ink3 : AurotroneActivityPalette.ink)
                    .frame(width: 2.5, height: height)
            }
        }
        .frame(height: 16)
        .animation(.easeOut(duration: 0.32), value: self.heights)
    }

    private var heights: [CGFloat] {
        if self.muted { return [4, 4, 4, 4] }
        let recent = Array(self.samples.suffix(4))
        guard recent.count == 4 else { return self.loud ? [11, 16, 13, 8] : [7, 13, 9, 15] }
        return recent.map { 4 + CGFloat(min(max($0, 0), 1)) * 12 }
    }
}

/// The chat's progress arc: a faint ring with one bright third.
struct AurotroneActivityArc: View {
    var size: CGFloat = AurotroneActivityMetrics.indicator
    var spins = false
    @State private var angle = Angle.degrees(-90)

    var body: some View {
        let line = self.size / 8
        ZStack {
            Circle()
                .stroke(Color.white.opacity(0.26), lineWidth: line)
            Circle()
                .trim(from: 0, to: 0.245)
                .stroke(AurotroneActivityPalette.ink, style: StrokeStyle(lineWidth: line, lineCap: .round))
                .rotationEffect(self.angle)
        }
        .padding(line)
        .frame(width: self.size, height: self.size)
        .onAppear {
            guard self.spins else { return }
            withAnimation(.linear(duration: 1).repeatForever(autoreverses: false)) {
                self.angle = .degrees(270)
            }
        }
    }
}

struct AurotroneActivityIndicatorView: View {
    var indicator: AurotroneActivityPresentation.Indicator
    var samples: [Double] = []
    var spins = false

    var body: some View {
        Group {
            switch self.indicator {
            case .arc:
                AurotroneActivityArc(spins: self.spins)
            case .done:
                Image(systemName: "checkmark")
                    .font(AurotroneActivityType.symbol(size: 11, weight: .bold))
                    .foregroundStyle(AurotroneActivityPalette.ink2)
            case .upcoming:
                Circle()
                    .stroke(
                        AurotroneActivityPalette.ink2,
                        style: StrokeStyle(lineWidth: 1.5, dash: [2.7, 2.012]))
                    .padding(2)
            case .need:
                Circle()
                    .fill(AurotroneActivityPalette.amber)
                    .frame(width: 10, height: 10)
            case .finished:
                Image(systemName: "checkmark")
                    .font(AurotroneActivityType.symbol(size: 12, weight: .bold))
                    .foregroundStyle(AurotroneActivityPalette.green)
            case .failed:
                Image(systemName: "exclamationmark")
                    .font(AurotroneActivityType.symbol(size: 14, weight: .bold))
                    .foregroundStyle(AurotroneActivityPalette.red)
            case .offline:
                Image(systemName: "wifi.slash")
                    .font(AurotroneActivityType.symbol(size: 12, weight: .semibold))
                    .foregroundStyle(AurotroneActivityPalette.ink3)
            case .wave:
                AurotroneActivityWave(samples: self.samples)
            case .muted:
                AurotroneActivityWave(samples: [], muted: true)
            }
        }
        .frame(width: AurotroneActivityMetrics.indicator, height: AurotroneActivityMetrics.indicator)
        .accessibilityHidden(true)
    }
}

/// The status mark on the right of the compact island, in a 24 pt square.
struct AurotroneActivityMarkView: View {
    var mark: AurotroneActivityPresentation.Mark
    var samples: [Double] = []
    var wave = 0
    var animates = false

    var body: some View {
        Group {
            switch self.mark {
            case .dots:
                AurotroneActivityDots(wave: self.wave, animates: self.animates)
            case .need:
                Circle()
                    .fill(AurotroneActivityPalette.amber)
                    .frame(width: 10, height: 10)
            case .finished:
                Image(systemName: "checkmark")
                    .font(AurotroneActivityType.symbol(size: 13, weight: .bold))
                    .foregroundStyle(AurotroneActivityPalette.green)
            case .failed:
                Image(systemName: "exclamationmark")
                    .font(AurotroneActivityType.symbol(size: 15, weight: .bold))
                    .foregroundStyle(AurotroneActivityPalette.red)
            case .offline:
                Image(systemName: "wifi.slash")
                    .font(AurotroneActivityType.symbol(size: 13, weight: .semibold))
                    .foregroundStyle(AurotroneActivityPalette.ink3)
            case .wave:
                AurotroneActivityWave(samples: self.samples)
            case .muted:
                AurotroneActivityWave(samples: [], muted: true)
            }
        }
        .frame(width: AurotroneActivityMetrics.compactMark, height: AurotroneActivityMetrics.compactMark)
    }
}

/// Fades the last 24 pt of a line that does not fit, instead of an ellipsis.
private struct AurotroneActivityEdgeFade: ViewModifier {
    func body(content: Content) -> some View {
        content
            .lineLimit(1)
            .fixedSize(horizontal: true, vertical: false)
            .frame(maxWidth: .infinity, alignment: .leading)
            .clipped()
            .mask {
                GeometryReader { proxy in
                    LinearGradient(
                        stops: [
                            .init(color: .black, location: 0),
                            .init(color: .black, location: max(0, 1 - 24 / max(proxy.size.width, 1))),
                            .init(color: .clear, location: 1),
                        ],
                        startPoint: .leading,
                        endPoint: .trailing)
                }
            }
    }
}

extension View {
    fileprivate func activityEdgeFade() -> some View {
        self.modifier(AurotroneActivityEdgeFade())
    }
}

// MARK: - Body

/// Which surface draws the content. The Lock Screen gives the indicator column more room.
enum AurotroneActivitySurface {
    case island
    case lockScreen

    var indicatorColumn: CGFloat {
        self == .lockScreen ? 28 : AurotroneActivityMetrics.indicator
    }

    var indicatorGap: CGFloat {
        self == .lockScreen ? 10 : 8
    }
}

struct AurotroneActivityLinesView: View {
    var lines: [AurotroneActivityPresentation.Line]
    var surface: AurotroneActivitySurface
    var stepID: Int
    var samples: [Double] = []
    var spins = false

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(self.lines) { line in
                HStack(spacing: self.surface.indicatorGap) {
                    AurotroneActivityIndicatorView(indicator: line.indicator, samples: self.samples, spins: self.spins)
                        .frame(width: self.surface.indicatorColumn)
                    Text(verbatim: line.text)
                        .font(line.style == .command ? AurotroneActivityType.command : AurotroneActivityType.line)
                        .foregroundStyle(line.style == .secondary ? AurotroneActivityPalette
                            .ink2 : AurotroneActivityPalette.ink)
                        .activityEdgeFade()
                }
                .frame(height: AurotroneActivityMetrics.lineHeight)
                .opacity(line.style == .context ? 0.4 : 1)
            }
        }
        .id(self.stepID)
        .transition(.push(from: .bottom))
    }
}

struct AurotroneActivityReplyView: View {
    var text: String
    var surface: AurotroneActivitySurface

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: self.surface.indicatorGap) {
            AurotroneActivityIndicatorView(indicator: .finished)
                .frame(width: self.surface.indicatorColumn)
                .alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + 5 }
            Text(verbatim: self.text)
                .font(AurotroneActivityType.reply)
                .foregroundStyle(AurotroneActivityPalette.ink.opacity(0.9))
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// A button as the activity draws it. The widget wraps it in an intent or a link; the Settings
/// preview shows it as is.
struct AurotroneActivityButtonLabel: View {
    var title: String
    var primary: Bool

    var body: some View {
        Text(verbatim: self.title)
            .font(AurotroneActivityType.button)
            .foregroundStyle(self.primary ? Color.black : AurotroneActivityPalette.ink)
            .lineLimit(1)
            .frame(maxWidth: .infinity)
            .frame(height: AurotroneActivityMetrics.buttonHeight)
            .background(
                self.primary ? Color.white : AurotroneActivityPalette.fill,
                in: Capsule())
            .contentShape(Capsule())
    }
}

struct AurotroneActivityRoundButtonLabel: View {
    enum Kind {
        case mute(on: Bool)
        case endCall
    }

    var kind: Kind
    var size: CGFloat = AurotroneActivityMetrics.callButton

    private var style: (symbol: String, foreground: Color, background: Color) {
        switch self.kind {
        case let .mute(on):
            on ? ("mic.slash.fill", .black, .white) : (
                "mic.fill",
                AurotroneActivityPalette.ink,
                AurotroneActivityPalette.fill)
        case .endCall:
            ("phone.down.fill", AurotroneActivityPalette.ink, AurotroneActivityPalette.red)
        }
    }

    var body: some View {
        Image(systemName: self.style.symbol)
            .font(AurotroneActivityType.symbol(size: 17, weight: .semibold))
            .foregroundStyle(self.style.foreground)
            .frame(width: self.size, height: self.size)
            .background(self.style.background, in: Circle())
            .contentShape(Circle())
    }
}

struct AurotroneActivityStopLabel: View {
    var body: some View {
        HStack(spacing: 7) {
            Image(systemName: "stop.fill")
                .font(AurotroneActivityType.symbol(size: 11, weight: .semibold))
            Text("Stop")
                .font(AurotroneActivityType.button)
        }
        .foregroundStyle(AurotroneActivityPalette.ink)
        .padding(.leading, 16)
        .padding(.trailing, 18)
        .frame(height: AurotroneActivityMetrics.buttonHeight)
        .background(AurotroneActivityPalette.fill, in: Capsule())
        .contentShape(Capsule())
    }
}

/// How the body asks for its buttons. The widget supplies intents and links; the preview supplies
/// plain labels, so both share one layout.
struct AurotroneActivityControls<ActionButton: View, MuteButton: View, EndButton: View, StopButton: View> {
    var action: (AurotroneActivityPresentation.Action) -> ActionButton
    var mute: (Bool, CGFloat) -> MuteButton
    var endCall: (CGFloat) -> EndButton
    var stop: () -> StopButton
}

extension AurotroneActivityPresentation.Action {
    var title: String {
        switch self {
        case .deny: String(localized: "Deny")
        case .allowOnce: String(localized: "Allow once")
        case .review: String(localized: "Review")
        case .answer: String(localized: "Answer")
        case let .option(_, label): label
        }
    }

    /// Deny and the question's choices are gray; the answer that moves on is white.
    var isPrimary: Bool {
        switch self {
        case .deny, .option: false
        case .allowOnce, .review, .answer: true
        }
    }
}

/// Everything below the caption: the line or lines, the reply, then the buttons.
struct AurotroneActivityContentView<A: View, M: View, E: View, S: View>: View {
    var presentation: AurotroneActivityPresentation
    var surface: AurotroneActivitySurface
    var samples: [Double]
    var controls: AurotroneActivityControls<A, M, E, S>
    var spins = false

    private var lines: [AurotroneActivityPresentation.Line] {
        self.surface == .lockScreen ? self.presentation.lockLines : self.presentation.islandLines
    }

    var body: some View {
        if let call = self.presentation.call {
            if call.showsStop {
                VStack(alignment: .leading, spacing: 12) {
                    self.linesView
                    HStack(spacing: 8) {
                        self.controls.stop()
                        Spacer(minLength: 8)
                        self.controls.mute(call.isMuted, AurotroneActivityMetrics.buttonHeight)
                        self.controls.endCall(AurotroneActivityMetrics.buttonHeight)
                    }
                }
            } else {
                HStack(spacing: 12) {
                    self.linesView
                    HStack(spacing: 8) {
                        self.controls.mute(call.isMuted, AurotroneActivityMetrics.callButton)
                        self.controls.endCall(AurotroneActivityMetrics.callButton)
                    }
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 12) {
                if let reply = self.presentation.reply {
                    AurotroneActivityReplyView(text: reply, surface: self.surface)
                } else {
                    self.linesView
                }
                if !self.presentation.actions.isEmpty {
                    HStack(spacing: 8) {
                        ForEach(self.presentation.actions, id: \.self) { action in
                            self.controls.action(action)
                        }
                    }
                }
            }
        }
    }

    private var linesView: some View {
        AurotroneActivityLinesView(
            lines: self.lines,
            surface: self.surface,
            stepID: self.presentation.stepID,
            samples: self.samples,
            spins: self.spins)
    }
}

struct AurotroneActivityCaption: View {
    var text: String

    var body: some View {
        Text(verbatim: self.text)
            .font(AurotroneActivityType.caption)
            .foregroundStyle(AurotroneActivityPalette.ink2)
            .activityEdgeFade()
    }
}

/// The Lock Screen and StandBy card.
struct AurotroneActivityLockScreenView<A: View, M: View, E: View, S: View>: View {
    var presentation: AurotroneActivityPresentation
    var avatar: UIImage?
    var badge: String
    var samples: [Double]
    var controls: AurotroneActivityControls<A, M, E, S>
    var spins = false

    var body: some View {
        VStack(
            alignment: .leading,
            spacing: self.presentation.call != nil && self.presentation.call?.showsStop == false ? 4 : 8)
        {
            HStack(spacing: 10) {
                AurotroneActivityAvatar(
                    image: self.avatar,
                    badge: self.badge,
                    size: AurotroneActivityMetrics.expandedAvatar,
                    dims: self.presentation.dimsAvatar,
                    cutout: Color(red: 30 / 255, green: 30 / 255, blue: 33 / 255))
                AurotroneActivityCaption(text: self.presentation.caption)
            }
            .frame(height: 28)
            AurotroneActivityContentView(
                presentation: self.presentation,
                surface: .lockScreen,
                samples: self.samples,
                controls: self.controls,
                spins: self.spins)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 16)
    }
}

/// The expanded island's body, below the band that holds the avatar.
struct AurotroneActivityExpandedBodyView<A: View, M: View, E: View, S: View>: View {
    var presentation: AurotroneActivityPresentation
    var samples: [Double]
    var controls: AurotroneActivityControls<A, M, E, S>
    var spins = false

    var body: some View {
        if let call = self.presentation.call, !call.showsStop {
            // In a call, Mute and End call sit beside the caption and the line together.
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 4) {
                    AurotroneActivityCaption(text: self.presentation.caption)
                    AurotroneActivityLinesView(
                        lines: self.presentation.islandLines,
                        surface: .island,
                        stepID: self.presentation.stepID,
                        samples: self.samples,
                        spins: self.spins)
                }
                HStack(spacing: 8) {
                    self.controls.mute(call.isMuted, AurotroneActivityMetrics.callButton)
                    self.controls.endCall(AurotroneActivityMetrics.callButton)
                }
            }
        } else {
            VStack(alignment: .leading, spacing: 4) {
                AurotroneActivityCaption(text: self.presentation.caption)
                AurotroneActivityContentView(
                    presentation: self.presentation,
                    surface: .island,
                    samples: self.samples,
                    controls: self.controls,
                    spins: self.spins)
            }
        }
    }
}
