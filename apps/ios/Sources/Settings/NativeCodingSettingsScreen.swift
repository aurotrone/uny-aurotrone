import AurotroneChatUI
import SwiftUI

/// Settings › Coding: which pull request pills the chat shows, and where this device opens pull requests.
struct NativeCodingSettingsScreen: View {
    @AppStorage(AurotronePullRequestPillFilter.defaultsKey)
    private var pullRequestPills = AurotronePullRequestPillFilter.all
    @AppStorage(AurotronePullRequestOpenTarget.defaultsKey)
    private var openPullRequestsIn = AurotronePullRequestOpenTarget.openAuro

    var body: some View {
        Form {
            Section {
                Picker(selection: self.$pullRequestPills) {
                    Text("All").font(AurotroneType.body).tag(AurotronePullRequestPillFilter.all)
                    Text("Open and drafts").font(AurotroneType.body).tag(AurotronePullRequestPillFilter.openAndDrafts)
                    Text("None").font(AurotroneType.body).tag(AurotronePullRequestPillFilter.none)
                } label: {
                    Text("Pull request pills").font(SettingsType.label)
                }
                .settingsMenuPicker()
                .accessibilityIdentifier("coding-pull-request-pills")

                Picker(selection: self.$openPullRequestsIn) {
                    Text("Aurotrone").font(AurotroneType.body).tag(AurotronePullRequestOpenTarget.openAuro)
                    Text("GitHub").font(AurotroneType.body).tag(AurotronePullRequestOpenTarget.gitHub)
                } label: {
                    Text("Open pull requests in").font(SettingsType.label)
                }
                .settingsMenuPicker()
                .accessibilityIdentifier("coding-open-pull-requests")
            }
        }
        .navigationTitle("Coding")
    }
}
