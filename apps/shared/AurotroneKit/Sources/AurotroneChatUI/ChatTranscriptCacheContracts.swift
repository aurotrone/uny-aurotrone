import Foundation

/// Read-only offline cache seam for chat sessions and transcripts.
///
/// The cache only pre-paints cold opens and covers offline browsing; connected
/// reads always come from the gateway and replace cached content wholesale.
/// Implementations must scope every row by gateway and agent identity so one
/// shared installation database can safely serve all paired gateways.
public protocol AurotroneChatTranscriptCache: Sendable {
    func loadSessions() async -> [AurotroneChatSessionEntry]
    func loadSessions(agentID: String?) async -> [AurotroneChatSessionEntry]
    func loadTranscript(sessionKey: String) async -> [AurotroneChatMessage]
    func loadTranscript(sessionKey: String, agentID: String?) async -> [AurotroneChatMessage]
    func storeSessions(_ sessions: [AurotroneChatSessionEntry]) async
    func storeSessions(_ sessions: [AurotroneChatSessionEntry], agentID: String?) async
    /// Canonical gateway rows can prove that an ambiguously delivered local
    /// command landed after cancellation and must override local suppression.
    func storeCanonicalTranscript(
        sessionKey: String,
        agentID: String?,
        messages: [AurotroneChatMessage],
        canonicalMessageIdempotencyKeys: Set<String>) async
    /// Synchronous observation closes the session.message -> cancellation
    /// race before asynchronous SQLite confirmation starts.
    func observeCanonicalMessageIdempotencyKeys(_ keys: Set<String>)
}

extension AurotroneChatTranscriptCache {
    public func loadSessions(agentID: String?) async -> [AurotroneChatSessionEntry] {
        // Legacy conformers have no agent partition. Scoped access must fail
        // closed or an ownerless roster can cross an agent switch.
        guard agentID == nil else { return [] }
        return await self.loadSessions()
    }

    public func storeSessions(_ sessions: [AurotroneChatSessionEntry], agentID: String?) async {
        guard agentID == nil else { return }
        await self.storeSessions(sessions)
    }

    public func loadTranscript(sessionKey: String, agentID: String?) async -> [AurotroneChatMessage] {
        guard agentID == nil else { return [] }
        return await self.loadTranscript(sessionKey: sessionKey)
    }

    public func observeCanonicalMessageIdempotencyKeys(_: Set<String>) {}
}

/// Durable branch ownership is scoped exactly like outbox delivery routing.
public struct AurotroneChatOutboxScope: Hashable, Sendable {
    public let sessionKey: String
    public let agentID: String?

    public init(sessionKey: String, agentID: String?) {
        self.sessionKey = sessionKey
        self.agentID = ChatPayloadDecoding.trimmedNonEmptyString(agentID)?.lowercased()
    }
}

/// Persisted branch ownership captured before bootstrap can advance the transcript tip.
public struct AurotroneChatOutboxBranchState: Equatable, Sendable {
    public let epoch: Int
    public let lastActiveLeafEntryID: String?
    public let hadPendingCommands: Bool
    public let switchPendingSince: TimeInterval?
    public let needsReconciliation: Bool
    public let revision: Int

    public init(
        epoch: Int,
        lastActiveLeafEntryID: String?,
        hadPendingCommands: Bool = false,
        switchPendingSince: TimeInterval? = nil,
        needsReconciliation: Bool = false,
        revision: Int = 0)
    {
        self.epoch = epoch
        self.lastActiveLeafEntryID = lastActiveLeafEntryID
        self.hadPendingCommands = hadPendingCommands
        self.switchPendingSince = switchPendingSince
        self.needsReconciliation = needsReconciliation
        self.revision = revision
    }
}

public struct AurotroneChatOutboxRetryExpectation: Equatable, Sendable {
    public let attemptVersion: Int
    public let retryCount: Int
    public let lastError: String?

