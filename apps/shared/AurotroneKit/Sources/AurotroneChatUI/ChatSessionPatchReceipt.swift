public struct AurotroneChatSessionPatchReceipt: Decodable, Sendable {
    public struct Entry: Decodable, Sendable {
        let sessionId: String
        let label: String?
        let category: String?
        let color: String?
        let pinned: Bool?
        let pinnedAt: Double?
        let snoozedUntil: Double?
        let snoozedAt: Double?
        let archivedAt: Double?
        let archivedBy: AurotroneChatSessionEntry.CreatedActor?
        let archiveReason: String?
        let updatedAt: Double?
        let createdAt: Double?
        let lastReadAt: Double?
        let markedUnreadAt: Double?
        let lastInteractionAt: Double?
        let lastActivityAt: Double?
        let agentStatus: AurotroneChatSessionAgentStatus?
    }

    let key: String
    let entry: Entry
    let archiveUndoToken: String?
    var agentID: String?

    private enum CodingKeys: String, CodingKey { case key, entry, archiveUndoToken }

    func matches(_ row: AurotroneChatSessionEntry) -> Bool {
        self.key == row.key && self.entry.sessionId == row.sessionId &&
            self.agentID == (AurotroneChatSessionKey.agentID(from: row.key) ?? row.agentId)
    }

    @MainActor
    func applying(
        field: AurotroneChatSessionSidebarData.Field,
        to row: AurotroneChatSessionEntry) -> AurotroneChatSessionEntry
    {
        var row = row
        switch field {
        case .label:
            row.label = self.entry.label
        case .category: row.category = self.entry.category
        case .color: row.color = self.entry.color
        case .pinned:
            // Older Gateways returned a timestamp instead of a personal pin flag.
            row.pinned = self.entry.pinned ?? (self.entry.pinnedAt != nil)
            row.pinnedAt = self.entry.pinnedAt
        case .archived:
            row.archived = self.entry.archivedAt != nil
            row.archivedAt = self.entry.archivedAt
            row.archivedBy = self.entry.archivedBy
            row.archiveReason = self.entry.archiveReason
        case .snoozed:
            row.snoozedUntil = self.entry.snoozedUntil
            row.snoozedAt = self.entry.snoozedAt
        case .unread:
            guard (row.updatedAt ?? 0) <= (self.entry.updatedAt ?? 0) else { return row }
            // src/shared/session-unread.ts:3 derives unread from the acknowledged entry, not the requested value.
            let baseline = self.entry.lastReadAt ?? self.entry.createdAt
            row.unread = self.entry.markedUnreadAt != nil || baseline.map {
                max(self.entry.lastInteractionAt ?? 0, self.entry.lastActivityAt ?? 0) > $0
            } == true
            row.lastReadAt = self.entry.lastReadAt
            row.markedUnreadAt = self.entry.markedUnreadAt
            row.agentStatus = self.entry.agentStatus
        }
        return row
    }
}
