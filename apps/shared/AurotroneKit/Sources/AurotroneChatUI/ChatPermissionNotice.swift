#if os(iOS)
import AurotroneKit
import SwiftUI

/// A paired Mac refused a call for a missing permission. The iPhone can't grant it, so the notice names the
/// permission, the Mac and what clears it there; the person then asks the agent again.
struct ChatPermissionNotice: View {
    /// What clears the refusal on the Mac, following its own recovery for the reported state.
    enum Recovery: Equatable {
        /// Settings › This Mac › Permissions: request access, or open System Settings for a denied grant.
        case permissions
        /// Settings › This Mac › Capabilities: a capability that is off in Aurotrone.
        case capabilities
        /// macOS applies the grant after Aurotrone relaunches.
        case relaunch
    }

    let request: NodePermissionRequest

    static func recovery(for request: NodePermissionRequest) -> Recovery {
        switch request.state {
        case .restartRequired: .relaunch
        // Location's switch lives with its grant on the Permissions page.
        case .disabledInAurotrone: request.capabilities.allSatisfy { $0 == "location" } ? .permissions : .capabilities
        case .notDetermined, .denied, .staleGrant: .permissions
        }
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: "hand.raised")
                .font(AurotroneChatTypography.display(size: 15, weight: .medium, relativeTo: .subheadline))
                .foregroundStyle(Color(uiColor: AurotroneIOSBrand.tertiaryText))
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: self.title)
                    .font(AurotroneChatTypography.display(
                        size: AurotroneDecisionCardMetrics.textSize,
                        weight: .semibold,
                        relativeTo: .subheadline))
                    .foregroundStyle(Color(uiColor: AurotroneIOSBrand.strongText))
                self.instruction
                    .font(AurotroneChatTypography.body(
                        size: AurotroneDecisionCardMetrics.textSize,
                        weight: .regular,
                        relativeTo: .subheadline))
                    .foregroundStyle(Color(uiColor: AurotroneIOSBrand.secondaryText))
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .background(
            Color(uiColor: AurotroneIOSBrand.raisedSurface),
            in: RoundedRectangle(cornerRadius: AurotroneDecisionCardMetrics.cornerRadius, style: .continuous))
        .overlay {
            RoundedRectangle(cornerRadius: AurotroneDecisionCardMetrics.cornerRadius, style: .continuous)
                .strokeBorder(Color(uiColor: AurotroneIOSBrand.border), lineWidth: 1)
                .allowsHitTesting(false)
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chat-permission-notice")
    }

    private var title: String {
        let node = self.request.nodeName ?? self.request.nodeId
        let names = ListFormatter.localizedString(byJoining: self.request.capabilities.map(Self.name(of:)))
        let format = String(localized: "%1$@ needs %2$@", comment: "A Mac name, then permissions")
        return String(format: format, node, names)
    }

    private var instruction: Text {
        let section: String
        switch Self.recovery(for: self.request) {
        case .relaunch:
            return Text(verbatim: String(
                localized: "On that Mac, quit and reopen Aurotrone",
                comment: "macOS applies a new permission grant after the Mac app relaunches"))
        case .permissions: section = String(localized: "Permissions")
        case .capabilities: section = String(localized: "Capabilities")
        }
        let parts = String(
            localized: "On that Mac, open Aurotrone and go to %@",
            comment: "The path to the Mac app's permission settings").components(separatedBy: "%@")
        let path = self.path(to: section)
        return parts.dropFirst().reduce(Text(verbatim: parts[0])) { $0 + path + Text(verbatim: $1) }
    }

    private func path(to section: String) -> Text {
        let steps = [String(localized: "Settings"), String(localized: "This Mac"), section]
        let separator = Text(Image(systemName: "chevron.right"))
            .font(AurotroneChatTypography.body(size: 10, weight: .semibold, relativeTo: .caption2))
            .foregroundStyle(Color(uiColor: AurotroneIOSBrand.tertiaryText))
            .accessibilityLabel(Text(verbatim: ","))
        return steps.enumerated().reduce(Text(verbatim: "")) { path, step in
            let label = Text(verbatim: step.element).foregroundStyle(Color(uiColor: AurotroneIOSBrand.text))
            return step.offset == 0 ? label : path + Text(verbatim: " ") + separator + Text(verbatim: " ") + label
        }
    }

    /// The names the Mac app's Settings → This Mac → Permissions shows.
    private static func name(of capability: String) -> String {
        switch capability {
        case "notifications": String(localized: "Notifications")
        case "accessibility": String(localized: "Accessibility")
        case "screenRecording": String(localized: "Screen Recording")
        case "microphone": String(localized: "Microphone")
        case "speechRecognition": String(localized: "Speech Recognition")
        case "camera": String(localized: "Camera")
        case "cameraEnabled": String(localized: "Camera in Aurotrone")
        case "location": String(localized: "Location")
        case "eventPosting": String(localized: "Event Posting")
        case "computerControl": String(localized: "Computer Control")
        case "canvas": String(localized: "Canvas")
        default: capability
        }
    }
}
#endif