    public init(attemptVersion: Int, retryCount: Int, lastError: String?) {
        self.attemptVersion = attemptVersion
        self.retryCount = retryCount
        self.lastError = lastError
    }
}

/// One attachment captured with a durable chat command.
public struct AurotroneChatOutboxAttachment: Codable, Hashable, Sendable {
    public let type: String
    public let mimeType: String
    public let fileName: String
    public let data: Data
    public let durationSeconds: Double?

    public init(
        type: String,
        mimeType: String,
        fileName: String,
        data: Data,
        durationSeconds: Double? = nil)
    {
        self.type = type
        self.mimeType = mimeType
        self.fileName = fileName
        self.data = data
        self.durationSeconds = durationSeconds
    }
}

/// One durable queued chat command. `id` is the client UUID
/// that becomes the transport idempotency key on flush, so at-least-once
/// delivery stays safe across retries and app restarts.
///
/// Naming mirrors the watch-side `QueuedCommand` shape (WatchChatCoordinator)
/// so the two queues can merge into one owner later.
public struct AurotroneChatOutboxCommand: Hashable, Sendable, Identifiable {
    static let legacyUnboundRoutingContract = "legacy-unbound"

    public enum Status: String, Sendable {
        case queued
        case sending
        case awaitingConfirmation = "awaiting_confirmation"
        case failed
    }

    public let id: String
    /// Presentation/cache key captured when the user queued the command.
    public let sessionKey: String
    /// Canonical transport key captured at enqueue time. This must never be
    /// re-resolved from a mutable main/default alias during reconnect.
    public let deliverySessionKey: String
    /// Gateway main-routing contract (scope, main key, default agent) captured
    /// with the command. A changed contract must fail closed before replay.
    public let routingContract: String?
    /// Durable routing owner, required for the literal `global` session and
    /// retained for ownership checks on canonical agent-scoped keys.
    public let agentID: String?
    /// Local branch generation captured when this delivery attempt was queued.
    public let branchEpoch: Int
    /// Scope epoch observed alongside this row snapshot.
    public let scopeBranchEpoch: Int?
    public let text: String
    /// Attachment bytes remain owned by SQLite until canonical history proves
    /// delivery or the user explicitly deletes the command.
    public let attachments: [AurotroneChatOutboxAttachment]
    /// Thinking level captured when the command was queued, so a later flush
    /// never borrows the setting of whichever session is visible then.
    public let thinking: String
    /// A per-message choice; nil leaves the Gateway's session queue mode in charge.
    public let queueMode: AurotroneChatQueueMode?
    /// The recorded message this one replies to, sent as `chat.send` `replyToId`.
    public let replyToId: String?
    /// Permission and tool state captured with this command. Durable replay
    /// must use this command-owned fence, never the currently visible session.
    public let expectedSessionSettings: AurotroneChatSessionSettingsExpectation?
    /// Seconds since 1970; flush order is strictly ascending `createdAt`.
    public let createdAt: Double
    public var status: Status
    /// Immutable ownership token for one delivery lifecycle. Every automatic
    /// or user-initiated retry increments it before another send can start.
    public let attemptVersion: Int
    public var retryCount: Int
    public var lastError: String?

