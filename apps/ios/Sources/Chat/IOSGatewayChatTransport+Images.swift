import Foundation
import AurotroneChatUI
import AurotroneKit
import AurotroneProtocol

extension IOSGatewayChatTransport: AurotroneChatImageTransport {
    func displayImage(
        sessionKey: String,
        artifactID: String,
        variant: AurotroneChatImageVariant,
        receive: @escaping @MainActor @Sendable (AurotroneChatImageUpdate) async -> Void) async
    {
        let target = self.sessionTarget(for: sessionKey)
        let context = await self.imageCacheProvider?()
        @Sendable func key(_ variant: AurotroneChatImageVariant) -> AurotroneChatMediaCacheKey {
            .init(
                gatewayID: context?.gatewayID ?? "",
                credentialBinding: context?.binding ?? "",
                sessionKey: target.sessionKey,
                agentID: target.agentID,
                artifactID: artifactID,
                variant: variant)
        }
        var cached: AurotroneChatMediaData?
        var cachedVariant = variant
        if let context {
            cached = try? await context.cache.cachedMedia(key(variant))
            if cached == nil, variant == .intermediate {
                cached = try? await context.cache.cachedMedia(key(.original))
                cachedVariant = .original
            }
        }
        guard !Task.isCancelled else { return }
        if let stored = cached {
            let update = await AurotroneChatImageUpdate.decoded(stored, for: variant)
            guard !Task.isCancelled else { return }
            if case .image = update {
                await receive(update)
            } else {
                cached = nil
            }
        }
        guard let route = await self.gateway.currentRoute(),
              let gatewayID = await self.gateway.currentGatewayID(ifCurrentRoute: route)
        else {
            if cached == nil { await receive(.unavailable) }
            return
        }
        let revalidate: @Sendable () async -> Bool = { [cached, cachedVariant] in
            do {
                let (media, actualVariant) = try await self.refreshImage(
                    target: target,
                    artifactID: artifactID,
                    variant: variant,
                    conditionalVariant: cachedVariant,
                    etag: cached?.etag,
                    route: route,
                    gatewayID: gatewayID)
                let differs = cached?.data != media.data
                let replacing = cached != nil && cachedVariant == actualVariant && differs
                let update: AurotroneChatImageUpdate? = differs
                    ? await .decoded(media, for: variant, replacing: replacing) : nil
                guard !Task.isCancelled, await self.gateway.currentRoute() == route else { return false }
                let current = await self.imageCacheProvider?()
                guard current?.gatewayID == context?.gatewayID, current?.binding == context?.binding,
                      current?.cache === context?.cache else { return false }
                if case .unavailable? = update { throw IOSMediaArtifactLoader.LoadError.invalidResponse }
                if let context,
                   cachedVariant != actualVariant || cached?.etag != media.etag || differs
                {
                    try? await context.cache.storeMedia(media, for: key(actualVariant), replacing: replacing)
                }
                if !Task.isCancelled, let update { await receive(update) }
                return true
            } catch is CancellationError {
                return false
            } catch {
                guard !Task.isCancelled, await self.gateway.currentRoute() == route else { return false }
                if let fault = error as? IOSMediaArtifactLoader.LoadError, fault == .requestFailed(statusCode: 304),
                   cached != nil
                {
                    return true
                }
                let rpcMissing = (error as? GatewayResponseError)?.details["type"]?.stringValue == "artifact_not_found"
                let missingOriginal = (error as? IOSMediaArtifactLoader.LoadError) == .requestFailed(statusCode: 404)
                if rpcMissing || missingOriginal {
                    try? await context?.cache.removeImages(for: key(variant))
                    await receive(.removed)
                } else if cached == nil { await receive(.unavailable) }
                return false
            }
        }
        if let visit = await AurotroneChatImageVisit.current {
            await visit.revalidate(on: self.gateway, route: route, key: key(variant), load: revalidate)
        } else {
            _ = await revalidate()
        }
    }

    private func refreshImage(
        target: SessionTarget,
        artifactID: String,
        variant: AurotroneChatImageVariant,
        conditionalVariant: AurotroneChatImageVariant,
        etag: String?,
        route: GatewayNodeSessionRoute,
        gatewayID: String) async throws -> (AurotroneChatMediaData, AurotroneChatImageVariant)
    {
        if let source = AurotroneChatInboundMedia.canonicalSource(artifactID) {
            guard let media = try await self.sourceResourceLoader?.inboundMedia(
                source,
                original: variant == .original,
                compactThumbnail: variant == .thumbnail,
                sessionKey: target.sessionKey,
                agentID: target.agentID,
                ifNoneMatch: conditionalVariant == variant ? etag : nil,
                ifCurrentRoute: route) else { throw IOSMediaArtifactLoader.LoadError.invalidResponse }
            return (media, variant)
        }
        guard AurotroneChatMediaKind.image.acceptsManagedArtifactID(artifactID),
              let loader = self.mediaArtifactLoader else { throw IOSMediaArtifactLoader.LoadError.invalidSource }
        let request = AurotroneChatGatewayRequests.artifactDownload(
            sessionKey: target.sessionKey,
            agentID: target.agentID,
            artifactId: artifactID,
            previewWidth: variant == .thumbnail ? IOSMediaArtifactLoader.tilePreviewWidth : nil)
        let bytes = try await self.gateway.request(request, ifCurrentRoute: route)
        let response = try await GatewayPayloadDecoding.decode(ArtifactsDownloadResult.self, from: bytes)
        guard response.artifact.id == artifactID,
              await self.gateway.currentRoute() == route else { throw CancellationError() }
        return try await loader.imageRepresentation(
            response,
            variant: variant,
            cachedVariant: conditionalVariant,
            etag: etag,
            gatewayID: gatewayID)
    }
}
