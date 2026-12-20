import Foundation
import Synchronization
import Testing
@testable import AurotroneKit

struct AurotroneIDNodeTunnelTests {
    /// Independent bytes from packages/aurotrone-id-protocol/src/tunnel/tunnel.test.ts.
    @Test func `protocol vectors`() throws {
        #expect(try AurotroneIDNodeTunnelCodec.frame(Data("hello".utf8)) == Data([0, 0, 0, 5, 104, 101, 108, 108, 111]))
        #expect(try AurotroneIDNodeTunnelCodec.frame(Data()) == Data([0, 0, 0, 0]))
        #expect(try AurotroneIDNodeTunnelCodec.message(.close(1000, "bye")) == Data([
            0,
            0,
            0,
            6,
            8,
            3,
            232,
            98,
            121,
            101,
        ]))
        #expect(try AurotroneIDNodeTunnelCodec.decodeMessage(Data([1, 104, 105])) == .text("hi"))
        #expect(try AurotroneIDNodeTunnelCodec.decodeMessage(Data([8])) == .close(nil, ""))
        #expect(throws: AurotroneIDNodeTransportError.unsupportedOpcode) {
            try AurotroneIDNodeTunnelCodec.decodeMessage(Data([9]))
        }
        #expect(throws: AurotroneIDNodeTransportError.truncatedFrame) {
            try AurotroneIDNodeTunnelCodec.decodeMessage(Data([8, 3]))
        }
        #expect(throws: AurotroneIDNodeTransportError.malformedFrame) {
            try AurotroneIDNodeTunnelCodec.decodeMessage(Data([1, 255]))
        }
        #expect(try AurotroneIDNodeTunnelCodec.responseHead(Data(#"{"status":101,"protocol":null}"#.utf8)).status == 101)
        #expect(try AurotroneIDNodeTunnelCodec.responseHead(Data(#"{"status":404,"headers":[]}"#.utf8)).status == 404)
        for json in [
            #"{"status":true}"#,
            #"{"status":101.5}"#,
            #"{"status":600}"#,
            #"{"status":200,"headers":[["bad"]]}"#,
        ] {
            #expect(throws: (any Error).self) { try AurotroneIDNodeTunnelCodec.responseHead(Data(json.utf8)) }
        }
        #expect(throws: AurotroneIDNodeTransportError.invalidHead) {
            try AurotroneIDNodeTunnelCodec.requestHead(path: "relative", method: "GET")
        }
        #expect(throws: AurotroneIDNodeTransportError.invalidHead) {
            try AurotroneIDNodeTunnelCodec.requestHead(path: "/", method: "G T")
        }
    }

    @Test func `fragmented frames and length before allocation`() async throws {
        let stream = NodeTestStream(input: Data([0, 0, 0, 2, 104, 105, 0, 0, 0, 0]), chunk: 1)
        let reader = AurotroneIDNodeFrameReader(stream: stream)
        #expect(try await reader.next(limit: 2) == Data("hi".utf8))
        #expect(try await reader.next(limit: 2) == Data())
        #expect(try await reader.next(limit: 2) == nil)
        let oversized = NodeTestStream(input: Data([2, 0, 0, 1])) // 32 MiB + 1
        let oversizedReader = AurotroneIDNodeFrameReader(stream: oversized)
        await #expect(throws: AurotroneIDNodeTransportError.oversizedFrame) {
            try await oversizedReader.next(limit: AurotroneIDNodeTunnelProtocol.maximumFrameBytes)
        }
        #expect(await oversized.readLimits == [4])
        #expect(await oversized.resets == [4])
        let truncated = AurotroneIDNodeFrameReader(stream: NodeTestStream(input: Data([0, 0, 0, 2, 1])))
        await #expect(throws: AurotroneIDNodeTransportError.truncatedFrame) { try await truncated.next(limit: 2) }
    }

    @Test func `node socket carries gateway messages and rejects operator`() async throws {
        let stream = try NodeTestStream(input:
            AurotroneIDNodeTunnelCodec.frame(Data(#"{"status":101,"protocol":null}"#.utf8)) +
                AurotroneIDNodeTunnelCodec.message(.text(#"{"type":"event","event":"connect.challenge"}"#)))
        let endpoint = NodeTestEndpoint(stream: stream)
        let tunnel = self.tunnel(endpoint)
        let url = try #require(URL(string: "wss://auro.example/"))
        let session = AurotroneIDNodeWebSocketSession(tunnel: tunnel, logicalOrigin: url)
        let socket = session.makeWebSocketTask(url: url)
        await #expect(throws: AurotroneIDNodeTransportError.nodeRoleRequired) {
            try await socket.send(.string(#"{"type":"req","method":"connect","params":{"role":"operator"}}"#))
        }
        #expect(await endpoint.dials == 0)
        if case let .string(challenge) = try await socket.receive() {
            #expect(challenge.contains("connect.challenge"))
        } else { Issue.record("Expected Gateway challenge text") }
        try await socket
            .send(.data(Data(#"{"type":"req","method":"connect","params":{"role":"node","scopes":[]}}"#.utf8)))
        #expect(await endpoint.dials == 1)
        #expect(await stream.writes.count == 2)
        try await tunnel.checkLiveness()
        #expect(await endpoint.dials == 2) // A fresh admission probe, never a fabricated WS pong.
        let wrongURL = try #require(URL(string: "wss://different.example/"))
        let wrong = session.makeWebSocketTask(url: wrongURL)
        await #expect(throws: AurotroneIDNodeTransportError.wrongRoute) { try await wrong.receive() }
        await session.shutdown()
        #expect(await endpoint.shutdowns == 1)
        await #expect(throws: AurotroneIDNodeTransportError.closed) { try await tunnel.openStream() }
    }

    @Test func `worker close retains protocol reason for retry classification`() async throws {
        let stream = try NodeTestStream(input:
            AurotroneIDNodeTunnelCodec.frame(Data(#"{"status":101}"#.utf8)) +
                AurotroneIDNodeTunnelCodec.message(.close(1008, "credential-revoked")))
        let tunnel = self.tunnel(NodeTestEndpoint(stream: stream))
        let session = try AurotroneIDNodeWebSocketSession(
            tunnel: tunnel, logicalOrigin: #require(URL(string: "wss://auro.example/")))
        let worker = try await session.prepareWorkerWebSocket()
        await #expect(throws: AurotroneIDNodeTransportError.webSocketClosed(1008, "credential-revoked")) {
            try await worker.receive()
        }
        #expect(await stream.finishes == 1)
        await tunnel.shutdown()
    }

    @Test func `worker ingress requires separate path and admission without operator role`() async throws {
        let stream = try NodeTestStream(input: AurotroneIDNodeTunnelCodec.frame(Data(#"{"status":101}"#.utf8)))
        let endpoint = NodeTestEndpoint(stream: stream)
        let tunnel = self.tunnel(endpoint)
        let url = try #require(URL(string: "wss://auro.example/"))
        let session = AurotroneIDNodeWebSocketSession(tunnel: tunnel, logicalOrigin: url)
        let wrong = session.makeWebSocketTask(url: url.appendingPathComponent("__aurotrone__/worker"))
        await #expect(throws: AurotroneIDNodeTransportError.wrongRoute) { try await wrong.receive() }
        #expect(await endpoint.dials == 0)
        let worker = try await session.prepareWorkerWebSocket()
        await #expect(throws: AurotroneIDNodeTransportError.nodeRoleRequired) {
            try await worker.send(.string(#"{"type":"req","method":"connect","params":{"role":"operator"}}"#))
        }
        await #expect(throws: AurotroneIDNodeTransportError.nodeRoleRequired) {
            try await worker.send(.string(#"{"type":"req","method":"connect","params":{"role":"worker"}}"#))
        }
        try await worker
            .send(
                .string(
                    #"{"type":"req","method":"connect","params":{"role":"worker","admission":"# +
                        #"{"credential":"synthetic"}}}"#))
        let writes = await stream.writes
        #expect(writes.count == 2)
        #expect(try #require(String(bytes: writes[0], encoding: .utf8)).contains("/__aurotrone__/worker"))
        await tunnel.shutdown()
    }

    @Test func `retired queued request does not write or poison successor`() async throws {
        let stream = try NodeTestStream(input: AurotroneIDNodeTunnelCodec.frame(Data(#"{"status":101}"#.utf8)))
        let tunnel = self.tunnel(NodeTestEndpoint(stream: stream))
        let url = try #require(URL(string: "wss://auro.example/"))
        let socket = AurotroneIDNodeWebSocketSession(tunnel: tunnel, logicalOrigin: url).makeWebSocketTask(url: url)
        try await socket.send(.data(Data(#"{"type":"req","method":"connect","params":{"role":"node"}}"#.utf8)))
        await stream.blockNextWrite()
        let first = Task { try await socket.send(.string(#"{"method":"first"}"#)) }
        try await stream.writeStarted.wait()
        let lifetime = WebSocketRequestLifetime()
        let retired = Task { try await socket.sendRequest(.string(#"{"method":"retired"}"#), lifetime: lifetime) }
        lifetime.finish()
        stream.writeRelease.resolve(())
        try await first.value
        await #expect(throws: CancellationError.self) { try await retired.value }
        try await socket.send(.string(#"{"method":"successor"}"#))
        let writes = await stream.writes
        #expect(writes.count == 4) // HEAD, node connect, first, successor; no retired request.
        let writtenText = try writes.map { try #require(String(bytes: $0, encoding: .utf8)) }
        #expect(!writtenText.contains { $0.contains("retired") })
        await tunnel.shutdown()
    }

    @Test func `close interrupts blocked writer before joining queued writer`() async throws {
        let stream = try NodeTestStream(input: AurotroneIDNodeTunnelCodec.frame(Data(#"{"status":101}"#.utf8)))
        let tunnel = self.tunnel(NodeTestEndpoint(stream: stream))
        let url = try #require(URL(string: "wss://auro.example/"))
        let io = AurotroneIDNodeWebSocketIO(tunnel: tunnel, origin: url, request: URLRequest(url: url), role: "node")
        try await io.send(.string(#"{"type":"req","method":"connect","params":{"role":"node"}}"#))
        await stream.blockNextWrite()
        let first = try await io.enqueue(.string(#"{"method":"first"}"#))
        try await stream.writeStarted.wait()
        // Enqueue returns only after the owner installs the second writer behind the blocked first.
        let second = try await io.enqueue(.string(#"{"method":"second"}"#))
        let watchdog = Task {
            do { try await Task.sleep(for: .seconds(3)) } catch { return }
            Issue.record("Close did not interrupt its writer chain within the one-second close deadline")
            await stream.reset(code: 4)
        }
        await io.close(code: 1000, reason: "done")
        watchdog.cancel()
        await watchdog.value
        await #expect(throws: CancellationError.self) { try await first.value }
        await #expect(throws: CancellationError.self) { try await second.value }
        #expect(await stream.resets.contains(4))
        #expect(await stream.writes.count == 2) // HEAD and connect only; neither blocked nor queued data escaped.
        #expect(await stream.finishes == 0)
        await #expect(throws: AurotroneIDNodeTransportError.closed) {
            try await io.send(.string(#"{"method":"late"}"#))
        }
        await tunnel.shutdown()
    }

    @Test func `canceling HTTP head interrupts underlying read`() async throws {
        let stream = NodeBlockedReadStream()
        let tunnel = self.tunnel(NodeTestEndpoint(stream: stream))
        let http = try await AurotroneIDNodeHTTPStream.open(tunnel: tunnel, method: "GET", path: "/resource")
        let response = Task { try await http.responseHead() }
        try await stream.readStarted.wait()
        response.cancel()
        await #expect(throws: CancellationError.self) { try await response.value }
        #expect(await stream.resets > 0)
        await tunnel.shutdown()
    }

    @Test func `http remains streaming and bounded`() async throws {
        let stream = try NodeTestStream(input:
            AurotroneIDNodeTunnelCodec
                .frame(Data(#"{"status":200,"headers":[["content-type","application/octet-stream"]]}"#.utf8)) +
                AurotroneIDNodeTunnelCodec.frame(Data([1, 2])) + AurotroneIDNodeTunnelCodec.frame(Data([3])))
        let tunnel = self.tunnel(NodeTestEndpoint(stream: stream))
        let http = try await AurotroneIDNodeHTTPStream.open(
            tunnel: tunnel,
            method: "POST",
            path: "/__aurotrone__/worker-transfer/v1")
        try await http.writeBody(Data([4, 5]))
        try await http.finishBody()
        #expect(try await http.responseHead().status == 200)
        #expect(try await http.nextBody() == Data([1, 2]))
        #expect(try await http.nextBody() == Data([3]))
        #expect(try await http.nextBody() == nil)
        #expect(await stream.finishes == 1)
        #expect(await stream.writes.count == 2)
        await tunnel.shutdown()
    }

    @Test func `gateway owner refuses operator before opening node transport`() async throws {
        let endpoint = NodeTestEndpoint(stream: NodeTestStream(input: Data()))
        let tunnel = self.tunnel(endpoint)
        let url = try #require(URL(string: "wss://auro.example/"))
        let channel = GatewayChannelActor(
            url: url,
            token: nil,
            password: nil,
            session: WebSocketSessionBox(session: AurotroneIDNodeWebSocketSession(tunnel: tunnel, logicalOrigin: url)),
            networkPathUpdates: nil)
        // Absent connectOptions means operator, just like the normal chat owner.
        await #expect(throws: WebSocketGatewayRoleError.self) { try await channel.connect() }
        #expect(await endpoint.dials == 0)
        await channel.shutdown()
        await tunnel.shutdown()
    }

    @Test(arguments: [Int64(0), 1, 2])
    func `admission closure verifies membership before terminal removal`(code: Int64) async throws {
        for verdict in ["removed", "member", "offline"] {
            let checks = NodeTestCounter()
            let endpoint = NodeClosedEndpoint(code: code)
            let tunnel = try AurotroneIDNodeTunnel(
                endpoint: endpoint,
                verifiedServerKey: {
                    let count = checks.next()
                    if count > 1, verdict == "removed" { throw AurotroneIDNodeEnrollmentError.notAdmitted }
                    if count > 1, verdict == "offline" { throw URLError(.notConnectedToInternet) }
                    return String(repeating: "a", count: 64)
                },
                relayURL: #require(URL(string: "https://relay.example/")),
                clock: AurotroneIDNodeClock(now: { 0 }, sleep: { _ in try await NodeTestWaiter<Void>().wait() }))
            let removed = code != 0 && verdict == "removed"
            await #expect(throws: removed ? AurotroneIDNodeTransportError.removed : .closed) {
                try await tunnel.openStream()
            }
            #expect(checks.count == (code == 0 ? 1 : 2))
            if removed {
                await #expect(throws: AurotroneIDNodeTransportError.removed) { try await tunnel.openStream() }
                #expect(await endpoint.dials == 1)
                #expect(checks.count == 2)
            } else if code != 0, verdict == "member" {
                await #expect(throws: AurotroneIDNodeTransportError.closed) { try await tunnel.openStream() }
                #expect(await endpoint.dials == 2)
                #expect(checks.count == 4)
            } else if code != 0, verdict == "offline" {
                await #expect(throws: URLError(.notConnectedToInternet)) { try await tunnel.openStream() }
                #expect(await endpoint.dials == 1)
                #expect(checks.count == 3)
            }
            await tunnel.shutdown()
        }
    }

    @Test func `live revocation reaches the enrollment verifier before stopping`() async throws {
        let endpoint = NodeRevokedEndpoint()
        let checks = NodeTestCounter()
        let tunnel = try AurotroneIDNodeTunnel(
            endpoint: endpoint,
            verifiedServerKey: {
                if checks.next() > 1 { throw AurotroneIDNodeEnrollmentError.notAdmitted }
                return String(repeating: "a", count: 64)
            },
            relayURL: #require(URL(string: "https://relay.example/")),
            clock: AurotroneIDNodeClock(now: { 0 }, sleep: { duration in
                if duration != .milliseconds(500) { try await NodeTestWaiter<Void>().wait() }
            }))
        _ = try await tunnel.openStream()
        try await endpoint.connection.watching.wait()
        endpoint.connection.revoke.resolve(())
        try await endpoint.stopped.wait()
        #expect(checks.count == 2)
        await #expect(throws: AurotroneIDNodeTransportError.removed) { try await tunnel.openStream() }
    }

    @Test func `transport failures have readable copy without claiming verified removal`() {
        #expect((AurotroneIDNodeTransportError.removed as NSError).localizedDescription ==
            "This device no longer has access to the auro. Sign in to connect again.")
        #expect((AurotroneIDNodeTransportError.closed as NSError).localizedDescription ==
            "The connection to the auro closed. Reconnecting…")
        print("transport NSError codes: removed=\((AurotroneIDNodeTransportError.removed as NSError).code) " +
            "closed=\((AurotroneIDNodeTransportError.closed as NSError).code)")
    }

    @Test func `every redial reverifies the server key and A refusal never dials`() async throws {
        let endpoint = NodeClosedEndpoint(code: 0)
        let keys = NodeKeySequence([
            "iroh:" + String(repeating: "a", count: 64),
            "iroh:" + String(repeating: "b", count: 64),
        ])
        let tunnel = try AurotroneIDNodeTunnel(
            endpoint: endpoint,
            verifiedServerKey: { try await keys.next() },
            relayURL: #require(URL(string: "https://relay.example/")),
            clock: AurotroneIDNodeClock(now: { 0 }, sleep: { _ in try await NodeTestWaiter<Void>().wait() }))
        // The first dial is refused by the server; the redial follows the rotated, re-verified K_srv.
        await #expect(throws: AurotroneIDNodeTransportError.closed) { try await tunnel.openStream() }
        await #expect(throws: AurotroneIDNodeTransportError.closed) { try await tunnel.openStream() }
        #expect(await endpoint.keys == [
            "iroh:" + String(repeating: "a", count: 64),
            "iroh:" + String(repeating: "b", count: 64),
        ])
        // Refused evidence (here: no more keys) fails the dial before the endpoint is touched.
        await #expect(throws: AurotroneIDNodeEnrollmentError.rollback) { try await tunnel.openStream() }
        #expect(await endpoint.dials == 2)
        await tunnel.shutdown()
    }

    @Test func `a probe that verifies A newer binding retires the active connection`() async throws {
        let endpoint = NodeTestEndpoint(stream: NodeTestStream(input: Data(), chunk: 1))
        let a = "iroh:" + String(repeating: "a", count: 64)
        let b = "iroh:" + String(repeating: "b", count: 64)
        let keys = NodeKeySequence([a, b, b])
        let tunnel = try AurotroneIDNodeTunnel(
            endpoint: endpoint,
            verifiedServerKey: { try await keys.next() },
            relayURL: #require(URL(string: "https://relay.example/")),
            clock: AurotroneIDNodeClock(now: { 0 }, sleep: { duration in
                if duration == .milliseconds(500) { return }
                try await NodeTestWaiter<Void>().wait()
            }))
        _ = try await tunnel.openStream()
        // The server key rotated: the probe dials the new key, so streams must stop using A.
        try await tunnel.checkLiveness()
        _ = try await tunnel.openStream()
        #expect(await endpoint.keys == [a, b, b])
        await tunnel.shutdown()
    }

    @Test func `pending stream joiners cannot use A key superseded by A probe`() async throws {
        let a = "iroh:" + String(repeating: "a", count: 64)
        let b = "iroh:" + String(repeating: "b", count: 64)
        let endpoint = NodeOverlappingEndpoint(oldKey: a)
        let keys = NodeKeySequence([a, b])
        let tunnel = try AurotroneIDNodeTunnel(
            endpoint: endpoint,
            verifiedServerKey: { try await keys.next() },
            relayURL: #require(URL(string: "https://relay.example/")),
            clock: AurotroneIDNodeClock(now: { 0 }, sleep: { duration in
                if duration == .milliseconds(500) { return }
                try await NodeTestWaiter<Void>().wait()
            }))
        let lead = Task { try await tunnel.openStream() }
        try await endpoint.oldDialStarted.wait()
        let joining = NodeTestWaiter<Void>()
        let joiner = Task {
            joining.resolve(())
            return try await tunnel.openStream()
        }
        try await joining.wait()
        // The probe verifies B while both stream callers share the in-flight A dial. Hold the
        // probe's transport too, so neither an incidental close nor the probe's completion is proof.
        let probe = Task { try await tunnel.checkLiveness() }
        try await endpoint.newDialStarted.wait()
        endpoint.releaseOldDial.resolve(())
        await #expect(throws: AurotroneIDNodeTransportError.closed) { try await lead.value }
        await #expect(throws: AurotroneIDNodeTransportError.closed) { try await joiner.value }
        #expect(await endpoint.oldConnection.opens == 0)
        #expect(await endpoint.oldConnection.closes == [0])
        endpoint.releaseNewDial.resolve(())
        try await probe.value
        await tunnel.shutdown()
    }

    @Test func `a refused refresh revokes a pending dial to the previous key`() async throws {
        let a = "iroh:" + String(repeating: "a", count: 64)
        let endpoint = NodeOverlappingEndpoint(oldKey: a)
        // The probe's refresh is refused after A was verified, as when a newer binding is pinned
        // but its snapshot is rejected.
        let keys = NodeKeySequence([a])
        let tunnel = try AurotroneIDNodeTunnel(
            endpoint: endpoint,
            verifiedServerKey: { try await keys.next() },
            relayURL: #require(URL(string: "https://relay.example/")),
            clock: AurotroneIDNodeClock(now: { 0 }, sleep: { duration in
                if duration == .milliseconds(500) { return }
                try await NodeTestWaiter<Void>().wait()
            }))
        let lead = Task { try await tunnel.openStream() }
        try await endpoint.oldDialStarted.wait()
        await #expect(throws: AurotroneIDNodeEnrollmentError.rollback) { try await tunnel.checkLiveness() }
        endpoint.releaseOldDial.resolve(())
        await #expect(throws: AurotroneIDNodeTransportError.closed) { try await lead.value }
        #expect(await endpoint.oldConnection.opens == 0)
        #expect(await endpoint.oldConnection.closes == [0])
        await tunnel.shutdown()
    }

    @Test func `a superseded key cannot report the node removed`() async throws {
        let a = "iroh:" + String(repeating: "a", count: 64)
        let b = "iroh:" + String(repeating: "b", count: 64)
        let endpoint = NodeOverlappingEndpoint(oldKey: a, oldCloseCode: 1)
        let keys = NodeKeySequence([a, b, b])
        let admissionTimers = NodeTestCounter()
        let tunnel = try AurotroneIDNodeTunnel(
            endpoint: endpoint,
            verifiedServerKey: { try await keys.next() },
            relayURL: #require(URL(string: "https://relay.example/")),
            clock: AurotroneIDNodeClock(now: { 0 }, sleep: { duration in
                // A's admission timer never fires, so its close result must decide that dial.
                if duration == .milliseconds(500), admissionTimers.next() > 1 { return }
                try await NodeTestWaiter<Void>().wait()
            }))
        let lead = Task { try await tunnel.openStream() }
        try await endpoint.oldDialStarted.wait()
        let probe = Task { try await tunnel.checkLiveness() }
        try await endpoint.newDialStarted.wait()
        endpoint.releaseOldDial.resolve(())
        await #expect(throws: AurotroneIDNodeTransportError.closed) { try await lead.value }
        endpoint.releaseNewDial.resolve(())
        try await probe.value
        _ = try await tunnel.openStream()
        #expect(await endpoint.dials == [a, b, b])
        await tunnel.shutdown()
    }

    @Test func `a stream opening during key retirement is reset before return`() async throws {
        let a = "iroh:" + String(repeating: "a", count: 64)
        let b = "iroh:" + String(repeating: "b", count: 64)
        let endpoint = NodeOverlappingEndpoint(oldKey: a, blockOldStream: true)
        endpoint.releaseOldDial.resolve(())
        let keys = NodeKeySequence([a, b])
        let tunnel = try AurotroneIDNodeTunnel(
            endpoint: endpoint,
            verifiedServerKey: { try await keys.next() },
            relayURL: #require(URL(string: "https://relay.example/")),
            clock: AurotroneIDNodeClock(now: { 0 }, sleep: { duration in
                if duration == .milliseconds(500) { return }
                try await NodeTestWaiter<Void>().wait()
            }))
        let opening = Task { try await tunnel.openStream() }
        try await endpoint.oldConnection.openStarted.wait()
        let probe = Task { try await tunnel.checkLiveness() }
        try await endpoint.newDialStarted.wait()
        // A newer binding retires A before the probe transport completes, not just when a
        // checkLiveness caller happens to resume. A late FFI open must not escape to the caller.
        #expect(await endpoint.oldConnection.closes == [10])
        endpoint.oldConnection.releaseOpen.resolve(())
        await #expect(throws: AurotroneIDNodeTransportError.closed) { try await opening.value }
        #expect(await endpoint.oldConnection.stream.resets == [4])
        #expect(await endpoint.oldConnection.stream.stops == [4])
        endpoint.releaseNewDial.resolve(())
        try await probe.value
        await tunnel.shutdown()
    }

    @Test func `full range close codes are not narrowed into revocation`() {
        #expect(AurotroneIDNodeClose(code: 1, kind: .application).requiresReenrollment)
        #expect(AurotroneIDNodeClose(code: 2, kind: .application).requiresReenrollment)
        #expect(!AurotroneIDNodeClose(code: 0x1_0000_0001, kind: .application).requiresReenrollment)
        #expect(!AurotroneIDNodeClose(code: 1, kind: .transport).requiresReenrollment)
    }

    private func tunnel(_ endpoint: NodeTestEndpoint) -> AurotroneIDNodeTunnel {
        AurotroneIDNodeTunnel(
            endpoint: endpoint,
            verifiedServerKey: { String(
                repeating: "a",
                count: 64) },
            relayURL: URL(string: "https://relay.example/")!,
            clock: AurotroneIDNodeClock(now: { 0 }, sleep: { duration in
                if duration == .milliseconds(500) { return }
                try await NodeTestWaiter<Void>().wait()
            }))
    }
}

private actor NodeTestStream: AurotroneIDNodeStream {
    var input: Data
    let chunk: Int
    var writes: [Data] = []
    var readLimits: [Int] = []
    var resets: [Int64] = []
    var stops: [Int64] = []
    var finishes = 0
    private var blockWrite = false
    nonisolated let writeStarted = NodeTestWaiter<Void>()
    nonisolated let writeRelease = NodeTestWaiter<Void>()
    func blockNextWrite() {
        self.blockWrite = true
    }

    init(input: Data, chunk: Int = Int.max) {
        self.input = input
        self.chunk = chunk
    }

    func read(maxBytes: Int) async throws -> Data? {
        self.readLimits.append(maxBytes)
        guard !self.input.isEmpty else { return nil }
        let count = min(maxBytes, self.chunk, self.input.count)
        let result = Data(self.input.prefix(count))
        self.input.removeFirst(count)
        return result
    }

    func write(_ bytes: Data) async throws {
        if self.blockWrite {
            self.blockWrite = false
            self.writeStarted.resolve(())
            try await self.writeRelease.wait()
        }
        self.writes.append(bytes)
    }

    func finish() async throws {
        self.finishes += 1
    }

    func reset(code: Int64) async {
        self.resets.append(code)
        self.writeRelease.reject(CancellationError())
    }

    func stop(code: Int64) async {
        self.stops.append(code)
    }
}

private actor NodeTestEndpoint: AurotroneIDNodeEndpoint {
    let stream: any AurotroneIDNodeStream
    var dials = 0
    var keys: [String] = []
    var shutdowns = 0
    init(stream: any AurotroneIDNodeStream) {
        self.stream = stream
    }

    func connect(serverKey: String, relayURL: URL, alpn: Data) async throws -> any AurotroneIDNodeConnection {
        #expect(alpn == Data("aurotrone/tunnel/1".utf8))
        self.dials += 1
        self.keys.append(serverKey)
        return NodeTestConnection(stream: self.stream)
    }

    func relayStatus() async -> [AurotroneIDNodeRelayStatus] {
        []
    }

    func shutdown() async {
        self.shutdowns += 1
    }
}

private struct NodeTestConnection: AurotroneIDNodeConnection {
    let stream: any AurotroneIDNodeStream
    func openBi() async throws -> any AurotroneIDNodeStream {
        self.stream
    }

    func closed() async throws -> AurotroneIDNodeClose {
        try await NodeTestWaiter<AurotroneIDNodeClose>().wait()
    }

    func close(code: Int64) async {}
}

/// A cancellable suspension without real timers, used for the losing deadline/close waits.
private final class NodeTestCounter: Sendable {
    private let value = Mutex(0)
    var count: Int {
        self.value.withLock { $0 }
    }

    func next() -> Int {
        self.value.withLock { value in
            value += 1
            return value
        }
    }
}

private final class NodeTestWaiter<Value: Sendable>: Sendable {
    private struct State: Sendable {
        var result: Result<Value, Error>?
        var continuation: CheckedContinuation<Value, Error>?
    }

    private let state = Mutex(State())
    func resolve(_ value: Value) {
        self.complete(.success(value))
    }

    func reject(_ error: Error) {
        self.complete(.failure(error))
    }

    private func complete(_ result: Result<Value, Error>) {
        self.state.withLock { state in
            guard state.result == nil else { return }
            state.result = result
            state.continuation?.resume(with: result)
            state.continuation = nil
        }
    }

    func wait() async throws -> Value {
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                self.state.withLock { state in
                    if let result = state.result {
                        continuation.resume(with: result)
                    } else {
                        state.continuation = continuation
                    }
                }
            }
        } onCancel: {
            self.reject(CancellationError())
        }
    }
}

private actor NodeBlockedReadStream: AurotroneIDNodeStream {
    nonisolated let readStarted = NodeTestWaiter<Void>()
    var resets = 0
    private var pendingRead: CheckedContinuation<Data?, Error>?
    private var interrupted = false
    func read(maxBytes: Int) async throws -> Data? {
        guard !self.interrupted else { throw CancellationError() }
        // Like UniFFI, this await ignores Task.cancel(). Only explicit transport
        // interruption releases it, so the regression cannot pass on cancellation alone.
        return try await withCheckedThrowingContinuation { continuation in
            self.pendingRead = continuation
            self.readStarted.resolve(())
        }
    }

    func write(_ bytes: Data) async throws {}
    func finish() async throws {}
    func reset(code: Int64) async {
        self.resets += 1
        self.interrupt()
    }

    func stop(code: Int64) async {
        self.interrupt()
    }

    private func interrupt() {
        self.interrupted = true
        self.pendingRead?.resume(throwing: CancellationError())
        self.pendingRead = nil
    }
}

private actor NodeClosedEndpoint: AurotroneIDNodeEndpoint {
    let code: Int64
    var dials = 0
    var keys: [String] = []
    init(code: Int64) {
        self.code = code
    }

    func connect(serverKey: String, relayURL: URL, alpn: Data) async throws -> any AurotroneIDNodeConnection {
        self.dials += 1
        self.keys.append(serverKey)
        return NodeClosedConnection(code: self.code)
    }

    func relayStatus() async -> [AurotroneIDNodeRelayStatus] {
        []
    }

    func shutdown() async {}
}

private actor NodeKeySequence {
    var keys: [String]
    init(_ keys: [String]) {
        self.keys = keys
    }

    func next() throws -> String {
        guard !self.keys.isEmpty else { throw AurotroneIDNodeEnrollmentError.rollback }
        return self.keys.removeFirst()
    }
}

private struct NodeClosedConnection: AurotroneIDNodeConnection {
    let code: Int64
    func openBi() async throws -> any AurotroneIDNodeStream {
        throw AurotroneIDNodeTransportError.closed
    }

    func closed() async throws -> AurotroneIDNodeClose {
        .init(code: self.code, kind: .application)
    }

    func close(code: Int64) async {}
}

/// The transport boundary deliberately permits opening after close: the tunnel owner must never
/// hand the superseded connection to a pending caller, regardless of FFI close completion timing.
private actor NodeOverlappingConnection: AurotroneIDNodeConnection {
    var opens = 0
    var closes: [Int64] = []
    let stream = NodeTestStream(input: Data())
    let blockOpen: Bool
    nonisolated let openStarted = NodeTestWaiter<Void>()
    nonisolated let releaseOpen = NodeTestWaiter<Void>()
    let closeCode: Int64?
    init(blockOpen: Bool = false, closeCode: Int64? = nil) {
        self.blockOpen = blockOpen
        self.closeCode = closeCode
    }

    func openBi() async throws -> any AurotroneIDNodeStream {
        self.opens += 1
        self.openStarted.resolve(())
        if self.blockOpen { try await self.releaseOpen.wait() }
        return self.stream
    }

    func closed() async throws -> AurotroneIDNodeClose {
        if let closeCode { return .init(code: closeCode, kind: .application) }
        return try await NodeTestWaiter<AurotroneIDNodeClose>().wait()
    }

    func close(code: Int64) async {
        self.closes.append(code)
    }
}

private actor NodeOverlappingEndpoint: AurotroneIDNodeEndpoint {
    let oldKey: String
    nonisolated let oldDialStarted = NodeTestWaiter<Void>()
    nonisolated let newDialStarted = NodeTestWaiter<Void>()
    nonisolated let releaseOldDial = NodeTestWaiter<Void>()
    nonisolated let releaseNewDial = NodeTestWaiter<Void>()
    let oldConnection: NodeOverlappingConnection
    var dials: [String] = []
    init(oldKey: String, blockOldStream: Bool = false, oldCloseCode: Int64? = nil) {
        self.oldKey = oldKey
        self.oldConnection = NodeOverlappingConnection(blockOpen: blockOldStream, closeCode: oldCloseCode)
    }

    func connect(serverKey: String, relayURL: URL, alpn: Data) async throws -> any AurotroneIDNodeConnection {
        self.dials.append(serverKey)
        if serverKey == self.oldKey {
            self.oldDialStarted.resolve(())
            try await self.releaseOldDial.wait()
            return self.oldConnection
        }
        self.newDialStarted.resolve(())
        try await self.releaseNewDial.wait()
        return NodeOverlappingConnection()
    }

    func relayStatus() async -> [AurotroneIDNodeRelayStatus] {
        []
    }

    func shutdown() async {}
}

private struct NodeRevokedEndpoint: AurotroneIDNodeEndpoint {
    let connection = NodeRevokedConnection()
    let stopped = NodeTestWaiter<Void>()

    func connect(serverKey: String, relayURL: URL, alpn: Data) -> any AurotroneIDNodeConnection {
        self.connection
    }

    func relayStatus() -> [AurotroneIDNodeRelayStatus] {
        []
    }

    func shutdown() {
        self.stopped.resolve(())
    }
}

private actor NodeRevokedConnection: AurotroneIDNodeConnection {
    nonisolated let watching = NodeTestWaiter<Void>()
    nonisolated let revoke = NodeTestWaiter<Void>()
    private var waits = 0

    func openBi() -> any AurotroneIDNodeStream {
        NodeTestStream(input: Data())
    }

    func closed() async throws -> AurotroneIDNodeClose {
        self.waits += 1
        if self.waits == 1 { return try await NodeTestWaiter<AurotroneIDNodeClose>().wait() }
        self.watching.resolve(())
        try await self.revoke.wait()
        return .init(code: 2, kind: .application)
    }

    func close(code: Int64) {}
}