    public init(
        id: String,
        sessionKey: String,
        deliverySessionKey: String? = nil,
        routingContract: String? = nil,
        agentID: String? = nil,
        branchEpoch: Int = 0,
        scopeBranchEpoch: Int? = nil,
        text: String,
        attachments: [AurotroneChatOutboxAttachment] = [],
        thinking: String,
        queueMode: AurotroneChatQueueMode? = nil,
        replyToId: String? = nil,
        expectedSessionSettings: AurotroneChatSessionSettingsExpectation? = nil,
        createdAt: Double,
        status: Status,
        attemptVersion: Int = 1,
        retryCount: Int,
        lastError: String?)
    {
        self.id = id
        self.sessionKey = sessionKey
        self.deliverySessionKey = deliverySessionKey?.trimmingCharacters(in: .whitespacesAndNewlines) ?? sessionKey
        self.routingContract = ChatPayloadDecoding.trimmedNonEmptyString(routingContract)
        self.agentID = ChatPayloadDecoding.trimmedNonEmptyString(agentID)?.lowercased()
        self.branchEpoch = branchEpoch
        self.scopeBranchEpoch = scopeBranchEpoch ?? branchEpoch
        self.text = text
        self.attachments = attachments
        self.thinking = thinking
        self.queueMode = queueMode
        self.replyToId = ChatPayloadDecoding.trimmedNonEmptyString(replyToId)
        self.expectedSessionSettings = expectedSessionSettings
        self.createdAt = createdAt
        self.status = status
        self.attemptVersion = attemptVersion
        self.retryCount = retryCount
        self.lastError = lastError
    }
}

public enum AurotroneChatOutboxUpdateResult: Equatable, Sendable {
    case updated
    case confirmed
    case missing
    case superseded
    case unavailable
}

public enum AurotroneChatOutboxChange: Equatable, Sendable {
    case canceled(gatewayID: String, id: String)
    case confirmed(gatewayID: String, id: String)
    case invalidated(gatewayID: String, scope: AurotroneChatOutboxScope)

    var gatewayID: String {
        switch self {
        case let .canceled(gatewayID, _), let .confirmed(gatewayID, _), let .invalidated(gatewayID, _):
            gatewayID
        }
    }
}

