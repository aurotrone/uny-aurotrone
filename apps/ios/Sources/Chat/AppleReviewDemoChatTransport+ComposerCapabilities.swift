import Foundation
import AurotroneChatUI

extension LocalFixtureChatTransport {
    var supportsSlashCommandCatalog: Bool {
        ProcessInfo.processInfo.arguments.contains("--aurotrone-slash-catalog-fixture")
    }

    func listCommands(sessionKey _: String) async throws -> [AurotroneChatCommandChoice] {
        let commands = ["help", "commands", "tools", "skill", "dashboard", "status", "context", "new", "reset", "stop"]
        return commands.map { name in
            AurotroneChatCommandChoice(
                id: name,
                name: name,
                textAliases: ["/\(name)"],
                description: "Show \(name)",
                source: .command,
                acceptsArgs: true)
        } + (1...24).map { index in
            let name = "report-\(index)"
            return AurotroneChatCommandChoice(
                id: name,
                name: name,
                textAliases: ["/\(name)"],
                description: "Prepare report \(index)",
                source: .skill,
                acceptsArgs: true)
        }
    }

    var supportsComposerCapabilities: Bool {
        true
    }

    func loadComposerCapabilityCatalog(
        sessionKey _: String,
        agentID _: String?,
        isLocalDraft _: Bool) async -> AurotroneChatComposerCapabilityCatalog
    {
        let args = ProcessInfo.processInfo.arguments
        if args.contains("--aurotrone-add-slow-catalog") { try? await Task.sleep(for: .seconds(12)) }
        if args.contains("--aurotrone-add-empty-catalog") {
            return AurotroneChatComposerCapabilityCatalog(
                sessionSettingsAvailable: true, skillsAvailable: true, connectorsAvailable: true)
        }
        return AurotroneChatComposerCapabilityCatalog(
            sessionSettingsAvailable: true,
            modelMutationAvailable: ScreenshotFixtureMode.modelSignInScenario != "read-only",
            effortMutationAvailable: true,
            verboseMutationAvailable: true,
            webSearchBaseEnabled: true,
            webSearchAvailable: true,
            skills: [
                AurotroneChatComposerSkill(
                    key: "autoreview",
                    name: "Auto Review",
                    description: "Review a change before it lands.",
                    baseEnabled: true,
                    missingDependencies: false,
                    blocked: false),
                AurotroneChatComposerSkill(
                    key: "release",
                    name: "Release Aurotrone",
                    description: "Cut, check, and publish a release.",
                    baseEnabled: true,
                    missingDependencies: false,
                    blocked: false),
                AurotroneChatComposerSkill(
                    key: "disabled-fixture",
                    name: "Disabled Skill",
                    baseEnabled: false,
                    missingDependencies: false,
                    blocked: false),
            ],
            connectors: [
                AurotroneChatComposerConnector(
                    name: "GitHub",
                    baseEnabled: true,
                    tools: [
                        AurotroneChatComposerTool(
                            name: "search_code",
                            label: "Search code",
                            description: "Find code across the repositories you can read."),
                        AurotroneChatComposerTool(
                            name: "create_issue",
                            label: "Create issue",
                            description: "Open an issue with a title and a body."),
                    ],
                    status: .toolsListed),
                AurotroneChatComposerConnector(
                    name: "Linear",
                    baseEnabled: true,
                    tools: [
                        AurotroneChatComposerTool(name: "search_issues", label: "Search issues"),
                    ],
                    status: .toolsListed),
            ],
            skillsAvailable: true,
            connectorsAvailable: true,
            toolAccessAvailable: true,
            permissionMutationAvailable: true,
            toolOverrideMutationAvailable: true,
            canSelectFullPermission: true)
    }
}
