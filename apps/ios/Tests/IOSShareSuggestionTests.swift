import Intents
import AurotroneChatUI
import AurotroneKit
import XCTest
@testable import Aurotrone

final class IOSShareSuggestionTests: XCTestCase {
    func testShareExtensionAdvertisesMessagingIntent() throws {
        let activities = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: "NSUserActivityTypes") as? [String])
        XCTAssertTrue(activities.contains("INSendMessageIntent"))
        let plugins = try XCTUnwrap(Bundle.main.builtInPlugInsURL)
        let extensionURL = try XCTUnwrap(FileManager.default.contentsOfDirectory(
            at: plugins,
            includingPropertiesForKeys: nil)
            .first { $0.lastPathComponent == "AurotroneShareExtension.appex" })
        let bundle = try XCTUnwrap(Bundle(url: extensionURL))
        let definition = try XCTUnwrap(bundle.infoDictionary?["NSExtension"] as? [String: Any])
        let attributes = try XCTUnwrap(definition["NSExtensionAttributes"] as? [String: Any])
        let rule = try XCTUnwrap(attributes["NSExtensionActivationRule"] as? [String: Any])
        XCTAssertEqual(rule["NSExtensionActivationSupportsFileWithMaxCount"] as? Int, 1)
        XCTAssertEqual(attributes["IntentsSupported"] as? [String], ["INSendMessageIntent"])
    }

    func testDonatedIntentResolvesOnlyItsGatewayAndConversation() throws {
        func config(_ gateway: String, _ key: String, access: Bool = false) -> ShareGatewayRelayConfig {
            ShareGatewayRelayConfig(
                gatewayURLString: "wss://example.invalid",
                gatewayStableID: gateway,
                token: nil,
                password: nil,
                sessionKey: "main",
                contact: .init(sessionKey: key, name: "Robin", avatar: nil),
                requiresForegroundSignIn: access)
        }
        let home = config("gateway-a", "agent:robin:home")
        let interaction = try XCTUnwrap(IOSShareSuggestion(home)).interaction()
        let intent = try XCTUnwrap(interaction.intent as? INSendMessageIntent)
        XCTAssertEqual(interaction.direction, .outgoing)
        XCTAssertEqual(intent.recipients?.first?.displayName, "Robin")
        XCTAssertNil(intent.content)
        XCTAssertEqual(IOSShareSuggestion(intent: intent, config: home)?.contact.sessionKey, "agent:robin:home")
        XCTAssertNil(IOSShareSuggestion(intent: intent, config: config("gateway-b", "agent:robin:home")))
        XCTAssertNil(IOSShareSuggestion(intent: intent, config: config("gateway-a", "agent:raven:home")))
        XCTAssertNil(IOSShareSuggestion(intent: intent, config: config("gateway-a", "agent:robin:home", access: true)))
        XCTAssertNil(IOSShareSuggestion(intent: intent, config: nil))
    }

    @MainActor
    func testShareRecentSessionsKeepNamedConversationsNewestFirst() throws {
        let json = #"""
        [
          {"key":"agent:auro:ios-old","label":"Lisbon trip","updatedAt":10},
          {"key":"agent:auro:main","updatedAt":30},
          {"key":"agent:auro:subagent:worker","label":"Worker","updatedAt":40},
          {"key":"agent:auro:ios-unnamed","updatedAt":35},
          {"key":"agent:auro:dashboard:child","label":"Child research","parentSessionKey":"agent:auro:ios-new","updatedAt":50},
          {"key":"agent:auro:ios-spawned","label":"Spawned helper","spawnedBy":"agent:auro:main","updatedAt":45},
          {"key":"agent:auro:ios-new","label":"Balcony garden","updatedAt":20}
        ]
        """#
        let entries = try JSONDecoder().decode([AurotroneChatSessionEntry].self, from: Data(json.utf8))
        let sessions = NodeAppModel.shareRecentSessions(from: entries, mainSessionKey: "main", agentID: "auro")
        XCTAssertEqual(sessions.map(\.title), ["Main chat", "Balcony garden", "Lisbon trip"])
        // Home keeps the relay's key form so the sheet shows it once.
        XCTAssertEqual(sessions.first?.sessionKey, "main")
    }

    @MainActor
    func testShareRecentSessionsOfferConversationsTitledOnlyByTheGateway() throws {
        let json = #"""
        [
          {"key":"agent:auro:ios-derived","derivedTitle":"Plan the Lisbon trip","updatedAt":20},
          {"key":"agent:auro:ios-untitled","updatedAt":30}
        ]
        """#
        let entries = try JSONDecoder().decode([AurotroneChatSessionEntry].self, from: Data(json.utf8))
        let sessions = NodeAppModel.shareRecentSessions(from: entries, mainSessionKey: "main", agentID: "auro")
        XCTAssertEqual(sessions.map(\.title), ["Plan the Lisbon trip"])
    }

    @MainActor
    func testShareDestinationsFollowRenameAndArchiveButNotActivity() throws {
        func rows(_ rows: [(key: String, label: String, archived: Bool, updatedAt: Int)]) throws
        -> [ShareRecentSession] {
            let json = rows.map { row in
                #"{"key":"\#(row.key)","label":"\#(row.label)","archived":\#(row.archived),"updatedAt":\#(row.updatedAt)}"#
            }
            let data = Data("[\(json.joined(separator: ","))]".utf8)
            let entries = try JSONDecoder().decode([AurotroneChatSessionEntry].self, from: data)
            return NodeAppModel.shareRecentSessions(from: entries, mainSessionKey: "main", agentID: "auro")
        }
        func destinations(_ sessions: [ShareRecentSession]) -> ShareRecentDestinations {
            ShareRecentDestinations(
                gatewayStableID: "gw",
                homeSessionKey: "main",
                agentID: "auro",
                agentName: "Auro",
                agentAvatar: nil,
                sessions: sessions)
        }
        let garden = (key: "agent:auro:ios-2", label: "Balcony garden", archived: false, updatedAt: 5)
        let before = try rows([("agent:auro:ios-1", "Lisbon trip", false, 10), garden])
        let renamed = try rows([("agent:auro:ios-1", "Porto trip", false, 10), garden])
        let archived = try rows([("agent:auro:ios-1", "Lisbon trip", true, 10), garden])
        let replied = try rows([("agent:auro:ios-1", "Lisbon trip", false, 99), garden])

        XCTAssertEqual(renamed.map(\.title), ["Porto trip", "Balcony garden"])
        XCTAssertEqual(archived.map(\.title), ["Balcony garden"])
        XCTAssertFalse(NodeAppModel.shareDestinationsLookAlike(destinations(before), destinations(renamed)))
        XCTAssertFalse(NodeAppModel.shareDestinationsLookAlike(destinations(before), destinations(archived)))
        // A reply only moves timestamps: no new write.
        XCTAssertTrue(NodeAppModel.shareDestinationsLookAlike(destinations(before), destinations(replied)))
    }

    @MainActor
    func testClearingTheChatCacheClearsTheShareDestinations() async {
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("share-destinations-\(UUID().uuidString)", isDirectory: true)
        let store = ShareDestinationStore(directoryURL: directory)
        store.save(ShareRecentDestinations(
            gatewayStableID: "gw",
            homeSessionKey: "main",
            agentID: "auro",
            agentName: "Auro",
            agentAvatar: nil,
            sessions: [ShareRecentSession(sessionKey: "agent:auro:ios-1", title: "Lisbon trip", updatedAtMs: 1)]))
        let appModel = NodeAppModel()
        appModel.shareDestinationStore = store

        await appModel.clearShareDestinations()

        let reader = ShareDestinationStore(directoryURL: directory)
        let recent = await reader.load(gatewayStableID: "gw")
        XCTAssertNil(recent)
    }
}