/// Durable offline outbox for chat commands. Implementations expose one
/// gateway-scoped facade over installation-wide client state so queued sends
/// survive app restarts and flush on reconnect.
public protocol AurotroneChatCommandOutbox: Sendable {
    /// Returns false when the row or attachment-byte budget is full, or
    /// storage is unavailable; callers surface that instead of dropping text.
    func enqueueCommand(_ command: AurotroneChatOutboxCommand) async -> Bool
    /// Gateway-scoped rows in `createdAt` order. Applies the staleness gate:
    /// old queued or unconfirmed rows become failed so reconnect never sends
    /// stale or ambiguously delivered commands silently.
    func loadCommands() async -> [AurotroneChatOutboxCommand]
    /// Availability-aware read used by the FIFO restoration gate. Nil means
    /// storage was not readable, not that the queue was empty.
    func loadCommandsIfAvailable() async -> [AurotroneChatOutboxCommand]?
    /// Payload-free observation with the same staleness and availability semantics.
    func loadCommandStatusesIfAvailable() async -> [(id: String, status: AurotroneChatOutboxCommand.Status)]?
    /// Crash safety: rows stuck in 'sending' from a previous process become
    /// failed once per store lifetime. Delivery is ambiguous after a crash,
    /// so only explicit user retry may replay them; acknowledged rows stay
    /// awaiting canonical history confirmation.
    /// Returns false while storage is unavailable so callers can retry later.
    @discardableResult
    func recoverInterruptedSends() async -> Bool
    /// Atomically claims the oldest queued row when no other row is sending.
    /// Nil means another flusher owns the queue or no deliverable row remains.
    func claimNextCommand() async -> AurotroneChatOutboxCommand?
    /// Safe automatic retry: only the completing attempt may requeue the row,
    /// and a successful requeue mints the next attempt version atomically.
    func markCommandQueued(
        id: String,
        attemptVersion: Int,
        retryCount: Int,
        lastError: String?) async -> AurotroneChatOutboxUpdateResult
    func markCommandAwaitingConfirmation(
        id: String,
        attemptVersion: Int) async -> AurotroneChatOutboxUpdateResult
    /// Result-bearing terminal transition for callers that must stop their
    /// FIFO when durable storage is unavailable.
    func markCommandFailedIfPresent(
        id: String,
        attemptVersion: Int,
        retryCount: Int,
        lastError: String?) async -> AurotroneChatOutboxUpdateResult
    /// Captures the persisted scope state before bootstrap history can advance its tip.
    func branchState(for scope: AurotroneChatOutboxScope) async -> AurotroneChatOutboxBranchState?
    /// Installs the cross-view-model transcript-mutation barrier only when no
    /// delivery is already unresolved for the scope.
    func beginBranchSwitch(_ scope: AurotroneChatOutboxScope) async -> Bool
    /// Rolls back a barrier when the server rejected the switch.
    func cancelBranchSwitch(_ scope: AurotroneChatOutboxScope) async -> Bool
    /// The server changed the branch but local refresh failed; block replay
    /// until reconciliation establishes the active leaf.
    func demoteBranchSwitchToReconcile(_ scope: AurotroneChatOutboxScope) async -> Bool
    /// Reconciles a bootstrap branch snapshot before automatic replay is enabled.
    /// A nil active leaf represents a successfully listed empty transcript.
    func reconcileBranchScope(
        _ scope: AurotroneChatOutboxScope,
        previousState: AurotroneChatOutboxBranchState,
        activeLeafEntryID: String?,
        branchLeafEntryIDs: Set<String>,
        activeTranscriptEntryIDs: Set<String>,
        lastError: String) async -> [AurotroneChatOutboxCommand]?
    /// Atomically records a confirmed server-side branch change and parks rows
    /// stamped with the superseded generation.
    func confirmBranchChange(
        _ scope: AurotroneChatOutboxScope,
        activeLeafEntryID: String,
        lastError: String) async -> [AurotroneChatOutboxCommand]?
    /// Advances the observed transcript tip only while branch ownership still
    /// matches the epoch captured by the caller.
    func updateLastActiveLeafEntryID(
        _ leafEntryID: String,
        expectedEpoch: Int,
        for scope: AurotroneChatOutboxScope) async -> Bool
    /// Retry only if the failed row still matches the version shown to the user.
    /// The default fails closed so a store cannot bypass branch-change parking.
    func markCommandRetriedIfPresent(
        id: String,
        expectation: AurotroneChatOutboxRetryExpectation,
        agentID: String?,
        deliverySessionKey: String,
        routingContract: String,
        expectedSessionSettings: AurotroneChatSessionSettingsExpectation,
        replacementID: String?) async -> AurotroneChatOutboxUpdateResult
    /// Persistently parks automatic replay after a failed settings mutation.
    func parkQueuedCommands(
        in scope: AurotroneChatOutboxScope,
        lastError: String) async -> Bool
    /// User cancellation succeeds only before a sender claims the row. The
    /// status predicate is the cross-view-model cancellation boundary.
    func cancelCommand(id: String) async -> AurotroneChatOutboxUpdateResult
    /// Canonical gateway history may complete the matching attempt, including
    /// a sending row whose request ACK was lost.
    func confirmCommand(id: String, attemptVersion: Int) async -> AurotroneChatOutboxUpdateResult
    /// The Gateway cancelled this exact input. Remove its local echo in every observing view.
    func confirmCancellation(id: String, attemptVersion: Int) async -> AurotroneChatOutboxUpdateResult
    /// Cross-view-model invalidation.
    func changes() -> AsyncStream<AurotroneChatOutboxChange>
}

extension AurotroneChatCommandOutbox {
    public func confirmCancellation(id _: String, attemptVersion _: Int) async -> AurotroneChatOutboxUpdateResult {
        .unavailable
    }

    public func parkQueuedCommands(
        in _: AurotroneChatOutboxScope,
        lastError _: String) async -> Bool
    {
        false
    }

    public func markCommandQueued(
        id _: String,
        attemptVersion _: Int,
        retryCount _: Int,
        lastError _: String?) async -> AurotroneChatOutboxUpdateResult
    {
        .unavailable
    }

