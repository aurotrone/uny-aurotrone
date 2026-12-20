import Foundation

public struct AurotroneIDOwnerDeviceActions: Sendable {
    private let tunnel: AurotroneIDNodeTunnel
    private let hostname: String
    private let device: AurotroneIDNodeIdentity
    private let now: @Sendable () -> Int64

    public init(
        tunnel: AurotroneIDNodeTunnel,
        hostname: String,
        device: AurotroneIDNodeIdentity,
        now: @escaping @Sendable () -> Int64 = { Int64(Date().timeIntervalSince1970) })
    {
        self.tunnel = tunnel
        self.hostname = hostname
        self.device = device
        self.now = now
    }

    public func removeNode(peerKey: String) async throws {
        let view = try await self.membership()
        try await self.submit(AurotroneIDStatement.sign(
            "MembershipChange",
            body: .object([
                "auro_id": .string(view.auroID),
                "seq": .integer(view.seq + 1),
                "target": .object(["op": .string("remove_node"), "peer_key": .string(peerKey)]),
                "issued_at": .integer(self.now()),
            ]),
            signer: self.device))
    }

    public func addNode(
        peer: String,
        node: AurotroneIDNodeIdentity,
        label: String,
        description: AurotroneIDNodeEnrollmentDescription) async throws
    {
        let view = try await self.membership()
        let cert = try AurotroneIDStatement.sign(
            "OwnerDeviceCert",
            body: .object([
                "device_pub": .string(self.device.signingKey),
                "peer_keys": .array([.string(peer)]),
                "label": .string(label),
                "scope": .string("owner"),
                "caps": .array(view.ownCaps.map { .string($0) }),
                "issued_at": .integer(self.now()),
                "expires_at": .null,
                "root_epoch": .integer(1),
            ]),
            signer: self.device)
        try await self.submit(AurotroneIDStatement.sign(
            "MembershipChange",
            body: AurotroneIDOwnerEnrollmentClient
                .addOwnerDevice(
                    auroID: view.auroID,
                    seq: view.seq + 1,
                    cert: cert,
                    nodeKey: node,
                    label: label,
                    node: description,
                    issuedAt: self.now()),
            signer: self.device))
    }

    public func removeDevice() async throws {
        let view = try await self.membership()
        try await self.submit(Self.revocation(
            auroID: view.auroID, seq: view.seq, device: self.device, issuedAt: self.now()))
    }

    static func revocation(auroID: String, seq: Int64, device: AurotroneIDNodeIdentity, issuedAt: Int64) throws
        -> AurotroneIDCanonicalJSON
    {
        try AurotroneIDStatement.sign(
            "Revocation",
            body: .object([
                "auro_id": .string(auroID),
                "seq": .integer(seq),
                "target_fp": .string(AurotroneIDStatement.fingerprint(device.signingKey)),
                "target_kind": .string("owner_device"),
                "reason": .string("removed from this Mac"),
                "root_epoch": .integer(1),
                "issued_at": .integer(issuedAt),
            ]),
            signer: device)
    }

    private func membership() async throws -> (auroID: String, seq: Int64, ownCaps: [String]) {
        let (status, body) = try await self.request("GET", "membership", body: nil)
        guard status == 200, let view = try JSONSerialization.jsonObject(with: body) as? [String: Any],
              let auroID = view["auro_id"] as? String, let seq = (view["seq"] as? NSNumber)?.int64Value,
              let owners = view["owner_devices"] as? [[String: Any]]
        else { throw AurotroneIDOwnerDeviceActionError(status: status, code: Self.errorCode(body)) }
        let own = owners.first { owner in
            ((owner["cert"] as? [String: Any])?["body"] as? [String: Any])?["device_pub"] as? String ==
                self.device.signingKey
        }
        guard let caps = own?["caps"] as? [String] else {
            throw AurotroneIDOwnerDeviceActionError(status: 403, code: "not_owner")
        }
        return (auroID, seq, caps)
    }

    private func submit(_ statement: AurotroneIDCanonicalJSON) async throws {
        let (status, body) = try await self.request(
            "POST", "statements", body: AurotroneIDCanonicalJSON.object(["statement": statement]).encoded)
        guard status == 200 else {
            throw AurotroneIDOwnerDeviceActionError(status: status, code: Self.errorCode(body))
        }
    }

    private func request(_ method: String, _ name: String, body: Data?) async throws -> (Int, Data) {
        var headers = [["host", self.hostname], ["accept", "application/json"]]
        if let body {
            headers += [["content-type", "application/json"], ["content-length", String(body.count)]]
        }
        let stream = try await AurotroneIDNodeHTTPStream.open(
            tunnel: self.tunnel, method: method, path: "/_aurotrone-id/v1/\(name)", headers: headers)
        do {
            if let body { try await stream.writeBody(body) }
            try await stream.finishBody()
            let status = try await stream.responseHead().status
            var response = Data()
            while let chunk = try await stream.nextBody() {
                response.append(chunk)
                guard response.count <= 1_048_576 else { throw AurotroneIDNodeEnrollmentError.responseTooLarge }
            }
            await stream.cancel()
            return (status, response)
        } catch {
            await stream.cancel()
            throw error
        }
    }

    private static func errorCode(_ data: Data) -> String? {
        ((try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? [String: Any])?["code"]
            as? String
    }
}

public struct AurotroneIDOwnerDeviceActionError: Error, Sendable, Equatable {
    public let status: Int
    public let code: String?
}
