#if os(macOS) || os(iOS)
import Foundation
#if AUROTRONE_IROH_NATIVE
import AurotroneIroh

public final class AurotroneIDNodeNativeEndpoint: AurotroneIDNodeEndpoint, Sendable {
    public static let isPackaged = true
    private let native: AurotroneIroh.Endpoint
    private let relayState = AurotroneIDNodeNativeRelayState()
    private let relayWatcher: Task<Void, Never>

    public static func bind(identity: AurotroneIDNodeIdentity, relayURL: URL) async throws -> Self {
        try Task.checkCancellation()
        let native = try await identity.withNativeSeed { seed in
            try await AurotroneIroh.bind(
                secretKey: seed,
                relayUrl: relayURL.absoluteString,
                alpns: [],
                ipTransports: true,
                keepAliveMs: AurotroneIDNodeTunnelProtocol.keepAliveMilliseconds)
        }
        if Task.isCancelled {
            await native.shutdown()
            throw CancellationError()
        }
        let endpoint = await Self(native: native)
        if Task.isCancelled {
            await endpoint.shutdown()
            throw CancellationError()
        }
        return endpoint
    }

    private init(native: AurotroneIroh.Endpoint) async {
        self.native = native
        let watcher = await native.watchHomeRelay()
        let state = self.relayState
        self.relayWatcher = Task {
            while let statuses = await watcher.next() {
                await state.update(statuses.map {
                    AurotroneIDNodeRelayStatus(connected: $0.connected, admissionDenied: $0.authDeniedReason != nil)
                })
            }
        }
    }

    public func connect(serverKey: String, relayURL: URL, alpn: Data) async throws -> any AurotroneIDNodeConnection {
        _ = try AurotroneIDNodeIdentity.unhex(serverKey, prefix: "iroh:")
        let token = AurotroneIroh.CancelToken()
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            let connection = try await self.native.connect(
                endpointId: String(serverKey.dropFirst(5)),
                alpn: alpn,
                relayUrl: relayURL.absoluteString,
                directAddrs: [],
                cancel: token)
            if Task.isCancelled {
                try? connection.close(code: 10, reason: Data())
                throw CancellationError()
            }
            return AurotroneIDNodeNativeConnection(native: connection, localID: self.native.id())
        } onCancel: {
            token.cancel()
        }
    }

    public func relayStatus() async -> [AurotroneIDNodeRelayStatus] {
        await self.relayState.statuses
    }

    public func shutdown() async {
        await self.native.shutdown()
        await self.relayWatcher.value
    }
}

private actor AurotroneIDNodeNativeRelayState {
    var statuses: [AurotroneIDNodeRelayStatus] = []
    func update(_ statuses: [AurotroneIDNodeRelayStatus]) {
        self.statuses = statuses
    }
}

final class AurotroneIDNodeNativeConnection: AurotroneIDNodeChannelConnection, Sendable {
    private let localID: String?
    private let native: AurotroneIroh.Connection
    private let closure = AurotroneIDNodeNativeClosure()
    private let monitor: Task<Void, Never>

    init(native: AurotroneIroh.Connection, localID: String? = nil) {
        self.localID = localID
        self.native = native
        let closure = self.closure
        self.monitor = Task {
            let info = await native.closed()
            let kind: AurotroneIDNodeClose.Kind = switch info.kind {
            case .application: .application
            case .locallyClosed: .local
            case .timedOut: .timedOut
            case .reset: .reset
            case .transport: .transport
            }
            await closure.complete(.init(code: info.code, kind: kind))
        }
    }

    deinit {
        try? self.native.close(code: 0, reason: Data())
    }

    func channelBinding() throws -> (clientKey: String, serverKey: String, exporter: Data) {
        guard let localID else { throw AurotroneIDNodeTransportError.wrongRoute }
        return try ("iroh:" + localID, "iroh:" + self.native.remoteId(), self.native.tlsExporterBinding())
    }

    func openBi() async throws -> any AurotroneIDNodeStream {
        let token = AurotroneIroh.CancelToken()
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            let stream = try await self.native.openBi(cancel: token)
            if Task.isCancelled {
                try? await stream.send.reset(code: 4)
                try? await stream.recv.stop(code: 4)
                throw CancellationError()
            }
            return AurotroneIDNodeNativeStream(native: stream, connection: self)
        } onCancel: {
            token.cancel()
        }
    }

    func closed() async throws -> AurotroneIDNodeClose {
        try await self.closure.wait()
    }

    func close(code: Int64) async {
        try? self.native.close(code: code, reason: Data())
    }
}

actor AurotroneIDNodeNativeClosure {
    private var result: AurotroneIDNodeClose?
    private var waiters: [UUID: CheckedContinuation<AurotroneIDNodeClose, any Error>] = [:]

    func wait() async throws -> AurotroneIDNodeClose {
        let id = UUID()
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            if let result = self.result { return result }
            return try await withCheckedThrowingContinuation { self.waiters[id] = $0 }
        } onCancel: {
            Task { await self.cancel(id) }
        }
    }

    func complete(_ result: AurotroneIDNodeClose) {
        guard self.result == nil else { return }
        self.result = result
        let waiters = self.waiters.values
        self.waiters.removeAll()
        for waiter in waiters {
            waiter.resume(returning: result)
        }
    }

    private func cancel(_ id: UUID) {
        self.waiters.removeValue(forKey: id)?.resume(throwing: CancellationError())
    }
}

private struct AurotroneIDNodeNativeStream: AurotroneIDNodeStream {
    let native: AurotroneIroh.BiStream
    let connection: AurotroneIDNodeNativeConnection

    func read(maxBytes: Int) async throws -> Data? {
        guard (1...1_048_576).contains(maxBytes) else { throw AurotroneIDNodeTransportError.oversizedFrame }
        return try await withTaskCancellationHandler {
            try Task.checkCancellation()
            let bytes = try await self.native.recv.read(max: UInt32(maxBytes))
            try Task.checkCancellation()
            return bytes
        } onCancel: {
            Task { try? await self.native.recv.stop(code: 4) }
        }
    }

    func write(_ bytes: Data) async throws {
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            try await self.native.send.write(data: bytes)
            try Task.checkCancellation()
        } onCancel: {
            Task { try? await self.native.send.reset(code: 4) }
        }
    }

    func finish() async throws {
        try await withTaskCancellationHandler {
            try Task.checkCancellation()
            try await self.native.send.finish()
        } onCancel: {
            Task { try? await self.native.send.reset(code: 4) }
        }
    }

    func reset(code: Int64) async {
        try? await self.native.send.reset(code: code)
    }

    func stop(code: Int64) async {
        try? await self.native.recv.stop(code: code)
    }
}
#else
public final class AurotroneIDNodeNativeEndpoint: AurotroneIDNodeEndpoint, Sendable {
    public static let isPackaged = false
    private init() {}

    public static func bind(identity: AurotroneIDNodeIdentity, relayURL: URL) async throws -> Self {
        throw AurotroneIDNodeNativePackagingError.notPackaged
    }

    public func connect(serverKey: String, relayURL: URL, alpn: Data) async throws -> any AurotroneIDNodeConnection {
        throw AurotroneIDNodeNativePackagingError.notPackaged
    }

    public func relayStatus() async -> [AurotroneIDNodeRelayStatus] {
        []
    }

    public func shutdown() async {}
}

enum AurotroneIDNodeNativePackagingError: Error, LocalizedError {
    case notPackaged

    var errorDescription: String? {
        "Native transport not packaged. Build the Apple XCFramework and rebuild with AUROTRONE_IROH_NATIVE=1."
    }
}
#endif
#endif