    public func markCommandAwaitingConfirmation(
        id _: String,
        attemptVersion _: Int) async -> AurotroneChatOutboxUpdateResult
    {
        .unavailable
    }

    public func markCommandFailedIfPresent(
        id _: String,
        attemptVersion _: Int,
        retryCount _: Int,
        lastError _: String?) async -> AurotroneChatOutboxUpdateResult
    {
        .unavailable
    }

    public func confirmCommand(
        id _: String,
        attemptVersion _: Int) async -> AurotroneChatOutboxUpdateResult
    {
        .unavailable
    }

    public func branchState(for _: AurotroneChatOutboxScope) async -> AurotroneChatOutboxBranchState? {
        nil
    }

    public func beginBranchSwitch(_: AurotroneChatOutboxScope) async -> Bool {
        false
    }

    public func cancelBranchSwitch(_: AurotroneChatOutboxScope) async -> Bool {
        false
    }

    public func demoteBranchSwitchToReconcile(_: AurotroneChatOutboxScope) async -> Bool {
        false
    }

    public func reconcileBranchScope(
        _: AurotroneChatOutboxScope,
        previousState _: AurotroneChatOutboxBranchState,
        activeLeafEntryID _: String?,
        branchLeafEntryIDs _: Set<String>,
        activeTranscriptEntryIDs _: Set<String>,
        lastError _: String) async -> [AurotroneChatOutboxCommand]?
    {
        nil
    }

    public func confirmBranchChange(
        _: AurotroneChatOutboxScope,
        activeLeafEntryID _: String,
        lastError _: String) async -> [AurotroneChatOutboxCommand]?
    {
        nil
    }

    public func updateLastActiveLeafEntryID(
        _: String,
        expectedEpoch _: Int,
        for _: AurotroneChatOutboxScope) async -> Bool
    {
        false
    }

    // periphery:ignore - protocol-typed callers require this forwarding convenience overload.
    public func markCommandRetriedIfPresent(
        id _: String,
        expectation _: AurotroneChatOutboxRetryExpectation,
        agentID _: String?,
        deliverySessionKey _: String,
        routingContract _: String,
        expectedSessionSettings _: AurotroneChatSessionSettingsExpectation,
        replacementID _: String? = nil) async -> AurotroneChatOutboxUpdateResult
    {
        .unavailable
    }
}

/// The last known look of one agent on one Gateway, so a cold start can draw the agent's name
/// and avatar before `agents.list` and `agent.identity.get` answer.
public struct AurotroneChatCachedAgentIdentity: Equatable, Sendable {
    public let agentID: String
    public let rosterName: String?
    public let identityName: String?
    public let emoji: String?
    public let isDefault: Bool
    public let avatar: Data?

    public init(
        agentID: String,
        rosterName: String?,
        identityName: String?,
        emoji: String?,
        isDefault: Bool,
        avatar: Data?)
    {
        self.agentID = agentID
        self.rosterName = rosterName
        self.identityName = identityName
        self.emoji = emoji
        self.isDefault = isDefault
        self.avatar = avatar
    }
}

public struct AurotroneChatSessionRoutingIdentity: Equatable, Sendable {
    public let scope: String
    public let mainSessionKey: String
    public let defaultAgentID: String
    public let contract: String

    public init?(contract: String?) {
        guard let components = AurotroneChatSessionRoutingContract.parse(contract) else { return nil }
        self.scope = components.scope
        self.mainSessionKey = components.mainKey
        self.defaultAgentID = components.defaultAgentID
        self.contract = "\(components.scope)|\(components.mainKey)|\(components.defaultAgentID)"
    }

    public init?(scope: String?, mainSessionKey: String?, defaultAgentID: String?) {
        guard let contract = AurotroneChatSessionRoutingContract.make(
            scope: scope,
            mainKey: mainSessionKey,
            defaultAgentID: defaultAgentID)
        else { return nil }
        self.init(contract: contract)
    }
}
