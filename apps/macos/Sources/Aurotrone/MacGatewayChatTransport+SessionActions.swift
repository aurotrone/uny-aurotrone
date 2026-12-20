import Foundation
import AurotroneChatUI

extension MacGatewayChatTransport {
    func loadAgents(onUpdate: @escaping AurotroneChatAgentCatalogUpdate) async throws {
        // The window's first catalog load can precede its event subscription connecting.
        let serverLease = try await self.connection.acquireServerLease()
        try await self.requireCurrentOutboxGateway()
        try await self.loadAgents(ifCurrentServerLease: serverLease, onUpdate: onUpdate)
    }

    private func loadAgents(
        ifCurrentServerLease serverLease: GatewayConnection.ServerLease,
        onUpdate: AurotroneChatAgentCatalogUpdate) async throws
    {
        try await AurotroneChatAgentsListResponse.load(
            request: self.leasedRequest(serverLease),
            isCurrent: { await self.connection.isCurrentServerLease(serverLease) },
            onUpdate: onUpdate)
    }

    func createSession(
        key: String,
        label: String?,
        agentID: String?,
        parentSessionKey: String?,
        worktree: Bool?,
        worktreeBaseRef: String?) async throws -> AurotroneChatCreateSessionResponse
    {
        guard let lease = await self.acquireNewSessionRouteLease() else {
            throw AurotroneChatTransportSendError.notDispatched
        }
        return try await lease.createSession(
            key: key,
            label: label,
            agentID: agentID,
            parentSessionKey: parentSessionKey,
            worktree: worktree,
            worktreeBaseRef: worktreeBaseRef)
    }

    func acquireNewSessionRouteLease() async -> AurotroneChatNewSessionRouteLease? {
        guard let serverLease = await self.connection.captureServerLease() else { return nil }
        guard await self.currentOutboxGatewayMatchesConnection() else { return nil }
        let request = self.leasedRequest(serverLease)
        return AurotroneChatNewSessionRouteLease(
            loadAgents: { onUpdate in
                try await self.loadAgents(ifCurrentServerLease: serverLease, onUpdate: onUpdate)
            },
            createSession: { key, label, explicitAgentID, parentSessionKey, worktree, worktreeBaseRef in
                let agentID = explicitAgentID
                    ?? AurotroneChatSessionKey.agentID(from: key)
                    ?? parentSessionKey.flatMap { AurotroneChatSessionKey.agentID(from: $0) }
                let createRequest = AurotroneChatGatewayRequests.createSession(
                    key: key,
                    agentID: agentID,
                    label: label,
                    parentSessionKey: parentSessionKey,
                    worktree: worktree,
                    worktreeBaseRef: worktreeBaseRef)
                let data = try await request(createRequest)
                return try JSONDecoder().decode(AurotroneChatCreateSessionResponse.self, from: data)
            })
    }

    func acquireSessionGroupsRouteLease() async -> AurotroneChatSessionGroupsRouteLease? {
        guard let serverLease = await self.connection.captureServerLease() else { return nil }
        guard await self.currentOutboxGatewayMatchesConnection() else { return nil }
        let request = self.leasedRequest(serverLease)
        return AurotroneChatSessionGroupsRouteLease(
            listGroups: {
                let data = try await request(AurotroneChatGatewayRequests.sessionGroupsList())
                return try JSONDecoder().decode(AurotroneChatSessionGroupsResponse.self, from: data)
            },
            putGroups: { names in
                let data = try await request(AurotroneChatGatewayRequests.sessionGroupsPut(names: names))
                return try JSONDecoder().decode(AurotroneChatSessionGroupsMutationResponse.self, from: data)
            },
            renameGroup: { name, to in
                let data = try await request(AurotroneChatGatewayRequests.sessionGroupsRename(name: name, to: to))
                return try JSONDecoder().decode(AurotroneChatSessionGroupsMutationResponse.self, from: data)
            },
            deleteGroup: { name in
                let data = try await request(AurotroneChatGatewayRequests.sessionGroupsDelete(name: name))
                return try JSONDecoder().decode(AurotroneChatSessionGroupsMutationResponse.self, from: data)
            })
    }

    func acquireSessionMutationRouteLease() async -> AurotroneChatSessionMutationRouteLease? {
        guard let serverLease = await self.connection.captureServerLease() else { return nil }
        guard await self.currentOutboxGatewayMatchesConnection() else { return nil }
        let unreadAckContract = await self.connection.supportsServerCapability(
            .sessionUnreadAckContract,
            ifCurrentServerLease: serverLease)
        let transport = self
        return await AurotroneChatSessionMutationRouteLease(
            sessionTarget: { transport.sessionTarget(for: $0) },
            unreadAckContract: unreadAckContract,
            allowPinWrites: self.connection.supportsServerCapability(
                .personalSessionPins,
                ifCurrentServerLease: serverLease) == true,
            receivesPatchReceipts: true,
            request: self.leasedRequest(serverLease))
    }

    func requestChatSessionAction(_ request: AurotroneChatGatewayRequest) async throws -> Data {
        guard let serverLease = await self.connection.captureServerLease() else {
            throw AurotroneChatTransportSendError.notDispatched
        }
        try await self.requireCurrentOutboxGateway()
        return try await self.connection.request(
            request,
            ifCurrentServerLease: serverLease)
    }

    private func leasedRequest(
        _ serverLease: GatewayConnection.ServerLease)
        -> @Sendable (AurotroneChatGatewayRequest) async throws -> Data
    {
        { request in
            try await self.connection.request(request, ifCurrentServerLease: serverLease)
        }
    }
}
