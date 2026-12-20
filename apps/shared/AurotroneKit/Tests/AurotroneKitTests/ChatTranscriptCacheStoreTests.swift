import Foundation
import GRDB
import AurotroneKit
import os
import SQLite3
import Testing
@testable import AurotroneChatUI

private func makeDatabaseDirectory() throws -> URL {
    let directory = FileManager.default.temporaryDirectory
        .appendingPathComponent("chat-database-tests-\(UUID().uuidString)", isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    return directory
}

func cacheMessage(
    role: String,
    text: String,
    timestamp: Double,
    idempotencyKey: String? = nil) -> AurotroneChatMessage
{
    AurotroneChatMessage(
        role: role,
        content: [
            AurotroneChatMessageContent(
                type: "text",
                text: text,
                mimeType: nil,
                fileName: nil,
                content: nil),
        ],
        timestamp: timestamp,
        idempotencyKey: idempotencyKey)
}

func cacheSessionEntry(
    key: String,
    updatedAt: Double,
    agentID: String? = nil) -> AurotroneChatSessionEntry
{
    AurotroneChatSessionEntry(
        key: key,
        kind: nil,
        displayName: nil,
        agentId: agentID,
        surface: nil,
        subject: nil,
        room: nil,
        space: nil,
        updatedAt: updatedAt,
        sessionId: nil,
        systemSent: nil,
        abortedLastRun: nil,
        thinkingLevel: nil,
        verboseLevel: nil,
        inputTokens: nil,
        outputTokens: nil,
        totalTokens: nil,
        modelProvider: nil,
        model: nil,
        contextTokens: nil)
}

private func messageTexts(_ messages: [AurotroneChatMessage]) -> [String] {
    messages.map { $0.content.compactMap(\.text).joined() }
}

extension AurotroneChatSQLiteTranscriptCache {
    fileprivate func storeTestTranscript(
        sessionKey: String,
        agentID: String? = nil,
        messages: [AurotroneChatMessage]) async
    {
        await storeCanonicalTranscript(
            sessionKey: sessionKey,
            agentID: agentID,
            messages: messages,
            canonicalMessageIdempotencyKeys: Set(messages.compactMap(\.idempotencyKey)))
    }
}

private struct CacheMessageRowProbe: Sendable {
    let position: Int
    let idempotencyKey: String?
    let payloadJSON: String
}

private final class TranscriptDecodeWork: NSObject, NSCacheDelegate, Sendable {
    let counts = OSAllocatedUnfairLock(initialState: (decoded: 0, evicted: 0))

    var requiredDecodes: ClosedRange<Int> {
        self.counts.withLock { ($0.decoded - $0.evicted)...$0.decoded }
    }

    func cache(_: NSCache<AnyObject, AnyObject>, willEvictObject _: Any) {
        self.counts.withLock { $0.evicted += 1 }
    }
}

private final class OutboxReadCounter: @unchecked Sendable {
    private let lock = NSLock()
    private var reads = 0

    func record(_ sql: String) {
        let normalized = sql.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard normalized.hasPrefix("select"), normalized.contains("outbox_") else { return }
        self.lock.lock()
        self.reads += 1
        self.lock.unlock()
    }

    var count: Int {
        self.lock.lock()
        defer { self.lock.unlock() }
        return self.reads
    }
}

func outboxCommand(
    id: String = UUID().uuidString,
    sessionKey: String = "main",
    text: String,
    attachments: [AurotroneChatOutboxAttachment] = [],
    thinking: String = "off",
    createdAt: Double = Date().timeIntervalSince1970,
    status: AurotroneChatOutboxCommand.Status = .queued,
    lastError: String? = nil) -> AurotroneChatOutboxCommand
{
    AurotroneChatOutboxCommand(
        id: id,
        sessionKey: sessionKey,
        deliverySessionKey: "agent:main:main",
        routingContract: "per-sender|main|main",
        agentID: "main",
        text: text,
        attachments: attachments,
        thinking: thinking,
        createdAt: createdAt,
        status: status,
        retryCount: 0,
        lastError: lastError)
}

private func withRawDatabase(at url: URL, _ body: (OpaquePointer) throws -> Void) throws {
    var raw: OpaquePointer?
    #expect(sqlite3_open(url.path, &raw) == SQLITE_OK)
    let database = try #require(raw)
    defer { sqlite3_close_v2(database) }
    try body(database)
}

private func execute(_ database: OpaquePointer, _ sql: String) {
    #expect(sqlite3_exec(database, sql, nil, nil, nil) == SQLITE_OK)
}

private func createLegacyV2Database(
    at url: URL,
    gatewayID: String,
    commandID: String,
    text: String = "preserve me") throws
{
    try withRawDatabase(at: url) { raw in
        execute(raw, """
        CREATE TABLE outbox_commands(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_uuid TEXT NOT NULL UNIQUE,
            gateway_id TEXT NOT NULL,
            session_key TEXT NOT NULL,
            text TEXT NOT NULL,
            thinking TEXT NOT NULL,
            created_at REAL NOT NULL,
            status TEXT NOT NULL,
            retry_count INTEGER NOT NULL DEFAULT 0,
            last_error TEXT NOT NULL DEFAULT ''
        );
        INSERT INTO outbox_commands(
            client_uuid, gateway_id, session_key, text, thinking,
            created_at, status, retry_count, last_error
        ) VALUES ('\(commandID)', '\(gatewayID)', 'main', '\(text)', 'off', 1, 'queued', 2, '');
        PRAGMA user_version = 2;
        """)
    }
}

class TemporaryDatabaseTestSuite {
    let directory: URL

    required init() throws {
        self.directory = try makeDatabaseDirectory()
    }

    fileprivate init(directory: URL) {
        self.directory = directory
    }

    deinit { try? FileManager.default.removeItem(at: self.directory) }
}

class ClientDatabaseTestSuite: TemporaryDatabaseTestSuite {
    let databases: AurotroneClientDatabases
    let store: AurotroneChatSQLiteTranscriptCache

    required init() throws {
        let directory = try makeDatabaseDirectory()
        let databases: AurotroneClientDatabases
        do {
            databases = try AurotroneClientDatabases(directoryURL: directory)
        } catch {
            try? FileManager.default.removeItem(at: directory)
            throw error
        }
        self.databases = databases
        self.store = databases.store(gatewayID: "gw-a")
        super.init(directory: directory)
    }

    deinit { try? self.databases.close() }
}

private func retryExpectation(_ command: AurotroneChatOutboxCommand) -> AurotroneChatOutboxRetryExpectation {
    AurotroneChatOutboxRetryExpectation(
        attemptVersion: command.attemptVersion,
        retryCount: command.retryCount,
        lastError: command.lastError)
}

private func forgottenGatewayProbe(
    in databases: AurotroneClientDatabases,
    identity: String) async throws -> (hash: String?, gatewayID: String?, cleanupPhase: Int?)
{
    try await databases.stateQueue.read { db in
        let row = try Row.fetchOne(
            db,
            sql: "SELECT gateway_hash, gateway_id, cleanup_phase FROM forgotten_gateways WHERE gateway_hash = ?",
            arguments: [AurotroneClientDatabases.gatewayIdentityHash(identity)])
        return (row?["gateway_hash"], row?["gateway_id"], row?["cleanup_phase"])
    }
}

extension AurotroneChatSQLiteTranscriptCache {
    fileprivate func reconcileForTest(
        _ scope: AurotroneChatOutboxScope,
        previousState: AurotroneChatOutboxBranchState,
        activeLeafEntryID: String? = "leaf-b",
        branchLeafEntryIDs: Set<String> = ["leaf-b"]) async -> [AurotroneChatOutboxCommand]?
    {
        await reconcileBranchScope(
            scope,
            previousState: previousState,
            activeLeafEntryID: activeLeafEntryID,
            branchLeafEntryIDs: branchLeafEntryIDs,
            lastError: "branch changed")
    }
}

final class ChatTranscriptCacheStoreTests: ClientDatabaseTestSuite, @unchecked Sendable {
    @Test func `one installation owns exactly the named databases`() throws {
        let sqliteFiles = try FileManager.default.contentsOfDirectory(atPath: directory.path)
            .filter { $0.hasSuffix(".sqlite") }
            .sorted()
        #expect(sqliteFiles == ["client-state.sqlite", "gateway-cache.sqlite", "gateway-history-pages.sqlite"])
    }

    @Test func `full removal deletes all databases legacy files and sidecars`() async throws {
        await databases.store(gatewayID: "gw-a").storeSessions([
            cacheSessionEntry(key: "main", updatedAt: 1),
        ])
        let legacyURL = directory.appendingPathComponent("chat-cache.sqlite")
        try withRawDatabase(at: legacyURL) { raw in
            execute(raw, "PRAGMA user_version = 99;")
        }
        try Data("sidecar".utf8).write(to: URL(fileURLWithPath: legacyURL.path + "-wal"))
        try databases.close()

        try AurotroneClientDatabases.removeDatabaseFiles(in: directory)

        for filename in [
            AurotroneClientDatabases.gatewayCacheFilename,
            AurotroneClientDatabases.historyPageCacheFilename,
            AurotroneClientDatabases.clientStateFilename,
            legacyURL.lastPathComponent,
        ] {
            for suffix in ["", "-wal", "-shm", "-journal"] {
                #expect(!FileManager.default.fileExists(
                    atPath: directory.appendingPathComponent(filename).path + suffix))
            }
        }
    }

    @Test func `workspace conflict cache bounds`() {
        func cached(
            _ paths: [String],
            ref: String = "refs/aurotrone/worker-results/calendar") -> ChatWorkspaceConflict?
        {
            let message = AurotroneChatMessage(
                role: "custom",
                content: [],
                timestamp: nil,
                details: AnyCodable([
                    "paths": AnyCodable(paths.map(AnyCodable.init)),
                    "stagedResultRef": AnyCodable(ref),
                ]),
                customType: ChatWorkspaceConflict.customType)
            return ChatWorkspaceConflict(AurotroneChatSQLiteTranscriptCache.cacheableMessage(message))
        }

        let paths = (0..<256).map { "src/\($0)" }
        #expect(cached(paths)?.paths == paths)
        #expect(cached(paths + ["extra"]) == nil)
        let limit = String(repeating: "é", count: 16384)
        #expect(cached([limit])?.paths == [limit])
        #expect(cached([limit + "x"]) == nil)
        #expect(cached(["file"], ref: String(repeating: "x", count: 1025)) == nil)
    }

    @Test func `workspace conflict survives reopening SQLite`() async throws {
        let json = """
        {"role":"custom","customType":"cloud-workspace-conflict","content":"Cloud result applied.",
         "details":{"paths":["a/index.ts","b/index.ts","c","d","e"],"totalCount":8,
                    "stagedResultRef":"refs/aurotrone/worker-results/calendar","extra":"not cached"}}
        """
        let message = try JSONDecoder().decode(AurotroneChatMessage.self, from: Data(json.utf8))
        await store.storeTestTranscript(sessionKey: "main", messages: [message])
        try databases.close()

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        let messages = await reopened.store(gatewayID: "gw-a").loadTranscript(sessionKey: "main")
        let cached = try #require(messages.first)
        let conflict = try #require(ChatWorkspaceConflict(cached))
        #expect(conflict.paths == ["a/index.ts", "b/index.ts", "c", "d", "e"])
        #expect(conflict.totalCount == 8)
        #expect(conflict.stagedResultRef == "refs/aurotrone/worker-results/calendar")
        #expect(cached.details?.dictionaryValue?["extra"] == nil)
    }

    @Test func `transcript and sessions round trip as row JSON`() async throws {
        let messages = [
            cacheMessage(role: "user", text: "hello", timestamp: 1000, idempotencyKey: "run-1:user"),
            cacheMessage(role: "assistant", text: "hi", timestamp: 2000, idempotencyKey: "run-1"),
        ]

        await store.storeTestTranscript(sessionKey: "main", messages: messages)
        await store.storeSessions([cacheSessionEntry(key: "main", updatedAt: 2000)])

        #expect(await messageTexts(store.loadTranscript(sessionKey: "main")) == ["hello", "hi"])
        #expect(await store.loadSessions().map(\.key) == ["main"])
        let messageRows = try await databases.cacheQueue.read { db in
            try Row.fetchAll(db, sql: """
            SELECT position, timestamp_ms, idempotency_key, payload_json
            FROM cached_messages WHERE gateway_id = 'gw-a' ORDER BY position
            """).map { row in
                CacheMessageRowProbe(
                    position: row["position"],
                    idempotencyKey: row["idempotency_key"],
                    payloadJSON: row["payload_json"])
            }
        }
        #expect(messageRows.count == 2)
        #expect(messageRows[0].position < messageRows[1].position)
        #expect(messageRows.map(\.idempotencyKey) == ["run-1:user", "run-1"])
        #expect(messageRows[0].payloadJSON.contains("\"role\":\"user\""))
        #expect(!messageRows[0].payloadJSON.hasPrefix("["))
    }

    @Test(arguments: [
        "",
        #","senderId":42"#,
        #","senderName":[]"#,
        #","senderUsername":false"#,
        #","senderProfileAvatarUrl":{}"#,
        #","media":42"#,
        #","media":[false]"#,
        #","media":[{"url":"media://inbound/report.pdf","sizeBytes":"old"}]"#,
        #","mediaImageLayout":42"#,
        #","mediaImageLayout":{"slots":[{"kind":"inline","factIndex":"old"}]}"#,
    ])
    func `legacy transcript rows survive reopening and retain their partition`(optionalFields: String) async throws {
        await store.storeTestTranscript(
            sessionKey: "main",
            messages: [cacheMessage(role: "assistant", text: "cached reply", timestamp: 1000)])
        // Older readers ignored this optional metadata; it must not invalidate the cached row.
        let legacyPayload = """
        {"role":"assistant","content":[{"type":"text","text":"cached reply"}],"timestamp":1000,"__aurotrone":{"runId":"old-run"\(optionalFields)}}
        """
        try await databases.cacheQueue.write { db in
            try db.execute(
                sql: "UPDATE cached_messages SET payload_json = ? WHERE gateway_id = 'gw-a'",
                arguments: [legacyPayload])
        }
        try databases.close()

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        let messages = await reopened.store(gatewayID: "gw-a").loadTranscript(sessionKey: "main")
        #expect(messageTexts(messages) == ["cached reply"])
        let message = try #require(messages.first)
        #expect(message.timestamp == 1000)
        #expect(message.transcriptRunID == "old-run")
        #expect(message.model == nil)
        let counts = try await reopened.cacheQueue.read { db in
            try (
                Int.fetchOne(db, sql: "SELECT COUNT(*) FROM cached_messages WHERE gateway_id = 'gw-a'"),
                Int.fetchOne(db, sql: "SELECT COUNT(*) FROM cached_transcripts WHERE gateway_id = 'gw-a'"))
        }
        #expect(counts.0 == 1)
        #expect(counts.1 == 1)
    }

    @Test func `agent session snapshots preserve another agents offline roster`() async throws {
        await store.storeSessions([
            cacheSessionEntry(key: "global", updatedAt: 1, agentID: "agent-a"),
        ], agentID: "agent-a")
        await store.storeSessions([
            cacheSessionEntry(key: "global", updatedAt: 2, agentID: "agent-b"),
        ], agentID: "agent-b")

        #expect(await store.loadSessions(agentID: "agent-a").map(\.agentId) == ["agent-a"])
        #expect(await store.loadSessions(agentID: "agent-b").map(\.agentId) == ["agent-b"])
        try databases.close()

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        #expect(await reopened.store(gatewayID: "gw-a").loadSessions(agentID: "agent-a").map(\.agentId) == [
            "agent-a",
        ])
        #expect(await reopened.store(gatewayID: "gw-a").loadSessions(agentID: "agent-b").map(\.agentId) == [
            "agent-b",
        ])
    }

    @Test func `agent identity snapshot survives a relaunch and leaves with its gateway`() async throws {
        let auro = AurotroneChatCachedAgentIdentity(
            agentID: "main",
            rosterName: "main",
            identityName: "Auro",
            emoji: nil,
            isDefault: true,
            avatar: Data([0x89, 0x50, 0x4E, 0x47]))
        let ops = AurotroneChatCachedAgentIdentity(
            agentID: "ops",
            rosterName: "Operations",
            identityName: nil,
            emoji: "🦞",
            isDefault: false,
            avatar: nil)
        await store.storeAgentIdentities([auro, ops])
        await databases.store(gatewayID: "gw-b").storeAgentIdentities([ops])
        try databases.close()

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        #expect(reopened.store(gatewayID: "gw-a").loadAgentIdentities() == [auro, ops])

        try reopened.removeGatewayData(gatewayID: "gw-a")
        #expect(reopened.store(gatewayID: "gw-a").loadAgentIdentities().isEmpty)
        #expect(reopened.store(gatewayID: "gw-b").loadAgentIdentities() == [ops])

        _ = try await reopened.clearGatewayCache()
        #expect(reopened.store(gatewayID: "gw-b").loadAgentIdentities().isEmpty)
    }

    @Test func `agent refresh writes only changed identities and rejects duplicates atomically`() async throws {
        func agent(_ id: String, avatar: UInt8) -> AurotroneChatCachedAgentIdentity {
            AurotroneChatCachedAgentIdentity(
                agentID: id, rosterName: id, identityName: nil, emoji: nil, isDefault: false, avatar: Data([avatar]))
        }
        let first = agent("a", avatar: 1)
        let old = agent("b", avatar: 2)
        let updated = agent("b", avatar: 3)
        await store.storeAgentIdentities([first, old])
        let before = try await databases.cacheQueue.read { $0.totalChangesCount }
        await store.storeAgentIdentities([first, old])
        await store.storeAgentIdentities([first, updated])
        let after = try await databases.cacheQueue.read { $0.totalChangesCount }
        #expect(after - before == 1)
        await store.storeAgentIdentities([old, old])
        #expect(store.loadAgentIdentities() == [first, updated])
        await store.storeAgentIdentities([updated])
        #expect(store.loadAgentIdentities() == [updated])
    }

    @Test func `agent identity written by a newer build loads and ignores keys it does not know`() async throws {
        try await databases.cacheQueue.write { db in
            try db.execute(
                sql: """
                INSERT INTO cached_agent_identities(gateway_id, agent_id, position, payload_json, avatar)
                VALUES ('gw-a', 'main', 0, ?, ?)
                """,
                arguments: [
                    #"{"accentColor":"orange","emoji":"🦞","identityName":"Auro","isDefault":true,"#
                        + #""model":{"id":"future"},"rosterName":"main"}"#,
                    Data([0x89, 0x50, 0x4E, 0x47]),
                ])
        }

        #expect(store.loadAgentIdentities() == [
            AurotroneChatCachedAgentIdentity(
                agentID: "main",
                rosterName: "main",
                identityName: "Auro",
                emoji: "🦞",
                isDefault: true,
                avatar: Data([0x89, 0x50, 0x4E, 0x47])),
        ])
    }

    @Test func `agent identity written by an older build loads with missing keys defaulted`() async throws {
        try await databases.cacheQueue.write { db in
            try db.execute(sql: """
            INSERT INTO cached_agent_identities(gateway_id, agent_id, position, payload_json, avatar)
            VALUES ('gw-a', 'ops', 0, '{"rosterName":"Operations"}', NULL),
                   ('gw-a', 'bare', 1, '{}', NULL);
            """)
        }

        #expect(store.loadAgentIdentities() == [
            AurotroneChatCachedAgentIdentity(
                agentID: "ops", rosterName: "Operations", identityName: nil, emoji: nil, isDefault: false, avatar: nil),
            AurotroneChatCachedAgentIdentity(
                agentID: "bare", rosterName: nil, identityName: nil, emoji: nil, isDefault: false, avatar: nil),
        ])
    }

    @Test func `empty or rejected agent snapshot cannot erase another roster`() async {
        await store.storeSessions([
            cacheSessionEntry(key: "global", updatedAt: 1, agentID: "agent-a"),
        ], agentID: "agent-a")
        await store.storeSessions([
            cacheSessionEntry(key: "global", updatedAt: 2, agentID: "agent-b"),
        ], agentID: "agent-b")

        await store.storeSessions([
            cacheSessionEntry(key: "agent:agent-a:main", updatedAt: 3, agentID: "agent-a"),
        ], agentID: "agent-b")

        #expect(await store.loadSessions(agentID: "agent-a").map(\.agentId) == ["agent-a"])
        #expect(await store.loadSessions(agentID: "agent-b").map(\.agentId) == ["agent-b"])

        await store.storeSessions([], agentID: "agent-b")

        #expect(await store.loadSessions(agentID: "agent-a").map(\.agentId) == ["agent-a"])
        #expect(await store.loadSessions(agentID: "agent-b").isEmpty)
    }

    @Test func `agent session owner partitions remain bounded`() async throws {
        for index in 0...AurotroneChatSQLiteTranscriptCache.maxCachedSessionOwners {
            let agentID = "agent-\(index)"
            await store.storeSessions([
                cacheSessionEntry(key: "global", updatedAt: Double(index), agentID: agentID),
            ], agentID: agentID)
        }

        let counts = try await databases.cacheQueue.read { db in
            try (
                Int.fetchOne(db, sql: "SELECT COUNT(*) FROM cached_session_rosters WHERE gateway_id = 'gw-a'"),
                Int.fetchOne(db, sql: "SELECT COUNT(*) FROM cached_agent_sessions WHERE gateway_id = 'gw-a'"))
        }
        #expect(counts.0 == AurotroneChatSQLiteTranscriptCache.maxCachedSessionOwners)
        #expect(counts.1 == AurotroneChatSQLiteTranscriptCache.maxCachedSessionOwners)
    }

    @Test func `agent snapshot discards legacy roster without touching transcripts`() async throws {
        await store.storeTestTranscript(
            sessionKey: "global",
            agentID: "agent-a",
            messages: [cacheMessage(role: "assistant", text: "preserved", timestamp: 1)])
        try await databases.cacheQueue.write { db in
            try db.execute(
                sql: """
                INSERT INTO cached_sessions(gateway_id, session_key, position, updated_at, payload_json)
                VALUES ('gw-a', 'global', 0, 1, '{}')
                """)
        }

        await store.storeSessions([
            cacheSessionEntry(key: "global", updatedAt: 2, agentID: "agent-a"),
        ], agentID: "agent-a")

        #expect(try await databases.cacheQueue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM cached_sessions WHERE gateway_id = 'gw-a'")
        } == 0)
        #expect(await messageTexts(store.loadTranscript(sessionKey: "global", agentID: "agent-a")) == ["preserved"])
    }

    @Test func `cache format mismatch rebuilds without touching client state`() async throws {
        let stateIdentity = try #require(AurotroneChatSessionRoutingIdentity(
            scope: "per-sender",
            mainSessionKey: "main",
            defaultAgentID: "main"))
        await store.storeSessionRoutingIdentity(stateIdentity)
        try databases.close()
        let cacheURL = directory.appendingPathComponent("gateway-cache.sqlite")
        try withRawDatabase(at: cacheURL) { raw in
            execute(raw, "UPDATE cache_metadata SET format_version = 999 WHERE id = 1")
            execute(raw, "CREATE TABLE disposable_old_shape(value TEXT)")
        }

        let reopened = try AurotroneClientDatabases(directoryURL: directory)

        #expect(reopened.loadSessionRoutingIdentity(gatewayID: "gw-a") == stateIdentity)
        #expect(try await reopened.cacheQueue.read { db in try db.tableExists("disposable_old_shape") } == false)
        #expect(try await reopened.cacheQueue.read { db in
            try Int.fetchOne(db, sql: "SELECT format_version FROM cache_metadata WHERE id = 1")
        } == 1)
    }

    @Test func `corrupt cache rebuilds while corrupt client state is preserved`() async throws {
        let cacheDirectory = try makeDatabaseDirectory()
        defer { try? FileManager.default.removeItem(at: cacheDirectory) }
        let cacheURL = cacheDirectory.appendingPathComponent("gateway-cache.sqlite")
        try Data("not sqlite".utf8).write(to: cacheURL)
        let repaired = try AurotroneClientDatabases(directoryURL: cacheDirectory)
        #expect(try await repaired.cacheQueue.read { db in try db.tableExists("cached_messages") })

        let stateDirectory = try makeDatabaseDirectory()
        defer { try? FileManager.default.removeItem(at: stateDirectory) }
        let stateURL = stateDirectory.appendingPathComponent("client-state.sqlite")
        let bytes = Data("durable bytes must survive".utf8)
        try bytes.write(to: stateURL)
        #expect(throws: (any Error).self) {
            _ = try AurotroneClientDatabases(directoryURL: stateDirectory)
        }
        #expect(try Data(contentsOf: stateURL) == bytes)
    }

    @Test func `returning to a chat decodes only changed or evicted messages`() async throws {
        let writer = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? writer.close() }
        let other = writer.store(gatewayID: "gw-a")
        let work = TranscriptDecodeWork()
        databases.decodedTranscriptMessages.entries.delegate = work
        databases.cacheDecoder.keyDecodingStrategy = .custom { path in
            let key = path[path.count - 1]
            if path.count == 1, key.stringValue == "role" {
                work.counts.withLock { $0.decoded += 1 }
            }
            return key
        }
        let first = cacheMessage(role: "assistant", text: "first", timestamp: 1)
        let edit = cacheMessage(role: "assistant", text: "other", timestamp: 1)
        let last = cacheMessage(role: "user", text: "last", timestamp: 2, idempotencyKey: "turn:user")
        await store.storeTestTranscript(sessionKey: "a", messages: [first, last])
        await store.storeTestTranscript(sessionKey: "b", messages: [last])
        let initial = await store.loadTranscript(sessionKey: "a")
        #expect(messageTexts(initial) == ["first", "last"])
        #expect(work.requiredDecodes.contains(2))
        #expect(await messageTexts(store.loadTranscript(sessionKey: "b")) == ["last"])
        #expect(work.requiredDecodes.contains(3))
        let repeated = await store.loadTranscript(sessionKey: "a")
        #expect(messageTexts(repeated) == ["first", "last"])
        #expect(Set(initial.map(\.id)).isDisjoint(with: repeated.map(\.id)))
        #expect(work.requiredDecodes.contains(3))

        await other.storeTestTranscript(sessionKey: "a", messages: [edit, last])
        #expect(await messageTexts(store.loadTranscript(sessionKey: "a")) == ["other", "last"])
        #expect(work.requiredDecodes.contains(4))
        await other.storeTestTranscript(sessionKey: "a", messages: [first, last])
        await store.mergeCanonicalTranscriptMessage(
            sessionKey: "a", agentID: nil, message: last, canonicalMessageIdempotencyKey: "turn:user")
        #expect(work.requiredDecodes.contains(5))
        #expect(await messageTexts(store.loadTranscript(sessionKey: "a")) == ["first", "last"])
        #expect(work.requiredDecodes.contains(5))
        await other.storeTestTranscript(sessionKey: "a", messages: [])
        #expect(await store.loadTranscript(sessionKey: "a").isEmpty)
    }

    @Test func `transcripts are scoped by gateway and agent in one cache`() async {
        let storeA = databases.store(gatewayID: "gw-a")
        let storeB = databases.store(gatewayID: "gw-b")

        await storeA.storeTestTranscript(
            sessionKey: "global",
            agentID: "agent-a",
            messages: [cacheMessage(role: "user", text: "A", timestamp: 1)])
        await storeA.storeTestTranscript(
            sessionKey: "global",
            agentID: "agent-b",
            messages: [cacheMessage(role: "user", text: "B", timestamp: 2)])
        await storeB.storeTestTranscript(
            sessionKey: "global",
            agentID: "agent-a",
            messages: [cacheMessage(role: "user", text: "other gateway", timestamp: 3)])

        #expect(await messageTexts(storeA.loadTranscript(sessionKey: "global", agentID: "agent-a")) == ["A"])
        #expect(await messageTexts(storeA.loadTranscript(sessionKey: "global", agentID: "agent-b")) == ["B"])
        #expect(await messageTexts(storeB.loadTranscript(sessionKey: "global", agentID: "agent-a")) == [
            "other gateway",
        ])
        #expect(await storeA.loadTranscript(sessionKey: "global").isEmpty)
    }

    @Test func `cache bounds sessions messages and transcript partitions`() async {
        let sessions = (0..<(AurotroneChatSQLiteTranscriptCache.maxCachedSessions + 10)).map {
            cacheSessionEntry(key: "s\($0)", updatedAt: Double($0))
        }
        await store.storeSessions(sessions)
        #expect(await store.loadSessions().count == AurotroneChatSQLiteTranscriptCache.maxCachedSessions)
        #expect(await store.loadSessions().contains(where: { $0.key == "s0" }) == false)

        let messages = (0..<(AurotroneChatSQLiteTranscriptCache.maxCachedMessagesPerSession + 20)).map {
            cacheMessage(role: "user", text: "m\($0)", timestamp: Double($0))
        }
        await store.storeTestTranscript(sessionKey: "bounded", messages: messages)
        #expect(await store.loadTranscript(sessionKey: "bounded").count ==
            AurotroneChatSQLiteTranscriptCache.maxCachedMessagesPerSession)
        #expect(await messageTexts(store.loadTranscript(sessionKey: "bounded")).first == "m20")

        for index in 0...AurotroneChatSQLiteTranscriptCache.maxCachedTranscripts {
            await store.storeTestTranscript(
                sessionKey: "partition-\(index)",
                messages: [cacheMessage(role: "user", text: "p\(index)", timestamp: Double(index))])
        }
        #expect(await store.loadTranscript(sessionKey: "partition-0").isEmpty)
        #expect(await store.loadTranscript(
            sessionKey: "partition-\(AurotroneChatSQLiteTranscriptCache.maxCachedTranscripts)").isEmpty == false)

        let revisited = await store.loadTranscript(sessionKey: "partition-1")
        await store.storeTestTranscript(sessionKey: "partition-1", messages: revisited)
        await store.storeTestTranscript(
            sessionKey: "another", messages: [cacheMessage(role: "user", text: "new", timestamp: 100)])
        #expect(await messageTexts(store.loadTranscript(sessionKey: "partition-1")) == ["p1"])
        #expect(await store.loadTranscript(sessionKey: "partition-2").isEmpty)
    }

    @Test(arguments: [true, false], [false, true])
    func `transcript writes follow changed rows`(atEnd: Bool, densePositions: Bool) async throws {
        func changes() async throws -> Int {
            try await self.databases.cacheQueue.read { db in
                let count = try Int.fetchOne(db, sql: "SELECT total_changes()")
                return try #require(count)
            }
        }
        let limit = AurotroneChatSQLiteTranscriptCache.maxCachedMessagesPerSession
        var messages = (0..<limit).map { cacheMessage(role: "assistant", text: "m\($0)", timestamp: Double($0)) }
        await store.storeTestTranscript(sessionKey: "main", messages: messages)
        if densePositions {
            // Previously shipped caches used consecutive positions, with no space between neighbors.
            try await databases.cacheQueue.write { db in
                let ids = try Int64.fetchAll(db, sql: "SELECT rowid FROM cached_messages ORDER BY position")
                for (position, id) in ids.enumerated() {
                    try db.execute(
                        sql: "UPDATE cached_messages SET position = ? WHERE rowid = ?",
                        arguments: [position, id])
                }
            }
        }
        let initial = try await changes()
        await store.storeTestTranscript(sessionKey: "main", messages: messages)
        #expect(try await changes() == initial)
        messages[limit - 1].content = [.init(type: "text", text: "edited")]
        await store.storeTestTranscript(sessionKey: "main", messages: messages)
        #expect(try await changes() == initial + 1)
        let key = "ack:user"
        let time = atEnd ? Double(limit) : Double(limit) - 1.5
        let ack = cacheMessage(role: "user", text: "confirmed", timestamp: time, idempotencyKey: key)
        await store.mergeCanonicalTranscriptMessage(
            sessionKey: "main", agentID: nil, message: ack, canonicalMessageIdempotencyKey: key)
        let confirmationWrites = try await changes() - initial - 1
        let expectedWrites = densePositions && !atEnd ? 2 : 1
        #expect(confirmationWrites == expectedWrites)
        await store.mergeCanonicalTranscriptMessage(
            sessionKey: "main", agentID: nil, message: ack, canonicalMessageIdempotencyKey: key)
        #expect(try await changes() == initial + 1 + confirmationWrites)
        let storageTypes = try await databases.cacheQueue.read { db in
            try String.fetchAll(db, sql: "SELECT DISTINCT typeof(payload_json) FROM cached_messages")
        }
        #expect(storageTypes == ["text"])
        try databases.close()
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        let stored = await reopened.store(gatewayID: "gw-a").loadTranscript(sessionKey: "main")
        var expected = Array(messages.dropFirst())
        expected.insert(ack, at: atEnd ? expected.count : expected.count - 1)
        #expect(messageTexts(stored) == messageTexts(expected))
        #expect(stored.filter { $0.idempotencyKey == key }.count == 1)
    }

    @Test(arguments: [true, false])
    func `rolling transcript only writes the correction and the new tail`(atStart: Bool) async throws {
        let limit = AurotroneChatSQLiteTranscriptCache.maxCachedMessagesPerSession
        let rows = (0...limit).map { cacheMessage(role: "assistant", text: "m\($0)", timestamp: Double($0)) }
        await store.storeTestTranscript(sessionKey: "main", messages: Array(rows.dropLast()))
        let before = try await databases.cacheQueue.read { $0.totalChangesCount }
        var next = Array(rows.dropFirst())
        next[atStart ? 0 : limit - 2].content = [.init(type: "text", text: "corrected")]

        await store.storeTestTranscript(sessionKey: "main", messages: next)
        let after = try await databases.cacheQueue.read { $0.totalChangesCount }
        #expect(after - before == 2)
        #expect(await messageTexts(store.loadTranscript(sessionKey: "main")) == messageTexts(next))
    }

    @Test func `empty transcript deletes its partition`() async throws {
        await store.storeTestTranscript(
            sessionKey: "main",
            messages: [cacheMessage(role: "user", text: "old", timestamp: 1)])
        await store.storeTestTranscript(sessionKey: "main", messages: [])

        #expect(await store.loadTranscript(sessionKey: "main").isEmpty)
        #expect(try await databases.cacheQueue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM cached_transcripts")
        } == 0)
    }

    @Test func `unconfirmed rows never displace the last full canonical window`() async {
        let limit = AurotroneChatSQLiteTranscriptCache.maxCachedMessagesPerSession
        let accepted = (0..<limit).map { cacheMessage(role: "assistant", text: "m\($0)", timestamp: Double($0)) }
        let local = (0..<limit).map {
            cacheMessage(role: "user", text: "local", timestamp: Double(limit + $0), idempotencyKey: "\($0):user")
        }
        await store.storeCanonicalTranscript(
            sessionKey: "main",
            agentID: nil,
            messages: accepted + local,
            canonicalMessageIdempotencyKeys: [])
        #expect(await messageTexts(store.loadTranscript(sessionKey: "main")) == messageTexts(accepted))
    }

    @Test func `canonical cache excludes optimistic outbox rows`() async {
        #expect(await store.enqueueCommand(outboxCommand(id: "queued", text: "local")))
        let snapshot = [
            cacheMessage(role: "user", text: "local", timestamp: 1, idempotencyKey: "queued:user"),
            cacheMessage(role: "assistant", text: "canonical", timestamp: 2, idempotencyKey: "other"),
        ]

        await store.storeCanonicalTranscript(
            sessionKey: "main",
            agentID: nil,
            messages: snapshot,
            canonicalMessageIdempotencyKeys: ["other"])
        #expect(await messageTexts(store.loadTranscript(sessionKey: "main")) == ["canonical"])
        #expect(await store.loadCommands().map(\.id) == ["queued"])

        await store.storeCanonicalTranscript(
            sessionKey: "main",
            agentID: nil,
            messages: snapshot,
            canonicalMessageIdempotencyKeys: ["queued:user", "other"])
        #expect(await messageTexts(store.loadTranscript(sessionKey: "main")) == ["local", "canonical"])
    }

    @Test func `canceled optimistic row cannot reenter cache from a stale snapshot`() async {
        #expect(await store.enqueueCommand(outboxCommand(id: "canceled", text: "local")))
        let capturedBeforeCancellation = [
            cacheMessage(role: "user", text: "local", timestamp: 1, idempotencyKey: "canceled:user"),
        ]

        #expect(await store.cancelCommand(id: "canceled") == .updated)
        await store.storeCanonicalTranscript(
            sessionKey: "main",
            agentID: nil,
            messages: capturedBeforeCancellation,
            canonicalMessageIdempotencyKeys: [])

        #expect(await store.loadTranscript(sessionKey: "main").isEmpty)
    }

    @Test func `obsolete cache reads stop decoding after a canceled row`() async throws {
        struct CancelOnFirstRow: Decodable {
            init(from decoder: Decoder) throws {
                let value = try decoder.singleValueContainer().decode(Int.self)
                #expect(value == 1)
                withUnsafeCurrentTask { $0?.cancel() }
            }
        }

        let read = Task {
            try await self.databases.cacheQueue.write { db in
                try AurotroneChatSQLiteTranscriptCache.readCachedRows(
                    CancelOnFirstRow.self,
                    in: db,
                    select: "SELECT 1 AS rowid, X'31' AS payload_json UNION ALL SELECT 2, X'32'",
                    discard: "SELECT ?",
                    arguments: [],
                    context: "canceled cache read")
            }
        }
        await #expect(throws: CancellationError.self) { try await read.value }
    }

    @Test func `malformed transcript row preserves neighboring messages`() async throws {
        await store.storeTestTranscript(sessionKey: "main", messages: [
            cacheMessage(role: "assistant", text: "first", timestamp: 1),
            cacheMessage(role: "user", text: "middle", timestamp: 2),
            cacheMessage(role: "assistant", text: "last", timestamp: 3),
        ])
        try await databases.cacheQueue.write { db in
            try db.execute(sql: """
            UPDATE cached_messages SET payload_json = 'not-json'
            WHERE gateway_id = 'gw-a' AND session_key = 'main' AND timestamp_ms = 2
            """)
        }

        #expect(await messageTexts(store.loadTranscript(sessionKey: "main")) == ["first", "last"])
        #expect(try await databases.cacheQueue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM cached_messages WHERE payload_json = 'not-json'")
        } == 0)
    }

    @Test(arguments: [false, true])
    func `malformed session row preserves neighboring sessions`(sidebar: Bool) async throws {
        let rows = [
            cacheSessionEntry(key: "agent:agent-a:first", updatedAt: 3),
            cacheSessionEntry(key: "agent:agent-a:middle", updatedAt: 2),
            cacheSessionEntry(key: "agent:agent-a:last", updatedAt: 1),
        ]
        let roster = AurotroneChatSQLiteTranscriptCache.SidebarRoster(
            profileID: "profile", credentialBinding: "binding", pinKeys: [rows[0].key])
        if sidebar {
            await store.storeSidebarSessions(rows, agentID: "agent-a", roster: roster)
        } else {
            await store.storeSessions(rows, agentID: "agent-a")
        }
        await store.storeSessions([cacheSessionEntry(key: "global", updatedAt: 4)], agentID: "agent-b")
        try await databases.cacheQueue.write { db in
            try db.execute(sql: """
            UPDATE cached_agent_sessions SET payload_json = 'not-json'
            WHERE gateway_id = 'gw-a' AND agent_id = 'agent-a' AND session_key = 'agent:agent-a:middle'
            """)
        }

        let expected = [rows[0].key, rows[2].key]
        if sidebar {
            let cached = await store.loadSidebarSessions(
                agentID: "agent-a", credentialBinding: roster.credentialBinding, profileID: roster.profileID)
            #expect(cached?.rows.map(\.key) == expected)
            #expect(cached?.roster.pinKeys == roster.pinKeys)
        } else {
            #expect(await store.loadSessions(agentID: "agent-a").map(\.key) == expected)
        }
        #expect(await store.loadSessions(agentID: "agent-b").map(\.key) == ["global"])
        #expect(try await databases.cacheQueue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM cached_agent_sessions WHERE payload_json = 'not-json'")
        } == 0)
    }

    @Test(arguments: [0.0, 2.0])
    func `a late confirmation leaves existing positions intact in a partial window`(timestamp: Double) async throws {
        let first = cacheMessage(role: "assistant", text: "first", timestamp: 1)
        let last = cacheMessage(role: "assistant", text: "last", timestamp: 3)
        await store.storeTestTranscript(sessionKey: "main", messages: [first, last])
        let before = try await databases.cacheQueue.read { $0.totalChangesCount }
        let key = "ack:user"
        let ack = cacheMessage(role: "user", text: "late", timestamp: timestamp, idempotencyKey: key)
        await store.mergeCanonicalTranscriptMessage(
            sessionKey: "main", agentID: nil, message: ack, canonicalMessageIdempotencyKey: key)
        let after = try await databases.cacheQueue.read { $0.totalChangesCount }
        #expect(after - before == 1)
        let expected = timestamp == 0 ? ["late", "first", "last"] : ["first", "late", "last"]
        #expect(await messageTexts(store.loadTranscript(sessionKey: "main")) == expected)
    }

    @Test func `canonical merge preserves newer cache rows`() async {
        await store.storeTestTranscript(sessionKey: "main", messages: [
            cacheMessage(role: "assistant", text: "newer", timestamp: 2, idempotencyKey: "newer"),
        ])
        await store.mergeCanonicalTranscriptMessage(
            sessionKey: "main",
            agentID: nil,
            message: cacheMessage(role: "user", text: "confirmed", timestamp: 1, idempotencyKey: "confirmed:user"),
            canonicalMessageIdempotencyKey: "confirmed:user")
        #expect(await messageTexts(store.loadTranscript(sessionKey: "main")) == ["confirmed", "newer"])
    }

    @Test func `concurrent canonical merges do not lose messages`() async {
        await withTaskGroup(of: Void.self) { group in
            for index in 0..<20 {
                group.addTask {
                    let key = "merge-\(index)"
                    await self.store.mergeCanonicalTranscriptMessage(
                        sessionKey: "main",
                        agentID: nil,
                        message: cacheMessage(
                            role: "assistant",
                            text: key,
                            timestamp: Double(index),
                            idempotencyKey: key),
                        canonicalMessageIdempotencyKey: key)
                }
            }
        }

        #expect(await Set(messageTexts(store.loadTranscript(sessionKey: "main"))) ==
            Set((0..<20).map { "merge-\($0)" }))
    }

    @Test func `cache projection strips payloads and keeps bounded diffs`() throws {
        let oversizedDiff = "+1 " + String(repeating: "x", count: 64100)
        let activity = try JSONDecoder().decode([AurotroneAgentActivityItem].self, from: Data(
            #"[{"itemId":"live-tool","kind":"tool","phase":"start","title":"Editing"}]"#.utf8))
        let message = AurotroneChatMessage(
            role: "toolResult",
            content: [
                AurotroneChatMessageContent(
                    type: "toolCall",
                    text: "done",
                    thinkingSignature: "transient-signature",
                    mimeType: "image/jpeg",
                    fileName: "photo.jpg",
                    playback: .transcode,
                    content: AnyCodable(String(repeating: "payload", count: 1000)),
                    preview: AurotroneChatCanvasPreview(
                        kind: "canvas", surface: "assistant_message", render: "url", title: "Live preview",
                        preferredHeight: 320, url: "/__aurotrone__/canvas/live", viewId: "live", sandbox: "scripts"),
                    name: "apply_patch",
                    arguments: AnyCodable([
                        "input": AnyCodable(oversizedDiff),
                        "ignored": AnyCodable("drop"),
                    ]),
                    details: AnyCodable(["diff": AnyCodable(oversizedDiff), "ignored": AnyCodable("drop")]),
                    runId: "transient-run"),
            ],
            timestamp: 1,
            details: AnyCodable(["diff": AnyCodable(oversizedDiff), "ignored": AnyCodable("drop")]),
            provenance: AurotroneChatInputProvenance(
                kind: "internal_system",
                sourceTool: "restart-sentinel"),
            historyMarker: AurotroneChatHistoryMarker(
                kind: "compaction",
                id: "compact-cache",
                tokensBefore: 12000,
                tokensAfter: 7000),
            activity: activity)

        let cached = try #require(AurotroneChatSQLiteTranscriptCache.cacheableMessages([message]).first)
        #expect(cached.content[0].content == nil)
        #expect(cached.content[0].thinkingSignature == nil)
        #expect(cached.content[0].playback == nil)
        #expect(cached.content[0].preview == nil)
        #expect(cached.content[0].runId == nil)
        #expect(cached.activity == nil)
        #expect(Set(cached.content[0].arguments?.dictionaryValue?.keys.map(\.self) ?? []) == ["input"])
        #expect(cached.content[0].arguments?.dictionaryValue?["input"]?.stringValue?.utf16.count == 64000)
        #expect(Set(cached.details?.dictionaryValue?.keys.map(\.self) ?? []) == ["diff"])
        #expect(cached.provenance == message.provenance)
        #expect(cached.historyMarker == message.historyMarker)
    }

    @Test
    func `cache projection keeps patch input for a tool bridged over MCP`() throws {
        let message = AurotroneChatMessage(
            role: "assistant",
            content: [
                AurotroneChatMessageContent(
                    type: "toolCall", id: "patch", name: "mcp__aurotrone__apply_patch",
                    arguments: AnyCodable(["input": "*** Begin Patch\n*** End Patch", "ignored": "drop"])),
                AurotroneChatMessageContent(
                    type: "toolCall", id: "exec", name: "mcp__aurotrone__exec",
                    arguments: AnyCodable(["command": "drop"])),
            ],
            timestamp: 1)

        let cached = try #require(AurotroneChatSQLiteTranscriptCache.cacheableMessages([message]).first)
        #expect(cached.content[0].name == "mcp__aurotrone__apply_patch")
        #expect(cached.content[0].arguments == AnyCodable(["input": "*** Begin Patch\n*** End Patch"]))
        #expect(cached.content[1].arguments == nil)
    }

    @Test(arguments: ["dispatch_action", "tool_call"])
    func `cache projection preserves dispatcher IDs and only inner patch input`(dispatcher: String) throws {
        let message = AurotroneChatMessage(
            role: "assistant",
            content: [
                AurotroneChatMessageContent(
                    type: "toolCall", id: "search", name: dispatcher,
                    arguments: AnyCodable(["id": " web_search ", "args": ["query": "drop"]])),
                AurotroneChatMessageContent(
                    type: "toolUse", id: "patch", name: dispatcher,
                    arguments: AnyCodable([
                        "id": "mcp:editor:apply_patch", "ignored": "drop",
                        "args": ["input": "*** Begin Patch\n*** End Patch", "ignored": "drop"],
                    ])),
                AurotroneChatMessageContent(
                    type: "toolCall", name: "web_search", arguments: AnyCodable(["query": "drop"])),
                AurotroneChatMessageContent(
                    type: "toolCall", name: dispatcher, arguments: AnyCodable(["id": " "])),
            ],
            timestamp: 1)

        let cached = try #require(AurotroneChatSQLiteTranscriptCache.cacheableMessages([message]).first)
        #expect(cached.content[0].id == "search")
        #expect(cached.content[0].name == dispatcher)
        #expect(cached.content[0].arguments == AnyCodable(["id": "web_search"]))
        #expect(cached.content[1].arguments == AnyCodable([
            "id": "mcp:editor:apply_patch", "args": ["input": "*** Begin Patch\n*** End Patch"],
        ]))
        #expect(cached.content[2].arguments == nil)
        #expect(cached.content[3].arguments == nil)
    }

    @Test func `gateway removal deletes only that gateways cache and state`() async throws {
        let storeA = databases.store(gatewayID: "gw-a")
        let storeB = databases.store(gatewayID: "gw-b")
        await storeA.storeSessions([cacheSessionEntry(key: "a", updatedAt: 1)])
        await storeB.storeSessions([cacheSessionEntry(key: "b", updatedAt: 2)])
        #expect(await storeA.enqueueCommand(outboxCommand(id: "a", text: "A")))
        #expect(await storeB.enqueueCommand(outboxCommand(id: "b", text: "B")))

        try databases.removeGatewayData(gatewayID: "gw-a")

        #expect(await storeA.loadSessions().isEmpty)
        #expect(await storeA.loadCommands().isEmpty)
        #expect(await storeB.loadSessions().map(\.key) == ["b"])
        #expect(await storeB.loadCommands().map(\.id) == ["b"])
    }

    @Test func `staged gateway removal reconciles against the pairing registry`() async throws {
        await store.storeSessions([cacheSessionEntry(key: "main", updatedAt: 1)])
        #expect(await store.enqueueCommand(outboxCommand(id: "keep", text: "pending")))
        try databases.stageGatewayRemoval(gatewayID: "gw-a")
        #expect(await store.loadSessions().map(\.key) == ["main"])
        #expect(await store.loadCommands().map(\.id) == ["keep"])
        try databases.close()

        let registered = try AurotroneClientDatabases(
            directoryURL: directory,
            registeredGatewayIDs: ["gw-a"])
        #expect(await registered.store(gatewayID: "gw-a").loadCommands().map(\.id) == ["keep"])
        try registered.stageGatewayRemoval(gatewayID: "gw-a")
        try registered.close()

        let forgotten = try AurotroneClientDatabases(
            directoryURL: directory,
            registeredGatewayIDs: [])
        #expect(await forgotten.store(gatewayID: "gw-a").loadSessions().isEmpty)
        #expect(await forgotten.store(gatewayID: "gw-a").loadCommands().isEmpty)
        let probe = try await forgottenGatewayProbe(in: forgotten, identity: "gw-a")
        #expect(probe.hash == AurotroneClientDatabases.gatewayIdentityHash("gw-a") && probe.gatewayID == nil)
    }

    @Test func `staged gateway removal uses exact registry identifier bytes`() async throws {
        let composedGatewayID = "gateway-\u{00E9}"
        let decomposedGatewayID = "gateway-e\u{0301}"
        #expect(composedGatewayID == decomposedGatewayID)
        let store = databases.store(gatewayID: composedGatewayID)
        #expect(await store.enqueueCommand(outboxCommand(id: "remove", text: "pending")))
        try databases.stageGatewayRemoval(gatewayID: composedGatewayID)
        try databases.close()

        let recovered = try AurotroneClientDatabases(
            directoryURL: directory,
            registeredGatewayIDs: [decomposedGatewayID])

        #expect(await recovered.store(gatewayID: composedGatewayID).loadCommands().isEmpty)
        let probe = try await forgottenGatewayProbe(in: recovered, identity: composedGatewayID)
        #expect(probe.hash == AurotroneClientDatabases.gatewayIdentityHash(composedGatewayID) && probe.gatewayID == nil)
    }

    @Test func `commit started recovery finishes even while gateway remains registered`() async throws {
        await store.storeSessions([cacheSessionEntry(key: "main", updatedAt: 1)])
        #expect(await store.enqueueCommand(outboxCommand(id: "remove", text: "pending")))
        try databases.stageGatewayRemoval(gatewayID: "gw-a")
        // Simulate termination after the irreversible transaction, before cache cleanup and tombstone finalization.
        try await databases.stateQueue.write { db in
            try db.execute(
                sql: "UPDATE forgotten_gateways SET cleanup_phase = 2 WHERE gateway_id = ?",
                arguments: ["gw-a"])
            try db.execute(
                sql: "DELETE FROM outbox_commands WHERE gateway_id = ?",
                arguments: ["gw-a"])
        }
        try databases.close()

        let recovered = try AurotroneClientDatabases(
            directoryURL: directory,
            registeredGatewayIDs: ["gw-a"])
        #expect(await recovered.store(gatewayID: "gw-a").loadSessions().isEmpty)
        #expect(await recovered.store(gatewayID: "gw-a").loadCommands().isEmpty)
        let probe = try await forgottenGatewayProbe(in: recovered, identity: "gw-a")
        #expect(probe.cleanupPhase == 0)
    }

    @Test func `hash only scrub marker remains recoverable`() async throws {
        try databases.stageGatewayRemoval(gatewayID: "gw-a")
        try await databases.stateQueue.write { db in
            try db.execute(
                sql: """
                UPDATE forgotten_gateways
                SET gateway_id = NULL, cleanup_phase = 3, restore_finalized = 0
                WHERE gateway_id = ?
                """,
                arguments: ["gw-a"])
        }
        try databases.close()

        let recovered = try AurotroneClientDatabases(directoryURL: directory)
        let probe = try await forgottenGatewayProbe(in: recovered, identity: "gw-a")
        #expect(probe.cleanupPhase == 0)
    }

    @Test func `unknown registry preserves a cancelable staged removal`() async throws {
        #expect(await store.enqueueCommand(outboxCommand(id: "keep", text: "pending")))
        try databases.stageGatewayRemoval(gatewayID: "gw-a")
        try databases.close()

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        #expect(await reopened.store(gatewayID: "gw-a").loadCommands().map(\.id) == ["keep"])
        let probe = try await forgottenGatewayProbe(in: reopened, identity: "gw-a")
        #expect(probe.cleanupPhase == 1)
    }

    @Test func `pending removal marker gates writable facade recreation`() throws {
        #expect(!databases.hasPendingGatewayRemoval(gatewayID: "gw-a"))
        try databases.stageGatewayRemoval(gatewayID: "gw-a")
        #expect(databases.hasPendingGatewayRemoval(gatewayID: "gw-a"))
        try databases.cancelGatewayRemoval(gatewayID: "gw-a")
        #expect(!databases.hasPendingGatewayRemoval(gatewayID: "gw-a"))
    }

    @Test func `cancelable stage does not suppress legacy state import`() async throws {
        try databases.stageGatewayRemoval(gatewayID: "gw-a")
        let legacyURL = directory.appendingPathComponent("chat-cache.sqlite")
        try createLegacyV2Database(at: legacyURL, gatewayID: "gw-a", commandID: "restore-on-cancel")

        databases.retryLegacyImport()

        #expect(await databases.store(gatewayID: "gw-a").loadCommands().map(\.id) == ["restore-on-cancel"])
        #expect(!FileManager.default.fileExists(atPath: legacyURL.path))
    }

    @Test func `one broken pending removal does not block another gateway`() async throws {
        let store = databases.store(gatewayID: "z-good")
        await store.storeSessions([cacheSessionEntry(key: "main", updatedAt: 1)])
        #expect(await store.enqueueCommand(outboxCommand(id: "remove", text: "pending")))
        try databases.stageGatewayRemoval(gatewayID: "z-good")
        try await databases.stateQueue.write { db in
            try db.execute(
                sql: "UPDATE forgotten_gateways SET cleanup_phase = 2 WHERE gateway_id = ?",
                arguments: ["z-good"])
            try db.execute(
                sql: """
                INSERT INTO forgotten_gateways(
                    gateway_hash, gateway_id, forgotten_at, cleanup_phase, restore_finalized
                ) VALUES (?, ?, 0, 2, 0)
                """,
                arguments: [String(repeating: "0", count: 64), "a-broken"])
        }
        try databases.close()

        let recovered = try AurotroneClientDatabases(
            directoryURL: directory,
            registeredGatewayIDs: [])
        #expect(await recovered.store(gatewayID: "z-good").loadSessions().isEmpty)
        #expect(await recovered.store(gatewayID: "z-good").loadCommands().isEmpty)
        #expect(try await recovered.stateQueue.read { db in
            try Int.fetchOne(
                db,
                sql: "SELECT cleanup_phase FROM forgotten_gateways WHERE gateway_id = ?",
                arguments: ["a-broken"])
        } == 2)
    }

    @Test func `canceling a repeated forget preserves the finalized tombstone`() async throws {
        try databases.removeGatewayData(gatewayID: "gw-a")

        try databases.stageGatewayRemoval(gatewayID: "gw-a")
        try databases.cancelGatewayRemoval(gatewayID: "gw-a")

        let probe = try await forgottenGatewayProbe(in: databases, identity: "gw-a")
        #expect(probe.gatewayID == nil)
        #expect(probe.cleanupPhase == 0)

        let legacyURL = directory.appendingPathComponent("chat-cache.sqlite")
        try createLegacyV2Database(at: legacyURL, gatewayID: "gw-a", commandID: "must-not-return")
        databases.retryLegacyImport(registeredGatewayIDs: [])
        #expect(!FileManager.default.fileExists(atPath: legacyURL.path))
        #expect(await databases.store(gatewayID: "gw-a").loadCommands().isEmpty)
    }

    @Test func `gateway removal scrubs its payloads from shared database files`() async throws {
        let storeA = databases.store(gatewayID: "gw-a")
        let storeB = databases.store(gatewayID: "gw-b")
        let sensitiveText = "forgotten-sensitive-\(UUID().uuidString)"
        let sensitiveBytes = Data(sensitiveText.utf8)
        let attachment = AurotroneChatOutboxAttachment(
            type: "file",
            mimeType: "application/octet-stream",
            fileName: "secret.bin",
            data: sensitiveBytes)
        await storeA.storeTestTranscript(
            sessionKey: "main",
            messages: [cacheMessage(role: "user", text: sensitiveText, timestamp: 1)])
        #expect(await storeA.enqueueCommand(outboxCommand(
            id: "sensitive",
            text: sensitiveText,
            attachments: [attachment])))
        try await databases.watchMessages.importLegacy(.init(messages: [
            .init(id: "watch-sensitive", gatewayStableID: "gw-a", text: sensitiveText, submittedAtMs: nil),
        ], recentMessageIDs: []), nowMs: Int64(Date().timeIntervalSince1970 * 1000))
        await storeA.saveComposerDraftText(key: "agent:main:main", text: sensitiveText, revision: 1)
        await storeB.storeSessions([cacheSessionEntry(key: "keep", updatedAt: 1)])

        try databases.removeGatewayData(gatewayID: "gw-a")
        try databases.close()

        let files = try FileManager.default.contentsOfDirectory(
            at: directory,
            includingPropertiesForKeys: nil)
        for file in files where file.lastPathComponent.contains(".sqlite") {
            #expect(try Data(contentsOf: file).range(of: sensitiveBytes) == nil)
        }
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        #expect(await reopened.store(gatewayID: "gw-b").loadSessions().map(\.key) == ["keep"])
    }

    @Test func `routing identity survives a cold container reopen`() async throws {
        let identity = try #require(AurotroneChatSessionRoutingIdentity(
            scope: " Per-Sender ",
            mainSessionKey: " Work ",
            defaultAgentID: " Main "))
        await databases.store(gatewayID: "gw-a").storeSessionRoutingIdentity(identity)
        try databases.close()

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        #expect(reopened.loadSessionRoutingIdentity(gatewayID: "gw-a") == identity)
        #expect(identity.contract == "per-sender|work|main")
        #expect(try await reopened.stateQueue.read { db in
            try String.fetchAll(db, sql: "SELECT identifier FROM grdb_migrations")
        } == [
            "client-state-v1",
            "client-state-branch-ownership-v2",
            "client-state-branch-revision-v3",
            "client-state-agent-id-v4",
            "client-state-outbox-attempt-scope-v5",
            "client-state-outbox-attachment-rekey-v6",
            "client-state-outbox-settings-expectation-v7",
            "client-state-outbox-settings-claim-v8",
            "client-state-watch-message-journal-v9",
            "client-state-watch-message-legacy-receipts-v1",
            "client-state-outbox-queue-mode-v10",
            "client-state-composer-drafts-v11",
            "client-state-outbox-reply-v12",
        ])
    }
}

