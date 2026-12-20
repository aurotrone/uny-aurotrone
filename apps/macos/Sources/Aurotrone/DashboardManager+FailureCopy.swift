import Foundation

extension DashboardManager {
    func showRemovalIfNeeded(in controller: DashboardWindowController, present: Bool) -> Bool {
        guard MacAurotroneIDFeature.isEnabled, AppStateStore.shared.connectionMode == .unconfigured,
              let removal = MacAurotroneIDDeviceStore.shared.lastRemoval() else { return false }
        controller.showRemoval(removal, present: present)
        return true
    }

    func failureCopy(for error: Error) -> DashboardFailureCopy {
        let state = AppStateStore.shared
        return Self.failureCopy(
            error: error,
            joinedAuro: MacAurotroneIDJoinCompletion.primaryIsJoinedAuro(
                mode: state.connectionMode, remoteUrl: state.remoteUrl),
            issue: MacAurotroneIDConnectionIssue.current(error))
    }

    /// A route or lease superseded while opening surfaces as CancellationError; the failure page
    /// keeps observing the endpoint and reopens the dashboard, so it reads as reconnecting. The SSH
    /// tunnel reset does not apply to a auro reached over Aurotrone ID. An ended Aurotrone ID sign-in
    /// offers Sign In instead of Reload.
    nonisolated static func failureCopy(
        error: Error, joinedAuro: Bool, issue: MacAurotroneIDConnectionIssue? = nil) -> DashboardFailureCopy
    {
        if let issue {
            let detail: String? = switch issue {
            case .signInEnded: nil
            case .renewalUnavailable: String(localized: "Choose Reload to try again now.")
            case .trustUnavailable: nil
            }
            return .init(title: issue.title, message: issue.message, detail: detail, offersSignIn: issue.offersSignIn)
        }
        if case ControlChannelError.unreadableRemoteSignIn = error {
            return .init(
                title: "Dashboard unavailable",
                message: String(localized:
                    "Aurotrone can't connect because this app can't read its saved sign-in details."),
                detail: String(localized: "Choose Reload to try again now."),
                offersSignIn: false)
        }
        let superseded = error is CancellationError
        let title = superseded ? "Reconnecting to the Gateway" : "Dashboard unavailable"
        let message = superseded
            ? "The connection changed while the dashboard was opening. It reopens when the connection is ready."
            : (error as NSError).localizedDescription
        let detail = joinedAuro
            ? "This Mac reaches its auro over Aurotrone ID. Check that the auro is online and that this Mac is " +
            "still allowed on its Access page."
            : "Open Connection or use Debug → Reset Remote Tunnel, then try again."
        return .init(title: title, message: message, detail: detail, offersSignIn: false)
    }
}

struct DashboardFailureCopy: Equatable {
    let title: String
    let message: String
    let detail: String?
    /// Sign In again replaces Reload as the page's primary action.
    let offersSignIn: Bool
}
