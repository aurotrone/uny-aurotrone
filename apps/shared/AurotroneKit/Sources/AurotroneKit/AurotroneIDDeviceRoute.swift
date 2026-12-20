import Foundation

public enum AurotroneIDDeviceRouteError: LocalizedError, Sendable, Equatable {
    /// The person's sign-in ended and only a new sign-in restores it.
    case signInRequired
    /// The saved sign-in could not be renewed right now; a later check retries it.
    case renewalUnavailable
    /// This device has no saved verification for the auro.
    case trustUnavailable

    public var errorDescription: String? {
        switch self {
        case .signInRequired:
            "Your Aurotrone ID sign-in has ended. Sign in again to reconnect to your auro."
        case .renewalUnavailable:
            "Aurotrone ID can't be reached right now. Aurotrone keeps trying and reconnects when it can."
        case .trustUnavailable:
            "This device's saved connection to your auro is incomplete. Set up the connection again."
        }
    }
}

public enum AurotroneIDDeviceRoute {
    /// A Discovery session with this many seconds or fewer left is not used to re-read the auro.
    public static let minimumSessionLifetime: Int64 = 60

    /// Verifies the auro for this device. A node signs the descriptor read itself; otherwise
    /// `session` is asked for the person's Discovery session, which it may renew first. It throws
    /// when the session can't be had right now; nil means the sign-in ended.
    public static func refresh(
        hostname: String,
        discoveryOrigin: URL,
        peer: AurotroneIDNodeIdentity,
        admission: AurotroneIDAdmission,
        node: AurotroneIDNodeIdentity?,
        session: () async throws -> AurotroneIDDiscoverySession?,
        store: any AurotroneIDNodeTrustStore,
        http: any AurotroneIDNodeEnrollmentHTTP = AurotroneIDNodeEnrollmentURLSession(),
        now: @escaping @Sendable () -> Int64 = { Int64(Date().timeIntervalSince1970) }) async throws
        -> AurotroneIDNodeTrustTarget
    {
        guard let previous = try await store.load(hostname: hostname) else {
            throw AurotroneIDDeviceRouteError.trustUnavailable
        }
        var response: Data?
        if let node {
            let path = "/v1/auros/\(previous.auroID)/node/descriptor"
            if let url = URL(string: path, relativeTo: discoveryOrigin)?.absoluteURL {
                var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
                request.httpMethod = "GET"
                try request.setValue(
                    AurotroneIDNodeEnrollmentClient.discoverySignature(
                        identity: node, method: "GET", path: path, body: Data(), now: now()),
                    forHTTPHeaderField: "aurotrone-signature")
                let result = try await http.send(request)
                if (200...299).contains(result.status) { response = result.body }
            }
        }
        if response == nil {
            guard let session = try await session(),
                  session.expiresAt > now() + Self.minimumSessionLifetime
            else { throw AurotroneIDDeviceRouteError.signInRequired }
            do {
                response = try await AurotroneIDDiscoveryAccount(origin: discoveryOrigin, http: http, now: now)
                    .descriptorAndSnapshot(session, auroID: previous.auroID)
            } catch AurotroneIDNodeEnrollmentError.discoveryRejected(404) where admission == .member {
                throw AurotroneIDNodeEnrollmentError.notAdmitted
            }
        }
        try Task.checkCancellation()
        let assessment = try AurotroneIDNodeTrust.assessDevice(
            response: response!,
            hostname: hostname,
            pin: (previous.auroID, previous.rootFingerprint),
            discoveryOrigin: discoveryOrigin,
            listed: (peer.peerKey, admission),
            previous: previous,
            now: now())
        if let observation = assessment.observation {
            try await store.observe(hostname: hostname, state: observation)
        }
        let target = try assessment.verdict.get()
        try await store.commit(target)
        return target
    }
}