final class ClientDatabaseLegacyImportTests: TemporaryDatabaseTestSuite, @unchecked Sendable {
    @Test func `v9 outbox upgrade preserves drafts attachments routing and FIFO`() async throws {
        let stateURL = directory.appendingPathComponent(AurotroneClientDatabases.clientStateFilename)
        let legacy = try DatabaseQueue(path: stateURL.path)
        var migrator = DatabaseMigrator()
        AurotroneClientDatabases.registerClientStateMigrationsV1ThroughV5(&migrator)
        AurotroneClientDatabases.registerClientStateMigrationsV6ThroughV8(&migrator)
        AurotroneClientDatabases.registerWatchMessageJournalMigration(&migrator)
        try migrator.migrate(legacy)
        let now = Date().timeIntervalSince1970
        let bytes = Data("legacy image bytes".utf8)
        let expectation = AurotroneChatSessionSettingsExpectation(permissionMode: .guarded, toolOverrides: nil)
        let encodedSettings = try JSONEncoder().encode(expectation)
        let settings = try #require(String(data: encodedSettings, encoding: .utf8))
        try await legacy.write { db in
            try db.execute(sql: """
            INSERT INTO outbox_branch_scopes(gateway_id, session_key, agent_id)
            VALUES ('gw-a', 'main', 'main');
            """)
            for id in ["legacy-text", "legacy-image"] {
                try db.execute(sql: """
                INSERT INTO outbox_commands(
                    gateway_id, client_uuid, session_key, delivery_session_key,
                    routing_contract, agent_id, text, thinking, expected_settings_json,
                    created_at, status, attachment_bytes
                ) VALUES ('gw-a', ?, 'main', 'agent:main:main', 'per-sender|main|main',
                    'main', ?, 'off', ?, ?, 'queued', ?)
                """, arguments: [id, id, settings, now, id == "legacy-image" ? bytes.count : 0])
            }
            try db.execute(sql: """
            INSERT INTO outbox_attachments(
                gateway_id, command_id, position, type, mime_type, file_name, payload
            ) VALUES ('gw-a', 'legacy-image', 0, 'image', 'image/png', 'legacy.png', ?)
            """, arguments: [bytes])
        }
        try legacy.close()

        let upgraded = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? upgraded.close() }
        let store = upgraded.store(gatewayID: "gw-a")
        let commands = await store.loadCommands()
        #expect(commands.map(\.id) == ["legacy-text", "legacy-image"])
        #expect(commands.allSatisfy { $0.queueMode == nil && $0.expectedSessionSettings == expectation })
        #expect(commands.allSatisfy {
            $0.text == $0.id && $0.deliverySessionKey == "agent:main:main" &&
                $0.routingContract == "per-sender|main|main" && $0.agentID == "main"
        })
        let attachment = try #require(commands.last?.attachments.first)
        #expect(attachment.data == bytes && attachment.fileName == "legacy.png" && attachment.mimeType == "image/png")
        let claimed = try #require(await store.claimNextCommand())
        #expect(claimed.id == "legacy-text" && claimed.queueMode == nil)
    }

    @Test func `v10 upgrade adds composer drafts and preserves queued commands`() async throws {
        let stateURL = directory.appendingPathComponent(AurotroneClientDatabases.clientStateFilename)
        let legacy = try DatabaseQueue(path: stateURL.path)
        var migrator = DatabaseMigrator()
        AurotroneClientDatabases.registerClientStateMigrationsV1ThroughV5(&migrator)
        AurotroneClientDatabases.registerClientStateMigrationsV6ThroughV8(&migrator)
        AurotroneClientDatabases.registerWatchMessageJournalMigration(&migrator)
        AurotroneClientDatabases.registerOutboxQueueModeMigration(&migrator)
        try migrator.migrate(legacy)
        let bytes = Data("v10 attachment".utf8)
        try await legacy.write { db in
            try db.execute(sql: """
            INSERT INTO outbox_commands(
                gateway_id, client_uuid, session_key, delivery_session_key, routing_contract,
                agent_id, text, thinking, created_at, status, attachment_bytes, queue_mode
            ) VALUES ('gw-a', 'v10-steer', 'main', 'agent:main:main', 'per-sender|main|main',
                'main', 'keep me', 'off', ?, 'queued', ?, 'steer')
            """, arguments: [Date().timeIntervalSince1970, bytes.count])
            try db.execute(sql: """
            INSERT INTO outbox_attachments(
                gateway_id, command_id, position, type, mime_type, file_name, payload
            ) VALUES ('gw-a', 'v10-steer', 0, 'file', 'text/plain', 'note.txt', ?)
            """, arguments: [bytes])
        }
        try legacy.close()

        let upgraded = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? upgraded.close() }
        let command = try #require(await upgraded.store(gatewayID: "gw-a").loadCommands().first)
        #expect(command.id == "v10-steer" && command.text == "keep me" && command.queueMode == .steer)
        #expect(command.attachments.map(\.data) == [bytes])
        let draftTables = try await upgraded.stateQueue.read { db in
            try ["composer_drafts", "composer_draft_attachments"].filter { try db.tableExists($0) }
        }
        #expect(draftTables == ["composer_drafts", "composer_draft_attachments"])
    }

    @Test func `v11 upgrade keeps queued quoted replies and composer drafts`() async throws {
        let stateURL = directory.appendingPathComponent(AurotroneClientDatabases.clientStateFilename)
        let legacy = try DatabaseQueue(path: stateURL.path)
        var migrator = DatabaseMigrator()
        AurotroneClientDatabases.registerClientStateMigrationsV1ThroughV5(&migrator)
        AurotroneClientDatabases.registerClientStateMigrationsV6ThroughV8(&migrator)
        AurotroneClientDatabases.registerWatchMessageJournalMigration(&migrator)
        AurotroneClientDatabases.registerOutboxQueueModeMigration(&migrator)
        AurotroneClientDatabases.registerComposerDraftsMigration(&migrator)
        try migrator.migrate(legacy)
        let quoted = "> **main:** 1. Seed\n\nI will start today."
        try await legacy.write { db in
            try db.execute(sql: """
            INSERT INTO outbox_commands(
                gateway_id, client_uuid, session_key, delivery_session_key, routing_contract,
                agent_id, text, thinking, created_at, status, queue_mode
            ) VALUES ('gw-a', 'v11-reply', 'main', 'agent:main:main', 'per-sender|main|main',
                'main', ?, 'off', ?, 'queued', 'followup')
            """, arguments: [quoted, Date().timeIntervalSince1970])
            try db.execute(sql: """
            INSERT INTO composer_drafts(gateway_id, draft_key, text, revision, updated_at)
            VALUES ('gw-a', 'agent:main:main', 'half typed', 3, 1)
            """)
        }
        try legacy.close()

        let upgraded = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? upgraded.close() }
        let store = upgraded.store(gatewayID: "gw-a")
        let command = try #require(await store.loadCommands().first)
        #expect(command.text == quoted && command.queueMode == .followup && command.replyToId == nil)
        #expect(await store.loadComposerDraft(key: "agent:main:main")?.text == "half typed")
    }

    @Test func `legacy v1 cache is discarded`() async throws {
        let legacyURL = directory.appendingPathComponent("chat-cache.sqlite")
        try withRawDatabase(at: legacyURL) { raw in
            execute(raw, """
            CREATE TABLE cached_sessions(
                gateway_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at REAL NOT NULL
            );
            PRAGMA user_version = 1;
            """)
        }

        let databases = try AurotroneClientDatabases(directoryURL: directory)

        #expect(!FileManager.default.fileExists(atPath: legacyURL.path))
        #expect(try await databases.stateQueue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM outbox_commands")
        } == 0)
    }

    @Test func `legacy v2 outbox imports parked into client state`() async throws {
        let legacyURL = directory.appendingPathComponent(
            String(repeating: "a", count: 64) + ".sqlite")
        try createLegacyV2Database(at: legacyURL, gatewayID: "gw-a", commandID: "legacy-v2")

        let databases = try AurotroneClientDatabases(directoryURL: directory)
        let commands = await databases.store(gatewayID: "gw-a").loadCommands()

        #expect(!FileManager.default.fileExists(atPath: legacyURL.path))
        #expect(commands.map(\.id) == ["legacy-v2"])
        #expect(commands.map(\.text) == ["preserve me"])
        #expect(commands.map(\.status) == [.failed])
        #expect(commands.map(\.lastError) == [AurotroneChatSQLiteTranscriptCache.outboxUnknownTargetError])
        #expect(commands.map(\.routingContract) == [nil])
    }

    @Test func `foreground retry imports a legacy database discovered after startup`() async throws {
        let databases = try AurotroneClientDatabases(directoryURL: directory)
        let legacyURL = directory.appendingPathComponent("chat-cache.sqlite")
        try createLegacyV2Database(at: legacyURL, gatewayID: "gw-a", commandID: "late-legacy")

        databases.retryLegacyImport()

        #expect(!FileManager.default.fileExists(atPath: legacyURL.path))
        #expect(await databases.store(gatewayID: "gw-a").loadCommands().map(\.id) == ["late-legacy"])
    }

    @Test func `forgotten gateway is never resurrected by a late legacy import`() async throws {
        let databases = try AurotroneClientDatabases(directoryURL: directory)
        try databases.removeGatewayData(gatewayID: "gw-forgotten")
        let legacyURL = directory.appendingPathComponent("chat-cache.sqlite")
        try createLegacyV2Database(
            at: legacyURL,
            gatewayID: "gw-forgotten",
            commandID: "must-not-return")

        databases.retryLegacyImport(registeredGatewayIDs: [])

        #expect(!FileManager.default.fileExists(atPath: legacyURL.path))
        let store = databases.store(gatewayID: "gw-forgotten")
        #expect(await store.loadCommands().isEmpty)
        let probe = try await forgottenGatewayProbe(in: databases, identity: "gw-forgotten")
        #expect(probe.cleanupPhase == 0)

        #expect(await store.enqueueCommand(outboxCommand(id: "after-repair", text: "new pairing")))
        databases.retryLegacyImport()
        #expect(await store.loadCommands().map(\.id) == ["after-repair"])
    }

    @Test func `forget removes an unreadable per gateway legacy database and sidecars`() throws {
        let databaseDirectory = directory.appendingPathComponent("databases", isDirectory: true)
        let legacyDirectory = directory.appendingPathComponent("chat-cache", isDirectory: true)
        try FileManager.default.createDirectory(at: legacyDirectory, withIntermediateDirectories: true)
        let gatewayID = "manual|forgotten-secret.example|443"
        let legacyURL = AurotroneClientDatabases.legacyPerGatewayDatabaseURL(
            gatewayID: gatewayID,
            directoryURL: legacyDirectory)
        try withRawDatabase(at: legacyURL) { raw in
            execute(raw, "PRAGMA user_version = 99;")
        }
        for suffix in ["-wal", "-shm", "-journal"] {
            try Data("legacy-sensitive-bytes".utf8).write(to: URL(fileURLWithPath: legacyURL.path + suffix))
        }
        let databases = try AurotroneClientDatabases(
            directoryURL: databaseDirectory,
            legacyDirectoryURLs: [legacyDirectory])
        #expect(FileManager.default.fileExists(atPath: legacyURL.path))

        try databases.removeGatewayData(gatewayID: gatewayID)

        for suffix in ["", "-wal", "-shm", "-journal"] {
            #expect(!FileManager.default.fileExists(atPath: legacyURL.path + suffix))
        }
        #expect(try databases.stateQueue.read { db in
            try String.fetchOne(
                db,
                sql: "SELECT gateway_hash FROM forgotten_gateways WHERE gateway_id IS NULL")
        } == AurotroneClientDatabases.gatewayIdentityHash(gatewayID))
        try databases.close()
        for suffix in ["", "-wal", "-shm"] {
            let url = URL(fileURLWithPath: databaseDirectory
                .appendingPathComponent(AurotroneClientDatabases.clientStateFilename).path + suffix)
            if FileManager.default.fileExists(atPath: url.path) {
                #expect(try Data(contentsOf: url).range(of: Data(gatewayID.utf8)) == nil)
            }
        }
    }

    @Test func `legacy import accepts only gateways in the pairing registry`() async throws {
        let keptURL = AurotroneClientDatabases.legacyPerGatewayDatabaseURL(
            gatewayID: "gw-kept",
            directoryURL: directory)
        let orphanedURL = AurotroneClientDatabases.legacyPerGatewayDatabaseURL(
            gatewayID: "gw-orphaned",
            directoryURL: directory)
        try createLegacyV2Database(at: keptURL, gatewayID: "gw-kept", commandID: "kept")
        try createLegacyV2Database(at: orphanedURL, gatewayID: "gw-orphaned", commandID: "orphaned")

        let databases = try AurotroneClientDatabases(
            directoryURL: directory,
            registeredGatewayIDs: ["gw-kept"])

        #expect(await databases.store(gatewayID: "gw-kept").loadCommands().map(\.id) == ["kept"])
        #expect(await databases.store(gatewayID: "gw-orphaned").loadCommands().isEmpty)
        #expect(!FileManager.default.fileExists(atPath: keptURL.path))
        #expect(FileManager.default.fileExists(atPath: orphanedURL.path))
    }

    @Test func `legacy import uses exact registry identifier bytes`() async throws {
        let composedGatewayID = "gateway-\u{00E9}"
        let decomposedGatewayID = "gateway-e\u{0301}"
        #expect(composedGatewayID == decomposedGatewayID)
        let legacyURL = AurotroneClientDatabases.legacyPerGatewayDatabaseURL(
            gatewayID: composedGatewayID,
            directoryURL: directory)
        try createLegacyV2Database(
            at: legacyURL,
            gatewayID: composedGatewayID,
            commandID: "unowned")

        let databases = try AurotroneClientDatabases(
            directoryURL: directory,
            registeredGatewayIDs: [decomposedGatewayID])

        #expect(await databases.store(gatewayID: composedGatewayID).loadCommands().isEmpty)
        #expect(FileManager.default.fileExists(atPath: legacyURL.path))
    }

    @Test func `preserved shared legacy database blocks targeted forget`() async throws {
        let databaseDirectory = directory.appendingPathComponent("databases", isDirectory: true)
        let legacyDirectory = directory.appendingPathComponent("legacy", isDirectory: true)
        try FileManager.default.createDirectory(at: legacyDirectory, withIntermediateDirectories: true)
        let legacyURL = legacyDirectory.appendingPathComponent("chat-cache.sqlite")
        try withRawDatabase(at: legacyURL) { raw in
            execute(raw, "PRAGMA user_version = 99;")
        }
        let databases = try AurotroneClientDatabases(
            directoryURL: databaseDirectory,
            legacyDirectoryURLs: [legacyDirectory])
        let store = databases.store(gatewayID: "gw-a")
        #expect(await store.enqueueCommand(outboxCommand(id: "keep", text: "not forgotten")))

        #expect(throws: (any Error).self) {
            try databases.removeGatewayData(gatewayID: "gw-a")
        }

        #expect(FileManager.default.fileExists(atPath: legacyURL.path))
        #expect(await store.loadCommands().map(\.id) == ["keep"])
    }

    @Test func `legacy v6 imports attachments and routing identity`() async throws {
        let legacyURL = directory.appendingPathComponent("chat-cache.sqlite")
        let attachment = AurotroneChatOutboxAttachment(
            type: "image",
            mimeType: "image/jpeg",
            fileName: "photo.jpg",
            data: Data([1, 2, 3]),
            durationSeconds: nil)
        let attachmentsJSON = try #require(String(
            data: JSONEncoder().encode([attachment]),
            encoding: .utf8))
        try withRawDatabase(at: legacyURL) { raw in
            execute(raw, """
            CREATE TABLE outbox_commands(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_uuid TEXT NOT NULL UNIQUE,
                gateway_id TEXT NOT NULL,
                session_key TEXT NOT NULL,
                delivery_session_key TEXT NOT NULL DEFAULT '',
                routing_contract TEXT NOT NULL DEFAULT '',
                agent_id TEXT NOT NULL DEFAULT '',
                text TEXT NOT NULL,
                attachments TEXT NOT NULL DEFAULT '[]',
                attachment_bytes INTEGER NOT NULL DEFAULT 0,
                thinking TEXT NOT NULL DEFAULT '',
                created_at REAL NOT NULL,
                status TEXT NOT NULL,
                retry_count INTEGER NOT NULL DEFAULT 0,
                last_error TEXT NOT NULL DEFAULT ''
            );
            CREATE TABLE gateway_routing_identity(
                gateway_id TEXT PRIMARY KEY,
                scope TEXT NOT NULL,
                main_session_key TEXT NOT NULL,
                default_agent_id TEXT NOT NULL,
                updated_at REAL NOT NULL
            );
            """)
            var statement: OpaquePointer?
            #expect(sqlite3_prepare_v2(raw, """
            INSERT INTO outbox_commands(
                client_uuid, gateway_id, session_key, delivery_session_key,
                routing_contract, agent_id, text, attachments, attachment_bytes,
                thinking, created_at, status, retry_count, last_error
            ) VALUES (?, 'gw-a', 'main', 'agent:main:main',
                'per-sender|main|main', 'main', 'with image', ?, 3,
                'off', 1, 'queued', 0, '')
            """, -1, &statement, nil) == SQLITE_OK)
            let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
            sqlite3_bind_text(statement, 1, "legacy-v6", -1, transient)
            sqlite3_bind_text(statement, 2, attachmentsJSON, -1, transient)
            #expect(sqlite3_step(statement) == SQLITE_DONE)
            sqlite3_finalize(statement)
            execute(raw, """
            INSERT INTO gateway_routing_identity(
                gateway_id, scope, main_session_key, default_agent_id, updated_at
            ) VALUES ('gw-a', 'per-sender', 'main', 'main', 10);
            PRAGMA user_version = 6;
            """)
        }

        let databases = try AurotroneClientDatabases(directoryURL: directory)
        let command = try #require(await databases.store(gatewayID: "gw-a").loadCommands().first)

        #expect(command.id == "legacy-v6")
        #expect(command.attachments == [attachment])
        #expect(databases.loadSessionRoutingIdentity(gatewayID: "gw-a")?.contract == "per-sender|main|main")
        #expect(!FileManager.default.fileExists(atPath: legacyURL.path))
    }

    @Test func `unknown or corrupt legacy files remain untouched`() async throws {
        let unknownURL = directory.appendingPathComponent("chat-cache.sqlite")
        try withRawDatabase(at: unknownURL) { raw in
            execute(raw, "PRAGMA user_version = 999")
        }
        _ = try AurotroneClientDatabases(directoryURL: directory)
        #expect(FileManager.default.fileExists(atPath: unknownURL.path))

        let corruptDirectory = try makeDatabaseDirectory()
        defer { try? FileManager.default.removeItem(at: corruptDirectory) }
        let corruptURL = corruptDirectory.appendingPathComponent("chat-cache.sqlite")
        let bytes = Data("unknown durable format".utf8)
        try bytes.write(to: corruptURL)
        let databases = try AurotroneClientDatabases(directoryURL: corruptDirectory)
        #expect(try Data(contentsOf: corruptURL) == bytes)
        #expect(try await databases.stateQueue.read { db in try db.tableExists("outbox_commands") })
    }
}

final class ChatCommandOutboxStoreTests: ClientDatabaseTestSuite, @unchecked Sendable {
    @Test(arguments: [nil, .steer, .followup] as [AurotroneChatQueueMode?])
    func `queue mode survives claim and retry`(mode: AurotroneChatQueueMode?) async throws {
        #expect(await store.enqueueCommand(AurotroneChatOutboxCommand(
            id: "mode-choice", sessionKey: "main", text: "Preserve the choice.",
            thinking: "off", queueMode: mode, createdAt: Date().timeIntervalSince1970,
            status: .queued, retryCount: 0, lastError: nil)))
        let claimed = try #require(await store.claimNextCommand())
        #expect(claimed.queueMode == mode)
        #expect(await store.markCommandQueued(
            id: claimed.id, attemptVersion: claimed.attemptVersion, retryCount: 1, lastError: nil) == .updated)
        let secondClaim = try #require(await store.claimNextCommand())
        #expect(secondClaim.queueMode == mode)
        #expect(await store.markCommandFailedIfPresent(
            id: secondClaim.id, attemptVersion: secondClaim.attemptVersion,
            retryCount: 1, lastError: "rejected") == .updated)
        let failed = try #require(await store.loadCommands().first)
        #expect(await store.markCommandRetriedIfPresent(
            id: failed.id, expectation: retryExpectation(failed), agentID: "main",
            deliverySessionKey: "agent:main:main", routingContract: "per-sender|main|main",
            expectedSessionSettings: .init(permissionMode: nil, toolOverrides: nil),
            replacementID: nil) == .updated)
        let retriedClaim = try #require(await store.claimNextCommand())
        #expect(retriedClaim.queueMode == mode)
    }

    @Test(arguments: [AurotroneChatQueueMode.steer, .followup])
    func `older clients cannot claim or retry an explicit queue mode`(mode: AurotroneChatQueueMode) async throws {
        #expect(await store.enqueueCommand(AurotroneChatOutboxCommand(
            id: "explicit-mode", sessionKey: "main", text: "Keep this choice.",
            thinking: "off", queueMode: mode, createdAt: Date().timeIntervalSince1970,
            status: .queued, retryCount: 0, lastError: nil)))
        try databases.close()
        let stateURL = directory.appendingPathComponent("client-state.sqlite")
        try withRawDatabase(at: stateURL) { raw in
            execute(raw, """
            UPDATE outbox_commands
            SET status = 'sending', settings_retry_authorization = COALESCE(settings_retry_authorization, 0) + 1
            WHERE client_uuid = 'explicit-mode';
            """)
            let result = sqlite3_exec(raw, """
            UPDATE outbox_commands
            SET status = 'queued', settings_retry_authorization = COALESCE(settings_retry_authorization, 0) + 1
            WHERE client_uuid = 'explicit-mode';
            """, nil, nil, nil)
            #expect(result == SQLITE_CONSTRAINT)
        }
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        let command = try #require(await reopened.store(gatewayID: "gw-a").loadCommands().first)
        #expect(command.status == .failed && command.queueMode == mode)
        #expect(command.lastError == AurotroneChatSQLiteTranscriptCache.outboxQueueModeUpgradeRequiredError)
    }

    @Test func `session settings expectation survives a cold outbox reopen`() async throws {
        let expectation = AurotroneChatSessionSettingsExpectation(
            permissionMode: .guarded,
            toolOverrides: AurotroneChatSessionToolOverrides(
                webSearch: false,
                mcpToolsDeny: ["github": ["delete_issue"]]))
        #expect(await store.enqueueCommand(AurotroneChatOutboxCommand(
            id: "settings-bound",
            sessionKey: "main",
            deliverySessionKey: "agent:main:main",
            routingContract: "per-sender|main|main",
            agentID: "main",
            text: "safe replay",
            thinking: "off",
            expectedSessionSettings: expectation,
            createdAt: Date().timeIntervalSince1970,
            status: .queued,
            retryCount: 0,
            lastError: nil)))
        try databases.close()

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        #expect(await reopened.store(gatewayID: "gw-a").loadCommands().first?.expectedSessionSettings == expectation)
    }

    @Test func `legacy null settings row cannot claim or retry without current client authorization`() async throws {
        try databases.close()
        let stateURL = directory.appendingPathComponent("client-state.sqlite")
        try withRawDatabase(at: stateURL) { raw in
            execute(raw, """
            INSERT INTO outbox_commands(
                gateway_id, client_uuid, session_key, delivery_session_key,
                routing_contract, agent_id, text, thinking, created_at, status
            ) VALUES (
                'gw-a', 'legacy-null-settings', 'main', 'agent:main:main',
                'per-sender|main|main', 'main', 'legacy replay', 'off', 1, 'queued'
            );
            UPDATE outbox_commands
            SET status = 'sending'
            WHERE client_uuid = 'legacy-null-settings';
            """)
        }

        let claimed = try AurotroneClientDatabases(directoryURL: directory)
        let claimedCommand = try #require(await claimed.store(gatewayID: "gw-a").loadCommands().first)
        #expect(claimedCommand.status == .failed)
        #expect(claimedCommand.lastError == AurotroneChatSQLiteTranscriptCache.outboxSettingsUpgradeRequiredError)
        #expect(claimedCommand.expectedSessionSettings == nil)
        try claimed.close()

        try withRawDatabase(at: stateURL) { raw in
            let result = sqlite3_exec(
                raw,
                """
                UPDATE outbox_commands
                SET status = 'queued'
                WHERE client_uuid = 'legacy-null-settings';
                """,
                nil,
                nil,
                nil)
            #expect(result == SQLITE_CONSTRAINT)
        }

        let retried = try AurotroneClientDatabases(directoryURL: directory)
        let retriedCommand = try #require(await retried.store(gatewayID: "gw-a").loadCommands().first)
        #expect(retriedCommand.status == .failed)
        #expect(retriedCommand.expectedSessionSettings == nil)
    }

    @Test func `pre v7 upgrade reopens and fences a settings bound retry`() async throws {
        try databases.close()
        let stateURL = directory.appendingPathComponent("client-state.sqlite")
        try withRawDatabase(at: stateURL) { raw in
            execute(raw, """
            DROP TRIGGER outbox_settings_claim_guard;
            DROP TRIGGER outbox_settings_retry_guard;
            ALTER TABLE outbox_commands DROP COLUMN settings_retry_authorization;
            ALTER TABLE outbox_commands DROP COLUMN expected_settings_json;
            DELETE FROM grdb_migrations WHERE identifier IN (
                'client-state-outbox-settings-expectation-v7',
                'client-state-outbox-settings-claim-v8'
            );
            INSERT INTO outbox_commands(
                gateway_id, client_uuid, session_key, delivery_session_key,
                routing_contract, agent_id, text, thinking, created_at, status
            ) VALUES (
                'gw-a', 'pre-v7-preserved', 'main', 'agent:main:main',
                'per-sender|main|main', 'main', 'preserve across upgrade', 'off', 1, 'queued'
            );
            """)
        }

        let upgraded = try AurotroneClientDatabases(directoryURL: directory)
        let upgradedStore = upgraded.store(gatewayID: "gw-a")
        let preserved = try #require(await upgradedStore.loadCommands().first(where: {
            $0.id == "pre-v7-preserved"
        }))
        #expect(preserved.text == "preserve across upgrade")
        #expect(preserved.expectedSessionSettings == nil)
        let expectation = AurotroneChatSessionSettingsExpectation(
            permissionMode: .readOnly,
            toolOverrides: AurotroneChatSessionToolOverrides(webSearch: false))
        #expect(await upgradedStore.enqueueCommand(AurotroneChatOutboxCommand(
            id: "legacy-writer-settings",
            sessionKey: "main",
            deliverySessionKey: "agent:main:main",
            routingContract: "per-sender|main|main",
            agentID: "main",
            text: "preserve authority",
            thinking: "off",
            expectedSessionSettings: expectation,
            createdAt: Date().timeIntervalSince1970,
            status: .queued,
            retryCount: 0,
            lastError: nil)))
        try upgraded.close()

        try withRawDatabase(at: stateURL) { raw in
            execute(raw, """
            UPDATE outbox_commands
            SET status = 'sending'
            WHERE client_uuid = 'legacy-writer-settings';
            """)
        }

        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        let reopenedStore = reopened.store(gatewayID: "gw-a")
        let failed = try #require(await reopenedStore.loadCommands().first(where: {
            $0.id == "legacy-writer-settings"
        }))
        #expect(failed.status == .failed)
        #expect(failed.lastError == AurotroneChatSQLiteTranscriptCache.outboxSettingsUpgradeRequiredError)
        #expect(failed.expectedSessionSettings == expectation)
        #expect(await reopenedStore.markCommandRetriedIfPresent(
            id: failed.id,
            expectation: retryExpectation(failed),
            agentID: "main",
            deliverySessionKey: "agent:main:main",
            routingContract: "per-sender|main|main",
            expectedSessionSettings: expectation,
            replacementID: nil) == .updated)
        try reopened.close()

        let retried = try AurotroneClientDatabases(directoryURL: directory)
        let retriedCommand = try #require(await retried.store(gatewayID: "gw-a").loadCommands().first(where: {
            $0.id == "legacy-writer-settings"
        }))
        #expect(retriedCommand.status == .queued)
        #expect(retriedCommand.expectedSessionSettings == expectation)
    }

    @Test func `nil agent rows use the canonical empty scope owner`() async throws {
        let scope = AurotroneChatOutboxScope(sessionKey: "main", agentID: nil)
        #expect(await store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: scope))
        #expect(await store.enqueueCommand(AurotroneChatOutboxCommand(
            id: "nil-agent", sessionKey: "main", deliverySessionKey: "main",
            routingContract: "legacy-unbound", agentID: nil, text: "deliver", thinking: "off",
            createdAt: Date().timeIntervalSince1970, status: .queued, retryCount: 0, lastError: nil)))
        let state = try #require(await store.branchState(for: scope))
        #expect(state.hadPendingCommands)
        #expect(await store.claimNextCommand()?.id == "nil-agent")
        #expect(await store.loadCommands().first?.agentID == nil)
    }

    @Test func `parked accepted rows mint retry identity while queued rows keep it`() async throws {
        let sendingScope = AurotroneChatOutboxScope(sessionKey: "sending", agentID: "main")
        #expect(await store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: sendingScope))
        let sendingState = try #require(await store.branchState(for: sendingScope))
        #expect(await store.enqueueCommand(outboxCommand(id: "sending", sessionKey: "sending", text: "maybe accepted")))
        let sending = try #require(await store.claimNextCommand())
        _ = try #require(await store.reconcileForTest(sendingScope, previousState: sendingState))
        let parkedSending = try #require(await store.loadCommands().first(where: { $0.id == sending.id }))
        #expect(await store.markCommandRetriedIfPresent(
            id: parkedSending.id,
            expectation: retryExpectation(parkedSending),
            agentID: "main", deliverySessionKey: "sending", routingContract: "per-sender|sending|main",
            expectedSessionSettings: AurotroneChatSessionSettingsExpectation(permissionMode: nil, toolOverrides: nil),
            replacementID: "sending-retry") == .updated)
        let retriedSending = try #require(await store.loadCommands().first(where: { $0.id == "sending-retry" }))
        #expect(retriedSending.attemptVersion == 1)

        let queuedScope = AurotroneChatOutboxScope(sessionKey: "queued", agentID: "main")
        #expect(await store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: queuedScope))
        let queuedState = try #require(await store.branchState(for: queuedScope))
        #expect(await store.enqueueCommand(outboxCommand(id: "queued", sessionKey: "queued", text: "not sent")))
        _ = try #require(await store.reconcileForTest(queuedScope, previousState: queuedState))
        let parkedQueued = try #require(await store.loadCommands().first(where: { $0.id == "queued" }))
        #expect(await store.markCommandRetriedIfPresent(
            id: parkedQueued.id,
            expectation: retryExpectation(parkedQueued),
            agentID: "main", deliverySessionKey: "queued", routingContract: "per-sender|queued|main",
            expectedSessionSettings: AurotroneChatSessionSettingsExpectation(permissionMode: nil, toolOverrides: nil),
            replacementID: "unused") == .updated)
        #expect(await store.loadCommands().contains(where: { $0.id == "queued" && $0.attemptVersion == 2 }))

        let stickyFixture = try ClientDatabaseTestSuite()
        defer { withExtendedLifetime(stickyFixture) {} }
        let requeuedScope = AurotroneChatOutboxScope(sessionKey: "requeued", agentID: "main")
        #expect(await stickyFixture.store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: requeuedScope))
        let requeuedState = try #require(await stickyFixture.store.branchState(for: requeuedScope))
        #expect(await stickyFixture.store.enqueueCommand(outboxCommand(
            id: "requeued",
            sessionKey: "requeued",
            text: "uncertain")))
        let claimed = try #require(await stickyFixture.store.claimNextCommand())
        #expect(await stickyFixture.store.markCommandQueued(
            id: claimed.id,
            attemptVersion: claimed.attemptVersion,
            retryCount: 1,
            lastError: "transport") == .updated)
        _ = try #require(await stickyFixture.store.reconcileForTest(requeuedScope, previousState: requeuedState))
        let parkedRequeued = try #require(await stickyFixture.store.loadCommands()
            .first(where: { $0.id == "requeued" }))
        #expect(await stickyFixture.store.markCommandRetriedIfPresent(
            id: parkedRequeued.id,
            expectation: retryExpectation(parkedRequeued),
            agentID: "main", deliverySessionKey: "requeued", routingContract: "per-sender|requeued|main",
            expectedSessionSettings: AurotroneChatSessionSettingsExpectation(permissionMode: nil, toolOverrides: nil),
            replacementID: "requeued-retry") == .updated)
        #expect(await stickyFixture.store.loadCommands()
            .contains(where: { $0.id == "requeued-retry" && $0.attemptVersion == 1 }))
    }

    @Test func `parked accepted attachment follows the fresh retry identity`() async throws {
        let scope = AurotroneChatOutboxScope(sessionKey: "main", agentID: "main")
        let attachment = AurotroneChatOutboxAttachment(
            type: "audio",
            mimeType: "audio/m4a",
            fileName: "note.m4a",
            data: Data([1, 2, 3]),
            durationSeconds: 1)
        #expect(await store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: scope))
        let state = try #require(await store.branchState(for: scope))
        #expect(await store.enqueueCommand(outboxCommand(
            id: "attached",
            text: "maybe accepted",
            attachments: [attachment])))
        _ = try #require(await store.claimNextCommand())
        _ = try #require(await store.reconcileForTest(scope, previousState: state))
        let parked = try #require(await store.loadCommands().first)

        #expect(await store.markCommandRetriedIfPresent(
            id: parked.id,
            expectation: retryExpectation(parked),
            agentID: "main",
            deliverySessionKey: "main",
            routingContract: "per-sender|main|main",
            expectedSessionSettings: AurotroneChatSessionSettingsExpectation(permissionMode: nil, toolOverrides: nil),
            replacementID: "attached-retry") == .updated)
        let retried = try #require(await store.loadCommands().first)
        #expect(retried.id == "attached-retry")
        #expect(retried.attachments == [attachment])
    }

    @Test func `empty root reconcile permits first row and parks a wiped scope`() async throws {
        let root = AurotroneChatOutboxScope(sessionKey: "root", agentID: "main")
        let rootState = try #require(await store.branchState(for: root))
        _ = try #require(await store.reconcileForTest(
            root,
            previousState: rootState,
            activeLeafEntryID: nil,
            branchLeafEntryIDs: []))
        #expect(await store.branchState(for: root)?.lastActiveLeafEntryID == nil)
        #expect(await store.enqueueCommand(outboxCommand(id: "first", sessionKey: "root", text: "first")))
        #expect(await store.claimNextCommand()?.id == "first")

        let wiped = AurotroneChatOutboxScope(sessionKey: "wiped", agentID: "main")
        #expect(await store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: wiped))
        let wipedState = try #require(await store.branchState(for: wiped))
        #expect(await store.enqueueCommand(outboxCommand(id: "wiped", sessionKey: "wiped", text: "park")))
        _ = try #require(await store.reconcileForTest(
            wiped,
            previousState: wipedState,
            activeLeafEntryID: nil,
            branchLeafEntryIDs: []))
        #expect(await store.loadCommands().first(where: { $0.id == "wiped" })?.status == .failed)
    }

    @Test func `nonancestral parking gives failed uncertain rows a fresh retry identity`() async throws {
        let scope = AurotroneChatOutboxScope(sessionKey: "main", agentID: "main")
        #expect(await store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: scope))
        let state = try #require(await store.branchState(for: scope))
        var failed = outboxCommand(id: "failed", text: "retry")
        failed.status = .failed
        failed.lastError = "transport"
        #expect(await store.enqueueCommand(failed))
        try await databases.stateQueue.write { db in
            try db.execute(
                sql: "UPDATE outbox_commands SET had_unacknowledged_send = 1 WHERE client_uuid = ?",
                arguments: ["failed"])
        }
        _ = try #require(await store.reconcileForTest(scope, previousState: state))
        let parked = try #require(await store.loadCommands().first)
        #expect(await store.markCommandRetriedIfPresent(
            id: parked.id,
            expectation: retryExpectation(parked),
            agentID: "main", deliverySessionKey: "main", routingContract: "per-sender|main|main",
            expectedSessionSettings: AurotroneChatSessionSettingsExpectation(permissionMode: nil, toolOverrides: nil),
            replacementID: "failed-retry") == .updated)
        #expect(await store.loadCommands().first?.id == "failed-retry")
    }

    @Test func `bulk branch parking invalidates sibling subscribers`() async throws {
        let sibling = databases.store(gatewayID: "gw-a")
        let otherGateway = databases.store(gatewayID: "gw-b")
        let scope = AurotroneChatOutboxScope(sessionKey: "main", agentID: "main")
        #expect(await store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: scope))
        #expect(await store.enqueueCommand(outboxCommand(id: "shared", text: "park me")))
        let changes = sibling.changes()
        let otherChanges = otherGateway.changes()
        var iterator = changes.makeAsyncIterator()
        _ = try #require(await store.confirmBranchChange(
            scope, activeLeafEntryID: "leaf-b", lastError: "branch changed"))
        #expect(await iterator.next() == .invalidated(gatewayID: "gw-a", scope: scope))
        let crossGatewayDelivered = await withTaskGroup(of: Bool.self) { group in
            group.addTask {
                var iterator = otherChanges.makeAsyncIterator()
                return await iterator.next() != nil
            }
            group.addTask {
                try? await Task.sleep(for: .milliseconds(25))
                return false
            }
            let result = await group.next() ?? true
            group.cancelAll()
            return result
        }
        #expect(crossGatewayDelivered == false)
        #expect(await sibling.loadCommands().first?.status == .failed)
    }

    @Test func `retiring a store ends only its forwarded change streams`() async throws {
        let retired = databases.store(gatewayID: "gw-a")
        let sibling = databases.store(gatewayID: "gw-a")
        var retiredIterator = retired.changes().makeAsyncIterator()
        var siblingIterator = sibling.changes().makeAsyncIterator()

        await retired.retire()
        #expect(await retiredIterator.next() == nil)

        let scope = AurotroneChatOutboxScope(sessionKey: "main", agentID: "main")
        #expect(await sibling.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: scope))
        #expect(await sibling.enqueueCommand(outboxCommand(id: "sibling", text: "park")))
        _ = try #require(await sibling.confirmBranchChange(
            scope, activeLeafEntryID: "leaf-b", lastError: "branch changed"))
        #expect(await siblingIterator.next() == .invalidated(gatewayID: "gw-a", scope: scope))
    }

    @Test func `commands and attachment blobs round trip in order`() async throws {
        let attachment = AurotroneChatOutboxAttachment(
            type: "audio",
            mimeType: "audio/m4a",
            fileName: "note.m4a",
            data: Data([4, 5, 6]),
            durationSeconds: 1.5)
        let secondAttachment = AurotroneChatOutboxAttachment(
            type: "file",
            mimeType: "application/octet-stream",
            fileName: "empty.bin",
            data: Data())
        let now = Date().timeIntervalSince1970
        let composedID = "caf\u{00e9}"
        let decomposedID = "cafe\u{0301}"
        #expect(await store.enqueueCommand(outboxCommand(
            id: "later", text: "two", attachments: [attachment, secondAttachment], createdAt: now)))
        #expect(await store.enqueueCommand(outboxCommand(id: "earlier", text: "one", createdAt: now - 1)))
        #expect(await store.enqueueCommand(outboxCommand(
            id: composedID, text: "three", attachments: [secondAttachment], createdAt: now)))
        #expect(await store.enqueueCommand(outboxCommand(
            id: decomposedID, text: "four", attachments: [attachment], createdAt: now)))
        let otherGateway = databases.store(gatewayID: "gw-b")
        #expect(await otherGateway.enqueueCommand(outboxCommand(
            id: "later", text: "other gateway", attachments: [secondAttachment], createdAt: now)))

        let counter = OutboxReadCounter()
        try await databases.stateQueue.writeWithoutTransaction { db in
            db.trace(options: .statement) { event in
                counter.record(String(describing: event))
            }
        }
        let statuses = await store.loadCommandStatusesIfAvailable()
        let statusReadCount = counter.count
        let loaded = await store.loadCommandsIfAvailable()
        try await databases.stateQueue.writeWithoutTransaction { db in
            db.trace(options: [])
        }
        let commands = try #require(loaded)
        let observed = try #require(statuses)
        #expect(statusReadCount == 1)
        #expect(observed.map { Data($0.id.utf8) } == [
            Data("earlier".utf8), Data("later".utf8), Data(composedID.utf8), Data(decomposedID.utf8),
        ])
        #expect(observed.map(\.status) == [.queued, .queued, .queued, .queued])
        #expect(counter.count > statusReadCount)
        #expect(counter.count - statusReadCount <= 2)
        #expect(commands.map { Data($0.id.utf8) } == [
            Data("earlier".utf8), Data("later".utf8), Data(composedID.utf8), Data(decomposedID.utf8),
        ])
        #expect(commands.map(\.text) == ["one", "two", "three", "four"])
        #expect(commands.map(\.attachments) == [
            [], [attachment, secondAttachment], [secondAttachment], [attachment],
        ])
        #expect(commands.allSatisfy { $0.status == .queued })
        let otherCommands = await otherGateway.loadCommands()
        #expect(otherCommands.map(\.text) == ["other gateway"])
        #expect(otherCommands.first?.attachments == [secondAttachment])
        #expect(try await databases.stateQueue.read { db in
            try Data.fetchOne(
                db,
                sql: """
                SELECT payload FROM outbox_attachments
                WHERE gateway_id = 'gw-a' AND command_id = 'later' AND position = 0
                """)
        } == attachment.data)
    }

    @Test(arguments: [false, true])
    func `earlier command decode failure precedes later attachment corruption`(changeBranch: Bool) async throws {
        let scope = AurotroneChatOutboxScope(sessionKey: "main", agentID: "main")
        #expect(await store.updateLastActiveLeafEntryID("leaf-a", expectedEpoch: 0, for: scope))
        let attachment = AurotroneChatOutboxAttachment(
            type: "file",
            mimeType: "application/octet-stream",
            fileName: "later.bin",
            data: Data([9]))
        let now = Date().timeIntervalSince1970
        #expect(await store.enqueueCommand(outboxCommand(id: "first", text: "first", createdAt: now)))
        #expect(await store.enqueueCommand(outboxCommand(
            id: "later", text: "later", attachments: [attachment], createdAt: now)))
        try await databases.stateQueue.write { db in
            try db.execute(
                sql: "UPDATE outbox_commands SET expected_settings_json = '{' WHERE client_uuid = 'first'")
            // BLOB affinity accepts this value; GRDB's Data conversion must not run before the first error.
            try db.execute(sql: "UPDATE outbox_attachments SET payload = 7 WHERE command_id = 'later'")
        }
        let before = try #require(await store.branchState(for: scope))
        let result: [AurotroneChatOutboxCommand]? = if changeBranch {
            await store.confirmBranchChange(
                scope, activeLeafEntryID: "leaf-b", lastError: "branch changed")
        } else {
            await store.loadCommandsIfAvailable()
        }
        #expect(result == nil)
        #expect(await store.branchState(for: scope) == before)
        try await databases.stateQueue.read { db in
            let statuses = try String.fetchAll(
                db,
                sql: "SELECT status || ':' || last_error FROM outbox_commands ORDER BY enqueue_sequence")
            #expect(statuses == ["queued:", "queued:"])
            let settingsJSON = try String.fetchOne(
                db, sql: "SELECT expected_settings_json FROM outbox_commands WHERE client_uuid = 'first'")
            #expect(settingsJSON == "{")
            let payload = try Int.fetchOne(db, sql: "SELECT payload FROM outbox_attachments WHERE command_id = 'later'")
            #expect(payload == 7)
        }
    }

    @Test func `claims are insertion FIFO when timestamps tie and exclusive`() async throws {
        let now = Date().timeIntervalSince1970
        #expect(await store.enqueueCommand(outboxCommand(id: "z-first", text: "one", createdAt: now)))
        #expect(await store.enqueueCommand(outboxCommand(id: "a-second", text: "two", createdAt: now)))
        let first = try #require(await store.claimNextCommand())
        #expect(first.id == "z-first")
        #expect(await store.claimNextCommand() == nil)
        #expect(await store.markCommandAwaitingConfirmation(
            id: "z-first",
            attemptVersion: first.attemptVersion) == .updated)
        #expect(await store.claimNextCommand()?.id == "a-second")
    }

    @Test func `cancellation stops only unclaimed client state`() async {
        #expect(await store.enqueueCommand(outboxCommand(id: "queued", text: "delete")))
        #expect(await store.cancelCommand(id: "queued") == .updated)
        #expect(await store.loadCommands().isEmpty)

        #expect(await store.enqueueCommand(outboxCommand(id: "claimed", text: "send")))
        #expect(await store.claimNextCommand()?.id == "claimed")
        #expect(await store.cancelCommand(id: "claimed") == .missing)
        #expect(await store.loadCommands().map(\.status) == [.sending])
    }

    @Test func `canonical proof wins a cancellation race`() async {
        #expect(await store.enqueueCommand(outboxCommand(id: "landed", text: "sent")))
        store.observeCanonicalMessageIdempotencyKeys(["landed:user"])

        #expect(await store.cancelCommand(id: "landed") == .confirmed)
        #expect(await store.loadCommands().isEmpty)
    }

    @Test func `interrupted sends fail closed once`() async throws {
        #expect(await store.enqueueCommand(outboxCommand(id: "interrupted", text: "maybe sent")))
        #expect(await store.claimNextCommand()?.status == .sending)
        #expect(await store.recoverInterruptedSends())
        let recovered = try #require(await store.loadCommands().first)
        #expect(recovered.status == .failed)
        #expect(recovered.lastError == AurotroneChatSQLiteTranscriptCache.outboxUnconfirmedError)
        #expect(await store.recoverInterruptedSends())
    }

    @Test func `retired facade cannot recover a replacement facades sends`() async {
        let retired = databases.store(gatewayID: "gw-a")
        #expect(await retired.enqueueCommand(outboxCommand(id: "live", text: "sending")))
        #expect(await retired.claimNextCommand()?.status == .sending)
        await retired.retire()

        #expect(await retired.recoverInterruptedSends() == false)
        #expect(await retired.loadCommandStatusesIfAvailable() == nil)
        let replacement = databases.store(gatewayID: "gw-a")
        #expect(await replacement.loadCommands().map(\.status) == [.sending])
    }

    @Test func `retry adopts a fresh verified route`() async throws {
        #expect(await store.enqueueCommand(outboxCommand(id: "retry", text: "again", status: .failed)))

        let failed = try #require(await store.loadCommands().first)
        #expect(await store.markCommandRetriedIfPresent(
            id: "retry",
            expectation: retryExpectation(failed),
            agentID: "Agent-B",
            deliverySessionKey: "agent:agent-b:main",
            routingContract: "per-sender|main|agent-b",
            expectedSessionSettings: AurotroneChatSessionSettingsExpectation(permissionMode: nil, toolOverrides: nil),
            replacementID: nil) == .updated)
        let command = try #require(await store.loadCommands().first)
        #expect(command.status == .queued)
        #expect(command.agentID == "agent-b")
        #expect(command.deliverySessionKey == "agent:agent-b:main")
        #expect(command.routingContract == "per-sender|main|agent-b")
    }

    @Test func `stale queued and acknowledged commands require user action`() async throws {
        let old = Date().timeIntervalSince1970 - AurotroneChatSQLiteTranscriptCache.outboxCommandMaxAge - 1
        #expect(await store.enqueueCommand(outboxCommand(id: "old-queued", text: "old", createdAt: old)))
        #expect(await store.enqueueCommand(outboxCommand(id: "old-ack", text: "old ack")))
        let acknowledged = try #require(await store.claimNextCommand())
        #expect(acknowledged.id == "old-ack")
        #expect(await store.markCommandAwaitingConfirmation(
            id: "old-ack",
            attemptVersion: acknowledged.attemptVersion) == .updated)
        try await databases.stateQueue.write { db in
            try db.execute(
                sql: "UPDATE outbox_commands SET created_at = ? WHERE gateway_id = ? AND client_uuid = ?",
                arguments: [old, "gw-a", "old-ack"])
        }

        let statuses = try #require(await store.loadCommandStatusesIfAvailable())
        #expect(statuses.map(\.status) == [.failed, .failed])
        let commands = await store.loadCommands()
        let commandsByID = Dictionary(uniqueKeysWithValues: commands.map { ($0.id, $0) })
        #expect(commandsByID["old-queued"]?.status == .failed)
        #expect(commandsByID["old-queued"]?.lastError == AurotroneChatSQLiteTranscriptCache.outboxExpiredError)
        #expect(commandsByID["old-ack"]?.status == .failed)
        #expect(commandsByID["old-ack"]?.lastError == AurotroneChatSQLiteTranscriptCache.outboxUnconfirmedError)
    }

    @Test func `queue and attachment budgets are gateway scoped`() async {
        let storeA = databases.store(gatewayID: "gw-a")
        let storeB = databases.store(gatewayID: "gw-b")
        for index in 0..<AurotroneChatSQLiteTranscriptCache.maxQueuedCommands {
            #expect(await storeA.enqueueCommand(outboxCommand(id: "a-\(index)", text: "x")))
        }
        #expect(await storeA.enqueueCommand(outboxCommand(id: "overflow", text: "x")) == false)
        #expect(await storeB.enqueueCommand(outboxCommand(id: "b-1", text: "other gateway")))

        let oversized = AurotroneChatOutboxAttachment(
            type: "file",
            mimeType: "application/octet-stream",
            fileName: "large.bin",
            data: Data(count: AurotroneChatSQLiteTranscriptCache.maxAttachmentBytesPerCommand + 1))
        #expect(await storeB.enqueueCommand(outboxCommand(
            id: "too-large",
            text: "large",
            attachments: [oversized])) == false)
        #expect(AurotroneChatSQLiteTranscriptCache.canEnqueueAttachmentBytes(
            commandBytes: 1,
            queuedBytes: AurotroneChatSQLiteTranscriptCache.maxQueuedAttachmentBytes - 1))
        #expect(!AurotroneChatSQLiteTranscriptCache.canEnqueueAttachmentBytes(
            commandBytes: 2,
            queuedBytes: AurotroneChatSQLiteTranscriptCache.maxQueuedAttachmentBytes - 1))
    }
}

final class WatchMessageJournalStoreTests: ClientDatabaseTestSuite, @unchecked Sendable {
    private let now = Int64(Date().timeIntervalSince1970 * 1000)
    private var journal: AurotroneWatchMessageJournal {
        self.databases.watchMessages
    }

    private func context(gatewayID: String = "gw-a") async throws -> AurotroneWatchChatDeliveryContext {
        try await self.journal.importLegacy(.init(messages: [], recentMessageIDs: []), nowMs: self.now)
        let identity = try #require(AurotroneChatSessionRoutingIdentity(contract: "per-sender|main|main"))
        await databases.store(gatewayID: gatewayID).storeSessionRoutingIdentity(identity)
        let route = try #require(try await journal.route(gatewayStableID: gatewayID))
        return try AurotroneWatchChatDeliveryContext(
            gatewayStableID: gatewayID, routeGeneration: #require(route.owner.routeGeneration),
            agentId: "main", sessionKey: "main", deliverySessionKey: "agent:main:main",
            sessionRoutingContract: route.routingIdentity.contract)
    }

    private func command(id: String = "watch-command", text: String = "hello", gatewayID: String = "gw-a") async throws
        -> AurotroneWatchChatDeliveryCommand
    {
        try await AurotroneWatchChatDeliveryCommand(
            context: self.context(gatewayID: gatewayID), commandId: id, submittedAtMs: self.now,
            body: .chat(text: text))
    }

    private func claim(_ command: AurotroneWatchChatDeliveryCommand) async throws -> AurotroneWatchMessageEntry {
        _ = try await self.journal.admit(command, nowMs: self.now)
        return try #require(try await self.journal.claim(
            command, nowMs: self.now))
    }

    @Test func `Watch admission waits for a prepared legacy import`() async throws {
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await self.journal.route(gatewayStableID: "gw-a")
        }
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            try await self.journal.importLegacy(.init(messages: [], recentMessageIDs: []), nowMs: Int64.max)
        }
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await journal.route(gatewayStableID: "gw-a")
        }
        try await self.journal.importLegacy(.init(messages: [], recentMessageIDs: []), nowMs: self.now)
        #expect(try await self.journal.route(gatewayStableID: "gw-a") == nil)
    }

    @Test func `Watch admission receipt and immutable payload survive reopen`() async throws {
        let input = try await command()
        let admitted = try await journal.admit(input, nowMs: self.now)
        let duplicate = try await journal.admit(input, nowMs: self.now + 1000)
        #expect(duplicate == admitted)
        #expect(admitted.receipt?.state == .admitted(atMs: self.now))
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        #expect(try await reopened.watchMessages.entries() == [admitted])
        #expect(try await reopened.watchMessages.route(gatewayStableID: "gw-a")?.owner == admitted.owner)

        let changed = AurotroneWatchChatDeliveryCommand(
            context: input.context, commandId: input.commandId, submittedAtMs: self.now, body: .chat(text: "different"))
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await self.journal.admit(changed, nowMs: self.now)
        }
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await self.journal.admit(input, nowMs: self.now, destination: .phone)
        }
        #expect(try await self.journal.entries() == [admitted])
    }

    @Test func `failed Watch insert rolls back without an admission receipt`() async throws {
        let input = try await command()
        try await databases.stateQueue.write { db in
            try db.execute(sql: """
            CREATE TRIGGER reject_watch_insert BEFORE INSERT ON watch_message_journal
            BEGIN SELECT RAISE(ABORT, 'fixture write failure'); END;
            """)
        }
        await #expect(throws: DatabaseError.self) { _ = try await self.journal.admit(input, nowMs: self.now) }
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        #expect(try await reopened.watchMessages.entries().isEmpty)
    }

    @Test func `accepted Watch run resumes readback and terminal receipt replays without another claim`() async throws {
        let input = try await command()
        let claimed = try await claim(input)
        #expect(try await self.journal.recordAccepted(claimed, runID: "owned-run") == .applied)
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        let recovered = reopened.watchMessages
        try await recovered.recoverInterruptedWork(nowMs: self.now)
        let accepted = try #require(try await recovered.accepted(owner: .init(context: input.context)).first)
        #expect(accepted.acceptedRunID == "owned-run")
        #expect(try await recovered.claim(
            input,
            nowMs: self.now) == nil)
        #expect(try await recovered
            .recordTerminal(accepted, outcome: .reply(text: "owned reply"), nowMs: self.now) == .applied)
        let ready = try #require(try await recovered.pendingReceipts().first)
        let receipt = try #require(ready.receipt)
        #expect(receipt.terminal?.runId == "owned-run")
        #expect(try await recovered.admit(input, nowMs: self.now + 1).receipt == receipt)
        let ack = try AurotroneWatchChatDeliveryReceiptAck(
            context: input.context, commandId: input.commandId, receiptId: #require(receipt.terminal?.receiptId))
        #expect(try await recovered.acknowledge(ack) == .applied)
        #expect(try await recovered.pendingReceipts().isEmpty)
        #expect(try await recovered.admit(input, nowMs: self.now + 2).receipt == receipt)
    }

    @Test func `Watch process recovery marks an interrupted send uncertain only once`() async throws {
        let input = try await command()
        _ = try await self.claim(input)
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        try await reopened.watchMessages.recoverInterruptedWork(nowMs: self.now)
        let result = try #require(try await reopened.watchMessages.pendingReceipts().first)
        let outcome = try #require(result.receipt?.terminal?.outcome)
        guard case .uncertain = outcome else {
            Issue.record("An interrupted send must not become queued or successful")
            return
        }
        let another = try await command(id: "live-new-claim")
        _ = try await reopened.watchMessages.admit(another, nowMs: self.now)
        _ = try await reopened.watchMessages.claim(
            another,
            nowMs: self.now)
        try await reopened.watchMessages.recoverInterruptedWork(nowMs: self.now)
        #expect(try await reopened.watchMessages.entries().first(where: { $0.commandId == another.commandId })?
            .phase == .sending)
    }

    @Test func `not dispatched release fences a late acceptance from the previous attempt`() async throws {
        let input = try await command()
        let first = try await claim(input)
        #expect(try await self.journal.releaseNotDispatched(first) == .applied)
        let second = try #require(try await journal.claim(
            input, nowMs: self.now))
        #expect(second.attemptVersion > first.attemptVersion)
        #expect(try await self.journal.recordAccepted(first, runID: "stale-run") == .superseded)
        #expect(try await self.journal.recordAccepted(second, runID: "current-run") == .applied)
        #expect(try await self.journal.entries().first?.acceptedRunID == "current-run")
    }

    @Test func `waiting Watch chat does not block a fresh quick reply`() async throws {
        let input = try await command()
        let chat = try await claim(input)
        #expect(try await self.journal.recordAccepted(chat, runID: "chat-run") == .applied)
        let reply = AurotroneWatchChatDeliveryCommand(
            context: input.context, commandId: "quick-reply", submittedAtMs: self.now,
            body: .quickReply(promptId: "prompt", actionId: "yes", actionLabel: "Yes", note: nil))
        let quick = try await claim(reply)
        #expect(try await self.journal.recordAccepted(quick, runID: "reply-run") == .applied)
        #expect(try await self.journal.recordTerminal(quick, outcome: .forwarded, nowMs: self.now) == .applied)
        #expect(try await self.journal.pendingReceipts().map(\.commandId) == [reply.commandId])
        #expect(try await self.journal.accepted(owner: .init(context: input.context))
            .map(\.commandId) == [input.commandId])
    }

    @Test func `phone notification actions do not wait for a Watch receipt acknowledgment`() async throws {
        let input = try await command()
        _ = try await self.journal.admit(input, nowMs: self.now, destination: .phone)
        let claimed = try #require(try await journal.claim(
            input, nowMs: self.now))
        #expect(try await self.journal.recordAccepted(claimed, runID: "phone-run") == .applied)
        #expect(try await self.journal.recordTerminal(claimed, outcome: .forwarded, nowMs: self.now) == .applied)
        let entry = try #require(try await journal.entries().first)
        #expect(entry.destination == .phone)
        #expect(entry.phase == .received)
        #expect(try await self.journal.pendingReceipts().isEmpty)
    }

    @Test(arguments: ["queued", "sending", "accepted"])
    func `active Watch deliveries cannot be dismissed or discarded`(phase: String) async throws {
        let input = try await self.command()
        _ = try await self.journal.admit(input, nowMs: self.now)
        if phase != "queued" {
            let claim = try #require(try await self.journal.claim(
                input, nowMs: self.now))
            if phase == "accepted" {
                #expect(try await self.journal.recordAccepted(claim, runID: input.commandId) == .applied)
            }
        }
        let original = try #require(try await self.journal.entries().first)
        #expect(original.phase.rawValue == phase)
        #expect(try await self.journal.dismiss(id: original.commandId, exactOwner: original.owner) == .superseded)
        #expect(try await self.journal.discard(id: original.commandId, exactOwner: original.owner) == .superseded)
        #expect(try await self.journal.entries() == [original])
    }

    @Test(arguments: [false, true], [AurotroneWatchChatDeliveryKind.chat, .quickReply])
    func `dismiss preserves the committed Watch receipt and its original expiry`(
        acknowledged: Bool, kind: AurotroneWatchChatDeliveryKind) async throws
    {
        let original = try await self.command(text: "caf\u{E9}")
        let body: AurotroneWatchChatDeliveryBody = kind == .chat ? original.body :
            .quickReply(promptId: "prompt", actionId: "approve", actionLabel: nil, note: nil)
        let input = AurotroneWatchChatDeliveryCommand(
            context: original.context, commandId: original.commandId,
            submittedAtMs: original.submittedAtMs, body: body)
        let changedBody: AurotroneWatchChatDeliveryBody = kind == .chat ? .chat(text: "cafe\u{301}") :
            .quickReply(promptId: "prompt", actionId: "approve", actionLabel: nil, note: "")
        let conflicts = [
            AurotroneWatchChatDeliveryCommand(
                context: input.context, commandId: input.commandId,
                submittedAtMs: input.submittedAtMs, body: changedBody),
            AurotroneWatchChatDeliveryCommand(
                context: input.context, commandId: input.commandId,
                submittedAtMs: input.submittedAtMs + 1, body: input.body),
        ]
        let replayTime = self.now + 1000
        func requireIdentityConflict(in journal: AurotroneWatchMessageJournal) async throws {
            for command in conflicts {
                do {
                    _ = try await journal.admit(command, nowMs: replayTime)
                    Issue.record("A conflicting command must not receive another command's saved result")
                } catch let error as AurotroneWatchChatDeliveryError {
                    #expect(error.code == "identity_conflict")
                }
            }
        }
        let watch = AurotroneWatchChatDeliveryStore(
            databaseURL: self.directory.appendingPathComponent("watch-receipts.sqlite"))
        try await watch.enqueue(input, nowMs: self.now)
        let claimed = try await self.claim(input)
        #expect(try await self.journal.recordAccepted(claimed, runID: input.commandId) == .applied)
        let owner = AurotroneWatchMessageOwner(context: input.context)
        let accepted = try #require(try await self.journal.accepted(owner: owner).first)
        let outcome: AurotroneWatchChatDeliveryOutcome = kind == .chat ?
            .reply(text: "Committed terminal reply") : .forwarded
        #expect(try await self.journal.recordTerminal(accepted, outcome: outcome, nowMs: self.now) == .applied)
        let ready = try #require(try await self.journal.pendingReceipts(owner: owner).first)
        let receipt = try #require(ready.receipt)
        // The Watch commits once; its exact ACK can arrive either side of phone dismissal.
        let heldAck = try #require(try await watch.record(receipt, nowMs: self.now))
        if acknowledged {
            #expect(try await self.journal.acknowledge(heldAck) == .applied)
        }
        #expect(try await self.journal.dismiss(
            id: ready.commandId,
            exactOwner: .init(gatewayStableID: owner.gatewayStableID, routeGeneration: "different")) == .superseded)
        #expect(try await self.journal.discard(id: ready.commandId, exactOwner: owner) == .superseded)
        // Byte-distinct Unicode and nil/empty reply metadata remain different commands.
        try await requireIdentityConflict(in: self.journal)
        #expect(try await self.journal.dismiss(id: ready.commandId, exactOwner: owner) == .applied)

        let reopened = try AurotroneClientDatabases(directoryURL: self.directory)
        defer { try? reopened.close() }
        let dismissed = try #require(try await reopened.watchMessages.entries(owner: owner).first)
        #expect(dismissed.displayText == nil)
        #expect(dismissed.command == nil)
        #expect(dismissed.receipt == receipt)
        #expect(dismissed.phase == (acknowledged ? .received : .receiptReady))
        #expect(dismissed.acceptedRunID == ready.acceptedRunID)
        #expect(dismissed.attemptVersion == ready.attemptVersion)
        #expect(dismissed.expiresAtMs == input.expiresAtMs)
        let replay = try await reopened.watchMessages.admit(input, nowMs: self.now + 1000)
        #expect(replay == dismissed)
        try await requireIdentityConflict(in: reopened.watchMessages)
        let differentContext = try await AurotroneWatchChatDeliveryCommand(
            context: self.context(gatewayID: "gw-b"), commandId: input.commandId,
            submittedAtMs: input.submittedAtMs, body: input.body)
        do {
            _ = try await reopened.watchMessages.admit(differentContext, nowMs: self.now + 1000)
            Issue.record("Dismissed IDs must not admit another delivery context")
        } catch let error as AurotroneWatchChatDeliveryError {
            #expect(error.code == "identity_conflict")
        }
        #expect(try await reopened.watchMessages.claim(
            input, nowMs: self.now + 1000) == nil)
        let pending = try await reopened.watchMessages.pendingReceipts(owner: owner)
        #expect(pending.map(\.receipt) == (acknowledged ? [] : [receipt]))
        #expect(try await watch.record(receipt, nowMs: self.now + 1000) == heldAck)
        #expect(try await reopened.watchMessages.acknowledge(heldAck) == .applied)
        #expect(try await reopened.watchMessages.pendingReceipts(owner: owner).isEmpty)
        #expect(try await reopened.watchMessages.pruneExpired(nowMs: input.expiresAtMs - 1) == 0)
        #expect(try await reopened.watchMessages.pruneExpired(nowMs: input.expiresAtMs) == 1)
        #expect(try await reopened.watchMessages.entries().isEmpty)
    }

    @Test func `Forget retires the persisted Watch generation while canceled staging preserves it`() async throws {
        let input = try await command()
        let original = try await claim(input)
        try databases.stageGatewayRemoval(gatewayID: "gw-a")
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await self.journal.admit(input, nowMs: self.now)
        }
        try databases.cancelGatewayRemoval(gatewayID: "gw-a")
        #expect(try await self.journal.route(gatewayStableID: "gw-a")?.owner == original.owner)
        try databases.removeGatewayData(gatewayID: "gw-a")
        #expect(try await self.journal.entries().isEmpty)
        let repaired = try await context()
        #expect(repaired.routeGeneration != input.context.routeGeneration)
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await self.journal.admit(input, nowMs: self.now)
        }
        #expect(try await self.journal.recordAccepted(original, runID: "late-run") == .missing)
    }

    @Test(arguments: ["accepted", "notDispatched", "uncertain"])
    func `cancelable Forget preserves late settlement without granting a new dispatch`(settlement: String) async throws {
        let input = try await self.command()
        try await self.journal.recoverInterruptedWork(nowMs: self.now)
        let original = try await self.claim(input)
        let queued = try await self.command(id: "not-yet-dispatched")
        _ = try await self.journal.admit(queued, nowMs: self.now)
        let owner = try #require(original.owner)
        try self.databases.stageGatewayRemoval(gatewayID: "gw-a")
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await self.journal.claim(queued, nowMs: self.now)
        }

        let expectedPhase: AurotroneWatchMessagePhase
        switch settlement {
        case "accepted":
            #expect(try await self.journal.recordAccepted(original, runID: input.commandId) == .applied)
            expectedPhase = .accepted
        case "notDispatched":
            #expect(try await self.journal.releaseNotDispatched(original) == .applied)
            expectedPhase = .queued
        default:
            #expect(try await self.journal.recordTerminal(
                original, outcome: .uncertain(message: "Connection ended"), nowMs: self.now) == .applied)
            expectedPhase = .receiptReady
        }
        try self.databases.cancelGatewayRemoval(gatewayID: "gw-a")
        try await self.journal.recoverInterruptedWork(nowMs: self.now)
        let settled = try #require(try await self.journal.entries(owner: owner)
            .first { $0.commandId == input.commandId })
        #expect(settled.phase == expectedPhase)
        #expect(settled.attemptVersion == original.attemptVersion)
        if settlement == "accepted" {
            #expect(settled.acceptedRunID == input.commandId)
        } else if settlement == "uncertain" {
            #expect(settled.receipt?.terminal?.outcome == .uncertain(message: "Connection ended"))
        }

        try self.databases.removeGatewayData(gatewayID: "gw-a")
        let replacement = try await self.claim(self.command())
        #expect(replacement.owner != original.owner)
        #expect(try await self.journal.recordAccepted(original, runID: "retired-run") == .superseded)
        #expect(try await self.journal.entries().first == replacement)
    }

    @Test(arguments: ["accepted", "notDispatched", "uncertain", "routingChanged"], ["retry", "expiry", "forget"])
    func `failed Sending settlements preserve their claim across recovery`(
        settlement: String, disposition: String) async throws
    {
        let input = try await self.command()
        // Complete initial recovery before claiming, as the coordinator does.
        try await self.journal.recoverInterruptedWork(nowMs: self.now)
        let original = try await self.claim(input)
        let owner = try #require(original.owner)
        if disposition == "retry" {
            try self.databases.stageGatewayRemoval(gatewayID: "gw-a")
        }
        defer {
            if disposition == "retry" {
                try? self.databases.cancelGatewayRemoval(gatewayID: "gw-a")
            }
        }
        try await self.databases.stateQueue.write { db in
            try db.execute(sql: """
            CREATE TRIGGER reject_watch_settlement BEFORE UPDATE OF phase ON watch_message_journal
            WHEN OLD.command_id = 'watch-command' AND OLD.phase = 'sending' AND NEW.phase != 'sending'
            BEGIN SELECT RAISE(ABORT, 'fixture settlement write failure'); END;
            """)
        }
        await #expect(throws: DatabaseError.self) {
            switch settlement {
            case "accepted":
                _ = try await self.journal.recordAccepted(original, runID: input.commandId)
            case "notDispatched":
                _ = try await self.journal.releaseNotDispatched(original)
            case "uncertain":
                _ = try await self.journal.recordTerminal(
                    original, outcome: .uncertain(message: "Connection ended"), nowMs: self.now)
            default:
                _ = try await self.journal.recordTerminal(
                    original,
                    outcome: .failed(code: "routing_changed", message: "Route changed before dispatch"),
                    nowMs: self.now)
            }
        }
        #expect(try await self.journal.entries(owner: owner) == [original])
        if disposition == "retry" {
            await #expect(throws: DatabaseError.self) {
                try await self.journal.recoverInterruptedWork(nowMs: self.now)
            }
            #expect(try await self.journal.entries(owner: owner) == [original])
        }
        try await self.databases.stateQueue.write { db in
            try db.execute(sql: "DROP TRIGGER reject_watch_settlement")
        }

        switch disposition {
        case "retry":
            // Phase one pauses dispatch, not settlement of the existing claim.
            try await self.journal.recoverInterruptedWork(nowMs: self.now)
            let settled = try #require(try await self.journal.entries(owner: owner).first)
            let expectedPhase: AurotroneWatchMessagePhase = switch settlement {
            case "accepted": .accepted
            case "notDispatched": .queued
            default: .receiptReady
            }
            #expect(settled.phase == expectedPhase)
            #expect(settled.command == input)
            #expect(settled.owner == owner)
            #expect(settled.attemptVersion == original.attemptVersion)
            #expect(settled.expiresAtMs == input.expiresAtMs)
            switch settlement {
            case "accepted":
                #expect(settled.acceptedRunID == input.commandId)
            case "notDispatched":
                #expect(settled.acceptedRunID == nil)
                #expect(settled.receipt == original.receipt)
            case "uncertain":
                guard case .uncertain? = settled.receipt?.terminal?.outcome else {
                    Issue.record("Failed uncertain settlement must remain uncertain")
                    return
                }
            default:
                guard case let .failed(code, _)? = settled.receipt?.terminal?.outcome else {
                    Issue.record("The pre-dispatch routing failure must remain a failure")
                    return
                }
                #expect(code == "routing_changed")
            }
        case "expiry":
            // Test expiry before pruning so deletion alone cannot satisfy the fence.
            try await self.journal.recoverInterruptedWork(nowMs: input.expiresAtMs)
            #expect(try await self.journal.entries(owner: owner) == [original])
            #expect(try await self.journal.pruneExpired(nowMs: input.expiresAtMs) == 1)
            let next = AurotroneWatchChatDeliveryCommand(
                context: input.context, commandId: input.commandId, submittedAtMs: input.expiresAtMs,
                body: .chat(text: "replacement after expiry"))
            _ = try await self.journal.admit(next, nowMs: input.expiresAtMs)
            let replacement = try #require(try await self.journal.claim(
                next, nowMs: input.expiresAtMs))
            try await self.journal.recoverInterruptedWork(nowMs: input.expiresAtMs)
            #expect(try await self.journal.entries(owner: owner) == [replacement])
        default:
            try self.databases.removeGatewayData(gatewayID: "gw-a")
            #expect(try await self.journal.entries().isEmpty)
            let replacement = try await self.claim(self.command(text: "replacement after Forget"))
            #expect(replacement.owner != owner)
            try await self.journal.recoverInterruptedWork(nowMs: self.now)
            #expect(try await self.journal.entries() == [replacement])
        }
    }

    @Test func `legacy import marker survives discard Forget and delayed defaults cleanup`() async throws {
        let snapshot = AurotroneWatchMessageLegacyImport(messages: [
            .init(id: "legacy-a", gatewayStableID: "gw-a", text: "keep until discard", submittedAtMs: 1),
            .init(id: "legacy-b", gatewayStableID: "gw-b", text: "keep other gateway", submittedAtMs: nil),
            .init(id: "legacy-retired", gatewayStableID: "gw-a", text: "already retired text", submittedAtMs: 1),
        ], recentMessageIDs: ["legacy-recent", "legacy-retired"])
        try await journal.importLegacy(snapshot, nowMs: self.now)
        let imported = try await journal.entries()
        #expect(imported.filter { $0.phase == .needsReview }.count == 2)
        #expect(imported.first { $0.commandId == "legacy-a" }?.expiresAtMs == nil)
        #expect(imported.first { $0.commandId == "legacy-retired" }?.displayText == nil)
        #expect(try await self.journal
            .pruneExpired(nowMs: self.now + 2 * AurotroneWatchChatDeliveryCodec.lifetimeMs) == 2)
        #expect(try await self.journal.discard(
            id: "legacy-a", exactOwner: .init(gatewayStableID: "gw-a", routeGeneration: nil)) == .applied)
        try databases.removeGatewayData(gatewayID: "gw-b")
        let reopened = try AurotroneClientDatabases(directoryURL: directory)
        defer { try? reopened.close() }
        try await reopened.watchMessages.importLegacy(
            snapshot,
            nowMs: self.now + 3 * AurotroneWatchChatDeliveryCodec.lifetimeMs)
        #expect(try await reopened.watchMessages.entries().isEmpty)
        try await reopened.watchMessages.importLegacy(
            .init(messages: [snapshot.messages[2]], recentMessageIDs: []),
            nowMs: self.now + 4 * AurotroneWatchChatDeliveryCodec.lifetimeMs)
        #expect(try await reopened.watchMessages.entries().isEmpty)

        let later = AurotroneWatchMessageLegacyImport(messages: [
            .init(id: "later-old-writer", gatewayStableID: "gw-a", text: "new unsent text", submittedAtMs: nil),
        ], recentMessageIDs: [])
        let laterTime = self.now + 5 * AurotroneWatchChatDeliveryCodec.lifetimeMs
        try await reopened.watchMessages.importLegacy(later, nowMs: laterTime)
        let recovered = try #require(try await reopened.watchMessages.entries().first)
        #expect(recovered.commandId == "later-old-writer")
        #expect(recovered.displayText == "new unsent text")
        #expect(recovered.phase == .needsReview)
        #expect(recovered.command == nil)
        #expect(recovered.expiresAtMs == nil)
        try await reopened.watchMessages.importLegacy(later, nowMs: laterTime + 1000)
        #expect(try await reopened.watchMessages.entries() == [recovered])
    }

    @Test(arguments: [false, true])
    func `discarding or forgetting the original leaves its disputed copy recoverable after reopen`(
        forget: Bool) async throws
    {
        let original = AurotroneWatchMessageLegacyImport.Message(
            id: "shared-id", gatewayStableID: "gw-a", text: "Original A", submittedAtMs: 1)
        let changed = AurotroneWatchMessageLegacyImport.Message(
            id: original.id, gatewayStableID: "gw-b", text: "Changed B", submittedAtMs: 2)
        try await self.journal.importLegacy(.init(messages: [original], recentMessageIDs: []), nowMs: self.now)
        if forget {
            try await self.databases.stateQueue.write { db in
                try db.execute(sql: "DELETE FROM watch_message_legacy_imports")
            }
        }
        let snapshot = AurotroneWatchMessageLegacyImport(messages: [changed], recentMessageIDs: [])
        try await self.journal.importLegacy(snapshot, nowMs: self.now)
        let saved = try #require(try await self.journal.entries().first { $0.displayText == original.text })
        if forget {
            try await self.databases.stateQueue.write { db in
                try db.execute(
                    sql: "DELETE FROM watch_message_journal WHERE command_id = ? AND phase = 'needsReview'",
                    arguments: [original.id])
                try db.execute(
                    sql: """
                    INSERT OR IGNORE INTO watch_message_journal(
                        command_id, admitted_at_ms, expires_at_ms, phase, receipt_destination)
                    VALUES (?, ?, ?, 'tombstone', 'phone')
                    """,
                    arguments: [original.id, self.now, self.now + AurotroneWatchChatDeliveryCodec.lifetimeMs])
            }
            _ = try await self.journal.pruneExpired(nowMs: self.now + AurotroneWatchChatDeliveryCodec.lifetimeMs)
            #expect(try await self.databases.stateQueue.read { db in
                try Table("watch_message_journal").exists(db, key: original.id)
            })
            #expect(try await self.journal.entries().contains { $0.commandId == saved.commandId })
            try self.databases.removeGatewayData(gatewayID: "gw-a")
            try self.databases.stageGatewayRemoval(gatewayID: "gw-b")
        } else {
            try await self.databases.stateQueue.write { db in
                try db.execute(
                    sql: "DELETE FROM watch_message_journal WHERE command_id = ?",
                    arguments: [saved.commandId])
            }
        }
        let reopened = try AurotroneClientDatabases(directoryURL: self.directory, registeredGatewayIDs: [])
        defer { try? reopened.close() }
        try await reopened.watchMessages.importLegacy(snapshot, nowMs: self.now)
        let remaining = try await reopened.watchMessages.entries()
        #expect(remaining.compactMap(\.displayText) == [changed.text])
        #expect(!remaining.contains { $0.commandId == original.id })
        let held = try #require(remaining.first { $0.displayText == changed.text })
        #expect(try await reopened.watchMessages.discard(id: held.commandId, exactOwner: held.owner) == .applied)
        try await reopened.watchMessages.importLegacy(snapshot, nowMs: self.now)
        #expect(try await reopened.watchMessages.entries().compactMap(\.displayText).isEmpty)
    }

    @Test(arguments: [false, true])
    func `a conflicting legacy copy leaves the saved message alone and allows the next send`(
        hasModernCommand: Bool) async throws
    {
        let original = AurotroneWatchMessageLegacyImport.Message(
            id: "conflicting", gatewayStableID: "gw-a", text: "original", submittedAtMs: 1)
        if hasModernCommand {
            let command = try await self.command(id: original.id, text: "modern command")
            _ = try await self.journal.admit(command, nowMs: self.now)
        } else {
            try await self.journal.importLegacy(.init(messages: [original], recentMessageIDs: []), nowMs: self.now)
        }
        let changed = AurotroneWatchMessageLegacyImport.Message(
            id: original.id, gatewayStableID: "gw-b", text: "changed", submittedAtMs: 1)
        let fresh = AurotroneWatchMessageLegacyImport.Message(
            id: "batch-new", gatewayStableID: "gw-a", text: "new text", submittedAtMs: nil)
        let source = AurotroneWatchMessageLegacyImport(
            messages: hasModernCommand ? [original, changed, fresh] : [changed, fresh], recentMessageIDs: [original.id])
        let held = try await self.journal.importLegacy(source, nowMs: self.now)
        #expect(held.compactMap(\.displayText) == (hasModernCommand ? [original.text, changed.text] : [changed.text]))
        let after = try await self.journal.entries()
        #expect(after.contains { $0.displayText == (hasModernCommand ? "modern command" : original.text) })
        if !hasModernCommand {
            #expect(try await self.databases.stateQueue.read { db in
                try Table("watch_message_journal").exists(db, key: original.id)
            })
            let staleOwner = AurotroneWatchMessageOwner(gatewayStableID: "gw-a", routeGeneration: nil)
            #expect(try await self.journal.discard(id: original.id, exactOwner: staleOwner) == .superseded)
            let collision = try await self.command(id: original.id)
            await #expect(throws: AurotroneWatchChatDeliveryError.self) {
                _ = try await self.journal.admit(collision, nowMs: self.now)
            }
        }
        #expect(after.first { $0.commandId == fresh.id }?.displayText == fresh.text)
        let next = try await self.command(id: "next-watch-send")
        #expect(try await self.journal.admit(next, nowMs: self.now).phase == .queued)
        let bareID = AurotroneWatchMessageLegacyImport(messages: [], recentMessageIDs: [original.id])
        try await self.journal.importLegacy(bareID, nowMs: self.now)
        #expect(try await self.journal.entries().contains {
            $0.displayText == (hasModernCommand ? "modern command" : original.text) &&
                $0.phase == (hasModernCommand ? .queued : .needsReview)
        })
        let retirement = AurotroneWatchMessageLegacyImport(messages: [original], recentMessageIDs: [original.id])
        #expect(try await self.journal.importLegacy(retirement, nowMs: self.now) == held)
        let remaining = try await self.journal.entries()
        #expect(remaining.contains { $0.displayText == original.text })
        let saved = try #require(remaining.first { $0.commandId == original.id })
        #expect(saved.phase == (hasModernCommand ? .queued : .tombstone))
    }

    @Test(arguments: ["modern", "same batch", "ID-only receipt", "reused after expiry"])
    func `an ambiguous retirement preserves every disputed legacy body`(history: String) async throws {
        let first = AurotroneWatchMessageLegacyImport.Message(
            id: "shared", gatewayStableID: "gw-a", text: "First", submittedAtMs: 1)
        let second = AurotroneWatchMessageLegacyImport.Message(
            id: first.id, gatewayStableID: "gw-b", text: "Second", submittedAtMs: 2)
        if history == "ID-only receipt" || history == "reused after expiry" {
            try await self.journal.importLegacy(.init(messages: [], recentMessageIDs: [first.id]), nowMs: 0)
        }
        let hasModernCommand = history == "modern" || history == "reused after expiry"
        if hasModernCommand {
            _ = try await self.journal.pruneExpired(nowMs: self.now)
            _ = try await self.journal.admit(self.command(id: first.id), nowMs: self.now)
        }
        let messages = hasModernCommand ? [first] : [first, second]
        let held = try await self.journal.importLegacy(
            .init(messages: messages, recentMessageIDs: [first.id]), nowMs: self.now)
        #expect(held.compactMap(\.displayText) == messages.map(\.text))
        if history == "ID-only receipt" {
            let later = AurotroneWatchMessageLegacyImport.Message(
                id: first.id, gatewayStableID: "gw-a", text: "Third", submittedAtMs: 3)
            let recovered = try await self.journal.importLegacy(
                .init(messages: [later], recentMessageIDs: []), nowMs: self.now)
            #expect(recovered.compactMap(\.displayText) == [first.text, second.text, later.text])
        }
    }

    @Test func `an expired modern row cannot consume the only legacy body`() async throws {
        let command = try await self.command()
        _ = try await self.journal.admit(command, nowMs: self.now)
        let note = AurotroneWatchMessageLegacyImport.Message(
            id: command.commandId, gatewayStableID: "gw-a", text: "Only old text", submittedAtMs: nil)
        let source = AurotroneWatchMessageLegacyImport(messages: [note], recentMessageIDs: [])
        let held = try await self.journal.importLegacy(source, nowMs: command.expiresAtMs)
        #expect(try await self.journal.pruneExpired(nowMs: command.expiresAtMs) == 1)
        #expect(try await self.journal.importLegacy(source, nowMs: command.expiresAtMs) == held)
        let recovered = try #require(try await self.journal.entries().first)
        #expect(recovered.displayText == note.text)
        #expect(recovered.phase == .needsReview)
    }

    @Test(arguments: [false, true])
    func `unseen legacy messages from a forgotten Gateway remain recoverable across re-pair`(
        repaired: Bool) async throws
    {
        try await self.journal.importLegacy(.init(messages: [], recentMessageIDs: []), nowMs: self.now)
        try self.databases.removeGatewayData(gatewayID: "gw-forgotten")
        if repaired {
            _ = try await self.context(gatewayID: "gw-forgotten")
        }
        let fresh = AurotroneWatchMessageLegacyImport.Message(
            id: "other-gateway", gatewayStableID: "gw-a", text: "independent text", submittedAtMs: nil)
        let ambiguous = AurotroneWatchMessageLegacyImport.Message(
            id: "unseen-before-forget", gatewayStableID: "gw-forgotten", text: "preserve source", submittedAtMs: nil)
        let source = AurotroneWatchMessageLegacyImport(messages: [fresh, ambiguous], recentMessageIDs: [])
        let held = try await self.journal.importLegacy(source, nowMs: self.now)
        #expect(held.compactMap(\.displayText) == [ambiguous.text])
        #expect(try await self.journal.importLegacy(source, nowMs: self.now) == held)
        #expect(try await self.journal.entries().contains { $0.commandId == fresh.id && $0.phase == .needsReview })
    }

    @Test func `legacy import identities preserve exact UTF8 bytes`() async throws {
        let first = AurotroneWatchMessageLegacyImport.Message(
            id: "legacy-\u{E9}", gatewayStableID: "gw-a", text: "first", submittedAtMs: nil)
        let second = AurotroneWatchMessageLegacyImport.Message(
            id: "legacy-e\u{301}", gatewayStableID: "gw-a", text: "second", submittedAtMs: nil)
        try await self.journal.importLegacy(.init(messages: [first], recentMessageIDs: []), nowMs: self.now)
        try await self.journal.importLegacy(.init(messages: [second], recentMessageIDs: []), nowMs: self.now)
        let entries = try await self.journal.entries()
        #expect(entries.count == 2)
        #expect(Set(entries.map(\.id)).count == entries.count)
        #expect(Set(entries.map(\.id)) == [Data(first.id.utf8), Data(second.id.utf8)])
        #expect(entries.first { $0.id == Data(first.id.utf8) }?.displayText == first.text)
        #expect(entries.first { $0.id == Data(second.id.utf8) }?.displayText == second.text)
    }

    @Test func `failed legacy import commits neither partial rows nor its marker`() async throws {
        let snapshot = AurotroneWatchMessageLegacyImport(messages: [
            .init(id: "first", gatewayStableID: "gw-a", text: "first text", submittedAtMs: nil),
            .init(id: "reject", gatewayStableID: "gw-a", text: "second text", submittedAtMs: nil),
        ], recentMessageIDs: [])
        try await databases.stateQueue.write { db in
            try db.execute(sql: """
            CREATE TRIGGER reject_watch_import BEFORE INSERT ON watch_message_journal
            WHEN NEW.command_id = 'reject' BEGIN SELECT RAISE(ABORT, 'fixture failure'); END;
            """)
        }
        await #expect(throws: DatabaseError.self) { try await self.journal.importLegacy(snapshot, nowMs: self.now) }
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await self.journal.route(gatewayStableID: "gw-a")
        }
        #expect(try await self.journal.entries().isEmpty)
        try await databases.stateQueue.write { db in try db.execute(sql: "DROP TRIGGER reject_watch_import") }
        try await self.journal.importLegacy(snapshot, nowMs: self.now)
        #expect(try await self.journal.entries().count == 2)
    }

    @Test func `Watch expiry never renews a replayed command`() async throws {
        let input = try await command()
        _ = try await self.journal.admit(input, nowMs: self.now)
        #expect(try await self.journal.pruneExpired(nowMs: input.expiresAtMs) == 1)
        await #expect(throws: AurotroneWatchChatDeliveryError.self) {
            _ = try await self.journal.admit(input, nowMs: input.expiresAtMs)
        }
        let future = AurotroneWatchChatDeliveryCommand(
            context: input.context, commandId: "future",
            submittedAtMs: self.now + AurotroneWatchChatDeliveryCodec.maxFutureSkewMs + 1,
            body: .chat(text: "future"))
        await #expect(throws: AurotroneWatchChatDeliveryError.self) { _ = try await self.journal.admit(
            future,
            nowMs: self.now) }
        #expect(try await self.journal.entries().isEmpty)
    }

    @Test(.timeLimit(
        .minutes(
            1))) func `Watch list observation includes committed admissions and trigger based Forget`() async throws
    {
        let input = try await command()
        let observation = try await self.journal.changes()
        var changes = observation.makeAsyncIterator()
        #expect(try await changes.next() == [])
        _ = try await self.journal.admit(input, nowMs: self.now)
        #expect(try await changes.next()?.map(\.commandId) == [input.commandId])
        try databases.removeGatewayData(gatewayID: "gw-a")
        #expect(try await changes.next() == [])
    }

    @Test func `Watch pending capacity rejects before admission and accepted work frees a slot`() async throws {
        let target = try await context()
        for index in 0..<AurotroneWatchChatDeliveryCodec.maxPendingCommands {
            _ = try await self.journal.admit(
                .init(
                    context: target, commandId: "queued-\(index)", submittedAtMs: self.now, body: .chat(
                        text: "queued")),
                nowMs: self.now)
        }
        let extra = AurotroneWatchChatDeliveryCommand(
            context: target, commandId: "overflow", submittedAtMs: now, body: .chat(text: "overflow"))
        await #expect(throws: AurotroneWatchChatDeliveryError.self) { _ = try await self.journal.admit(
            extra,
            nowMs: self.now) }
        #expect(try await self.journal.entries().count == AurotroneWatchChatDeliveryCodec.maxPendingCommands)
        let first = try #require(try await journal.entries().first?.command)
        let claimed = try #require(try await journal.claim(
            first,
            nowMs: self.now))
        #expect(try await self.journal.recordAccepted(claimed, runID: "accepted") == .applied)
        #expect(try await self.journal.admit(extra, nowMs: self.now).commandId == "overflow")
    }

    @Test func `changed routing settles a queued Watch command without dispatch`() async throws {
        let input = try await command()
        _ = try await self.journal.admit(input, nowMs: self.now)
        try await store
            .storeSessionRoutingIdentity(#require(AurotroneChatSessionRoutingIdentity(contract: "global|main|other")))
        #expect(try await self.journal.claim(
            input,
            nowMs: self.now) == nil)
        let receipt = try #require(try await journal.pendingReceipts().first?.receipt)
        let outcome = try #require(receipt.terminal?.outcome)
        guard case let .failed(code, _) = outcome else {
            Issue.record("A changed routing contract must settle visibly")
            return
        }
        #expect(code == "routing_changed")
        #expect(try await self.journal.admit(input, nowMs: self.now + 1).receipt == receipt)
    }

    @Test func `pending Forget does not block interrupted retirement on another Gateway`() async throws {
        let first = try await self.command(id: "interrupted-a", gatewayID: "gw-a")
        let second = try await self.command(id: "interrupted-b", gatewayID: "gw-b")
        _ = try await self.claim(first)
        _ = try await self.claim(second)
        try self.databases.stageGatewayRemoval(gatewayID: "gw-a")
        let reopened = try AurotroneClientDatabases(directoryURL: self.directory)
        defer { try? reopened.close() }
        try await reopened.watchMessages.recoverInterruptedWork(nowMs: self.now)
        let recovered = try await reopened.watchMessages.pendingReceipts()
        #expect(Set(recovered.map(\.commandId)) == [first.commandId, second.commandId])
        for entry in recovered {
            let outcome = try #require(entry.receipt?.terminal?.outcome)
            guard case .uncertain = outcome else {
                Issue.record("Interrupted retirement must not assert execution or discard user text")
                return
            }
            #expect(entry.displayText != nil)
        }
        try self.databases.cancelGatewayRemoval(gatewayID: "gw-a")
        try await reopened.watchMessages.recoverInterruptedWork(nowMs: self.now)
        #expect(try await reopened.watchMessages.claim(
            first, nowMs: self.now) == nil)
    }

    @Test(arguments: [
        false,
        true,
    ]) func `first Watch journal use prunes expired fresh copies`(subscription: Bool) async throws {
        let target = try await self.context()
        let past = self.now - AurotroneWatchChatDeliveryCodec.lifetimeMs - 1000
        let input = AurotroneWatchChatDeliveryCommand(
            context: target, commandId: "expired-before-open", submittedAtMs: past,
            body: .chat(text: "expired fixture"))
        _ = try await self.journal.admit(input, nowMs: past)
        let entries: [AurotroneWatchMessageEntry]
        if subscription {
            let observation = try await self.journal.changes()
            var changes = observation.makeAsyncIterator()
            entries = try #require(try await changes.next())
        } else {
            entries = try await self.journal.entries()
        }
        #expect(entries.isEmpty)
        let remaining = try await self.databases.stateQueue.read { db in
            try Int.fetchOne(db, sql: "SELECT COUNT(*) FROM watch_message_journal")
        }
        #expect(remaining == 0)
    }

    @Test func `actual v8 migrations reopen the additive Watch schema and preserve its generation`() async throws {
        let input = try await command()
        _ = try await self.journal.admit(input, nowMs: self.now)
        let older = try DatabaseQueue(path: directory
            .appendingPathComponent(AurotroneClientDatabases.clientStateFilename).path)
        defer { try? older.close() }
        var migrator = DatabaseMigrator()
        AurotroneClientDatabases.registerClientStateMigrationsV1ThroughV5(&migrator)
        AurotroneClientDatabases.registerClientStateMigrationsV6ThroughV8(&migrator)
        try migrator.migrate(older)
        // The unchanged routing writer names its fields, so an older refresh
        // preserves the generation that only the new Watch flow understands.
        try await store
            .storeSessionRoutingIdentity(#require(AurotroneChatSessionRoutingIdentity(contract: "per-sender|main|main")))
        let generation = try await older.read { db in
            try String.fetchOne(
                db,
                sql: "SELECT watch_route_generation FROM gateway_routing_identity WHERE gateway_id = 'gw-a'")
        }
        #expect(generation == input.context.routeGeneration)
        try databases.removeGatewayData(gatewayID: "gw-a")
        let remaining = try await older.read { db in try Int.fetchOne(
            db,
            sql: "SELECT COUNT(*) FROM watch_message_journal") }
        #expect(remaining == 0)
    }
}
