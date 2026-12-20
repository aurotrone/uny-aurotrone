import Foundation

/// One owner for what a successful Aurotrone ID join means, whichever window finished it: the
/// auro becomes this Mac's Gateway and first-run setup is complete, so no setup window stays
/// open on a page that would pick a local Gateway. The primary connection must commit before
/// setup completes and the auro’s dashboard opens.
@MainActor
enum MacAurotroneIDJoinCompletion {
    static func finish(
        auro: String,
        markOnboardingComplete: @MainActor () -> Void = { OnboardingController.markComplete() },
        closeOnboarding: @MainActor () -> Void = { OnboardingController.shared.close() },
        selectPrimary: @MainActor (String) throws -> Void = { try Self.selectPrimary($0) },
        refreshEndpoint: @escaping @MainActor () async -> Void = { await GatewayEndpointStore.shared.refresh() },
        openDashboard: @escaping @MainActor () -> Void = { AppNavigationActions.openDashboard() })
        throws
    {
        try selectPrimary(auro)
        markOnboardingComplete()
        closeOnboarding()
        Task { @MainActor in
            await refreshEndpoint()
            openDashboard()
        }
    }

    /// Whether the primary connection is this Mac's Aurotrone ID auro. That auro owns its own AI
    /// and Gateway setup; a member key does not hold the operator.admin that setup needs.
    static func primaryIsJoinedAuro(
        mode: AppState.ConnectionMode,
        remoteUrl: String,
        serves: (URL) -> Bool = { MacAurotroneIDOperatorRoute.shared.serves($0) }) -> Bool
    {
        guard mode == .remote, let url = URL(string: remoteUrl) else { return false }
        return serves(url)
    }

    /// The auro replaces this Mac's primary connection (Tailscale, token or SSH): its saved Gateway
    /// token and password are cleared in the same write, so they cannot bypass a revocation in
    /// Aurotrone ID. Tailscale itself is not touched.
    static func selectPrimary(_ auro: String, state: AppState = AppStateStore.shared) throws {
        guard let url = URL(string: "wss://\(auro)") else { throw URLError(.badURL) }
        try state.setPrimaryGateway(.direct(url: url, token: nil, password: nil, tlsFingerprint: nil))
    }
}
