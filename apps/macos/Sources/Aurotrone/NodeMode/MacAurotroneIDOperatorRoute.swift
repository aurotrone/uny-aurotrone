import Foundation
import AurotroneKit
import Synchronization

/// This Mac's Aurotrone ID access to one auro, as recorded by its enrollment owner. Selecting
/// the auro is synchronous so a saved primary connection is recognized before any dial.
struct MacAurotroneIDOperatorEnrollment: Sendable {
    let id: UUID
    let hostname: String
    /// Loads the human key and its verification hook when a route starts.
    let credential: @Sendable () async throws -> MacAurotroneIDOperatorCredential
}

/// The in-process owner or member peer key for a auro, and how to re-verify the auro before a
/// dial. The key never leaves the app process, and the node transport never receives it.
struct MacAurotroneIDOperatorCredential: Sendable {
    let identity: AurotroneIDNodeIdentity
    /// Returns the server key and relay from a binding re-verified for this dial.
    let verifiedTarget: @Sendable () async throws -> (serverKey: String, relayURL: URL)
    /// Releases enrollment-owned resources (such as a trust store) after the route retires.
    let close: @Sendable () async -> Void
    var verifiedChannel: (@Sendable () async throws -> AurotroneIDV2Channel)?
    var signMembership: DashboardMembershipSigner?
}

/// One live operator route: the tunnel the primary Gateway connection uses directly, and the
/// loopback dashboard proxy the dashboard WebView reaches with a per-launch cookie.
struct MacAurotroneIDOperatorLive: Sendable {
    let generation: UInt64
    let logicalOrigin: URL
    let transport: GatewayConnection.AurotroneIDTransport
    let dashboardURL: URL
    let dashboardCookie: HTTPCookie
    var usesBrowserChannel: Bool {
        if case .browser = self.transport { return true }
        return false
    }

    /// For this device's own signed membership writes (Settings); never handed to the node worker.
    let tunnel: AurotroneIDNodeTunnel
}

/// Owns the Mac's chat and dashboard access to its Aurotrone ID auro over the human key.
@MainActor
final class MacAurotroneIDOperatorRoute {
    static let shared = MacAurotroneIDOperatorRoute { MacAurotroneIDDeviceStore.shared.operatorEnrollment() }

    /// Synchronous guard checked while a route is prepared and after it is published.
    private final class Authority: Sendable {
        private let current = Mutex(true)

        func revoke() {
            self.current.withLock { $0 = false }
        }

        func check() throws {
            try Task.checkCancellation()
            guard self.current.withLock({ $0 }) else { throw CancellationError() }
        }
    }

    private struct Resources: Sendable {
        let tunnel: AurotroneIDNodeTunnel
        let proxy: MacAurotroneIDDashboardProxy
        let credential: MacAurotroneIDOperatorCredential
    }

    /// The enrollment owner's current device; nil while this Mac has no Aurotrone ID auro.
    var enrollment: @MainActor () -> MacAurotroneIDOperatorEnrollment?
    private var generation: UInt64 = 0
    private var route: (
        enrollmentID: UUID,
        authority: Authority,
        signMembership: DashboardMembershipSigner?,
        task: Task<(MacAurotroneIDOperatorLive, Resources), Error>)?
    /// Read synchronously by dashboard URL derivation, which runs off the main actor.
    private nonisolated static let published = Mutex<(host: String, live: MacAurotroneIDOperatorLive)?>(nil)

    init(enrollment: @escaping @MainActor () -> MacAurotroneIDOperatorEnrollment? = { nil }) {
        self.enrollment = enrollment
    }

    /// The auro hostname whose primary Gateway connection this route serves, if enrolled.
    var hostname: String? {
        self.enrollment()?.hostname
    }

    /// Whether a configured Gateway URL is this Mac's Aurotrone ID auro.
    func serves(_ url: URL) -> Bool {
        guard let hostname = self.hostname, let host = url.host else { return false }
        return host.lowercased() == hostname.lowercased()
    }

    /// Starts or joins the route. A refused or retired route throws; the next call retries.
    func current() async throws -> MacAurotroneIDOperatorLive {
        guard let enrollment = self.enrollment() else { throw AurotroneIDNodeEnrollmentError.notAdmitted }
        if let route = self.route, route.enrollmentID != enrollment.id {
            self.stop()
        }
        if self.route == nil {
            self.generation &+= 1
            let generation = self.generation
            let authority = Authority()
            let invalidate: @Sendable () -> Void = { [weak self] in
                guard let self else { return }
                Task { @MainActor in await self.invalidated(authority) }
            }
            let task = Task {
                try await Self.prepare(
                    enrollment: enrollment, generation: generation, authority: authority, onInvalidated: invalidate)
            }
            self.route = (enrollment.id, authority, nil, task)
        }
        guard let route = self.route else { throw CancellationError() }
        do {
            let (live, resources) = try await route.task.value
            try route.authority.check()
            self.route?.signMembership = resources.credential.signMembership
            Self.published.withLock { $0 = (enrollment.hostname.lowercased(), live) }
            return live
        } catch {
            if self.route?.authority === route.authority { self.stop() }
            throw error
        }
    }

