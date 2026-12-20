import Foundation
import GRDB
import AurotroneChatUI
import XCTest
@testable import Aurotrone

final class SettingsAccountCacheTests: XCTestCase {
    func testOpeningCacheWithoutSettingsTableKeepsExistingSessions() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        _ = try AurotroneClientDatabases(directoryURL: directory)
        let cacheURL = directory.appendingPathComponent(AurotroneClientDatabases.gatewayCacheFilename)
        do {
            let oldCache = try DatabaseQueue(path: cacheURL.path)
            try oldCache.write { db in
                try db.execute(sql: """
                DROP TABLE cached_settings_accounts;
                INSERT INTO cached_sessions (gateway_id, session_key, position, updated_at, payload_json)
                VALUES ('home', 'agent:main:old', 0, 1, '{"key":"agent:main:old"}');
                """)
            }
        }

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        XCTAssertNil(try reopened.store(gatewayID: "home").settingsProfile(binding: "pair-a", profileID: nil))
        let cache = try DatabaseQueue(path: cacheURL.path)
        let savedKey = try cache.read { db in
            try String.fetchOne(db, sql: "SELECT session_key FROM cached_sessions WHERE gateway_id = 'home'")
        }
        XCTAssertEqual(savedKey, "agent:main:old")
    }

    func testRestoresOnlyTheSamePairingAndProfileUntilClearCache() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let saved = AurotroneCachedSettingsProfile(
            id: "avery", name: "Avery", detail: nil, avatarRevision: 1, avatar: Data([1]))
        let db = try AurotroneClientDatabases(directoryURL: directory)
        try await db.store(gatewayID: "home").storeSettingsProfile(saved, binding: "pair-a")
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        let home = reopened.store(gatewayID: "home")
        XCTAssertEqual(try home.settingsProfile(binding: "pair-a", profileID: "avery"), saved)
        XCTAssertEqual(try home.settingsProfile(binding: "pair-a", profileID: nil), saved)
        XCTAssertNil(try home.settingsProfile(binding: "pair-b", profileID: "avery"))
        XCTAssertNil(try home.settingsProfile(binding: "pair-a", profileID: "quinn"))
        XCTAssertNil(try reopened.store(gatewayID: "work").settingsProfile(binding: "pair-a", profileID: nil))
        let usage = try await reopened.gatewayCacheUsage()
        XCTAssertTrue(usage.hasCachedData)
        _ = try await reopened.clearGatewayCache()
        XCTAssertNil(try home.settingsProfile(binding: "pair-a", profileID: nil))
    }
}
