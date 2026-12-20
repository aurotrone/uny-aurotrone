import SwiftUI

struct WatchMascot: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced

    let mood: AurotroneMascotMood
    let size: CGFloat

    var body: some View {
        Group {
            if self.isLuminanceReduced {
                // Always-On display must stay static so the animation loop never consumes background power.
                AurotroneMascotCanvas(
                    pose: .staticPose(for: self.mood),
                    palette: .forScheme(self.colorScheme))
            } else {
                // Fifteen frames per second keeps the tiny watch animation expressive without needless battery cost.
                AurotroneMascotView(
                    mood: self.mood,
                    minimumFrameInterval: 1.0 / 15.0)
            }
        }
        .frame(width: self.size, height: self.size)
        .accessibilityHidden(true)
    }
}

func watchInboxMascotMood(
    hasSnapshot: Bool,
    hasApprovals: Bool,
    hasChats: Bool) -> AurotroneMascotMood
{
    if hasApprovals { return .attentive }
    if !hasSnapshot { return .thinking }
    if !hasChats { return .sleepy }
    return .idle
}