    func requireOwnerToolsRoute(enrollmentID: UUID, generation: UInt64, tunnel: AurotroneIDNodeTunnel) throws {
        guard let route = self.route, route.enrollmentID == enrollmentID, self.generation == generation,
              let live = Self.published.withLock({ $0?.live }), live.generation == generation,
              live.usesBrowserChannel, live.tunnel === tunnel else { throw CancellationError() }
        try route.authority.check()
    }

    func membershipSigner(for dashboardURL: URL) -> DashboardMembershipSigner? {
        guard let authority = self.route?.authority, let live = Self.published.withLock({ $0?.live }),
              live.usesBrowserChannel, live.dashboardURL == dashboardURL else { return nil }
        return { [weak self, weak tunnel = live.tunnel] statement in
            try authority.check()
            guard let self, let route = self.route, route.authority === authority,
                  self.enrollment()?.id == route.enrollmentID, tunnel?.isConnected == true,
                  let sign = route.signMembership else { throw CancellationError() }
            return try sign(statement)
        }
    }

    func didRefreshRoute(from previousID: UUID, to nextID: UUID) {
        guard self.route?.enrollmentID == previousID else { return }
        self.route?.enrollmentID = nextID
    }

    /// A tunnel or proxy failure retires only the route it belongs to, then re-resolves chat.
    private func invalidated(_ authority: Authority) async {
        guard self.route?.authority === authority else { return }
        self.stop()
        await GatewayEndpointStore.shared.refresh()
    }

    /// Retires the route; its tunnel, proxy and credential close in the background.
    func stop() {
        guard let route = self.route else { return }
        self.route = nil
        route.authority.revoke()
        route.task.cancel()
        Self.published.withLock { $0 = nil }
        Task {
            guard let (_, resources) = try? await route.task.value else { return }
            await resources.tunnel.shutdown()
            await resources.proxy.shutdown()
            await resources.credential.close()
        }
    }

    /// The dashboard proxy URL standing in for a Gateway URL on this route, with its cookie.
    typealias DashboardRoute = (url: URL, cookie: HTTPCookie, usesBrowserChannel: Bool)

    nonisolated static func dashboardRoute(for gatewayURL: URL) -> DashboardRoute? {
        self.published.withLock { published in
            guard let published, gatewayURL.host?.lowercased() == published.host else { return nil }
            return (published.live.dashboardURL, published.live.dashboardCookie, published.live.usesBrowserChannel)
        }
    }

    private nonisolated static func prepare(
        enrollment: MacAurotroneIDOperatorEnrollment,
        generation: UInt64,
        authority: Authority,
        onInvalidated: @escaping @Sendable () -> Void) async throws
        -> (MacAurotroneIDOperatorLive, Resources)
    {
        let credential = try await enrollment.credential()
        do {
            let relayURL = try await credential.verifiedTarget().relayURL
            guard let origin = URL(string: "wss://\(enrollment.hostname)/") else {
                throw AurotroneIDNodeEnrollmentError.wrongHost
            }
            try authority.check()
            let endpoint = try await AurotroneIDNodeNativeEndpoint.bind(
                identity: credential.identity, relayURL: relayURL)
            let tunnel = if let verifiedChannel = credential.verifiedChannel {
                AurotroneIDNodeTunnel(endpoint: endpoint, verifiedChannel: verifiedChannel, relayURL: relayURL)
            } else {
                AurotroneIDNodeTunnel(
                    endpoint: endpoint,
                    verifiedServerKey: {
                        let refreshed = try await credential.verifiedTarget()
                        guard refreshed.relayURL == relayURL else {
                            onInvalidated()
                            throw AurotroneIDNodeTransportError.closed
                        }
                        return refreshed.serverKey
                    },
                    relayURL: relayURL)
            }
            do {
                if credential.verifiedChannel != nil { try await tunnel.authenticate() }
                try authority.check()
                let proxy = try await MacAurotroneIDDashboardProxy.start(
                    tunnel: tunnel, logicalOrigin: origin, onUnexpectedStop: onInvalidated)
                do {
                    try authority.check()
                } catch {
                    await proxy.shutdown()
                    throw error
                }
                let transport: GatewayConnection.AurotroneIDTransport = if credential.verifiedChannel != nil {
                    .browser(tunnel)
                } else {
                    .native(WebSocketSessionBox(session: AurotroneIDNodeWebSocketSession(
                        tunnel: tunnel, logicalOrigin: origin, role: .operator)))
                }
                let live = MacAurotroneIDOperatorLive(
                    generation: generation,
                    logicalOrigin: origin,
                    transport: transport,
                    dashboardURL: proxy.baseURL,
                    dashboardCookie: proxy.cookie,
                    tunnel: tunnel)
                return (live, Resources(tunnel: tunnel, proxy: proxy, credential: credential))
            } catch {
                await tunnel.shutdown()
                throw error
            }
        } catch {
            await credential.close()
            throw error
        }
    }
}
