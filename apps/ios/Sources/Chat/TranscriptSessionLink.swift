import Foundation
import AurotroneChatUI
import AurotroneProtocol

extension NodeAppModel {
    func transcriptSessionLink(_ url: URL) -> AurotroneChatSessionLink? {
        let page = AuthenticatedControlUI.pageURL(config: self.activeGatewayConnectConfig, path: "", queryItems: [])
        let context = self.chatPresentation.viewModel?.sourceLinkContext ?? page.map {
            AurotroneChatSourceContext(gatewayURL: $0, basePath: $0.path(percentEncoded: true))
        }
        let mainKey = AurotroneChatSessionRoutingContract.parse(self.chatSessionRoutingContract)?.mainKey ?? "main"
        return AurotroneChatSessionLink.parse(url, context: context, mainKey: mainKey)
    }

    /// Read the selected row, not the sidebar's first page. A missing or invisible row must not create a chat.
    func readLinkedSession(_ link: AurotroneChatSessionLink, model: AurotroneChatViewModel) async throws
        -> AurotroneChatSessionEntry?
    {
        let key: String
        var lookup: [String: AnyCodable]?
        switch link.reference {
        case .main: key = model.mainSessionKey(forAgent: link.agentID)
        case let .key(literal): key = literal
        case let .slug(literal, slug):
            key = literal
            lookup = ["reference": AnyCodable(["key": literal, "slug": slug])]
        case let .short(literal, id, hint):
            key = literal
            lookup = ["shortId": AnyCodable(id)]
            if let hint { lookup?["slugHint"] = AnyCodable(hint) }
        }
        if self.isLocalChatFixtureEnabled {
            return model.sessions.first { $0.key == key }
        }
        guard let gatewayID = self.chatTranscriptCacheGatewayID,
              let route = await self.operatorSession.currentRoute(ifGatewayID: gatewayID)
        else { throw URLError(.notConnectedToInternet) }
        var resolvedKey = key
        if var lookup {
            struct Resolution: Decodable {
                let key: String?
                let candidates: [Candidate]?
                struct Candidate: Decodable {}
            }
            lookup["agentId"] = AnyCodable(link.agentID)
            lookup["allowMissing"] = AnyCodable(true)
            lookup["includeGlobal"] = AnyCodable(true)
            lookup["includeUnknown"] = AnyCodable(true)
            let data = try await self.operatorSession.request(
                .init(method: "sessions.resolve", params: lookup, timeoutMs: 10000), ifCurrentRoute: route)
            let result = try JSONDecoder().decode(Resolution.self, from: data)
            guard result.candidates == nil else { return nil }
            resolvedKey = result.key ?? key
        }
        struct Descriptor: Decodable { let session: AurotroneChatSessionEntry? }
        let data = try await self.operatorSession.request(.init(
            method: "sessions.describe",
            params: ["key": AnyCodable(resolvedKey), "agentId": AnyCodable(link.agentID)],
            timeoutMs: 10000), ifCurrentRoute: route)
        return try JSONDecoder().decode(Descriptor.self, from: data).session
    }
}
