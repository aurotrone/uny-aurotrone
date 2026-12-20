import Foundation
import AurotroneChatUI
import AurotroneProtocol

@MainActor
enum MacGatewayGroupDefaults {
    static func browser(connection: AurotroneSessionMenuConnection) -> AurotroneGroupDefaultsBrowser {
        // ui/src/components/app-sidebar.ts:93–125: browse the Gateway, including remote hosts,
        // and retain the captured connection's lease for both filesystem operations.
        AurotroneGroupDefaultsBrowser(
            listDirectory: { path in
                try await JSONDecoder().decode(
                    FsListDirResult.self,
                    from: connection.request(AurotroneChatGatewayRequests.groupDefaultsDirectory(path)))
            },
            inspectRepository: { path in
                let result = try await JSONDecoder().decode(
                    WorktreesBranchesResult.self,
                    from: connection.request(AurotroneChatGatewayRequests.groupDefaultsRepository(path)))
                return result.repositorystatus ?? .unavailable
            })
    }
}
