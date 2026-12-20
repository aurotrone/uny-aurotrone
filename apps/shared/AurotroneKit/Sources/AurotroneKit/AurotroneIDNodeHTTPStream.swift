import Foundation

public actor AurotroneIDNodeHTTPStream {
    private let tunnel: AurotroneIDNodeTunnel
    private let reader: AurotroneIDNodeFrameReader
    private let stream: any AurotroneIDNodeStream
    private var head: Task<AurotroneIDNodeTunnelCodec.ResponseHead, Error>?
    private var writer: Task<Void, Error>?
    private var finishedBody = false
    private var canceled = false

    private init(tunnel: AurotroneIDNodeTunnel, stream: any AurotroneIDNodeStream) {
        self.tunnel = tunnel
        self.stream = stream
        self.reader = AurotroneIDNodeFrameReader(stream: stream)
    }

    public static func open(
        tunnel: AurotroneIDNodeTunnel, method: String, path: String, headers: [[String]] = []) async throws
        -> AurotroneIDNodeHTTPStream
    {
        let bytes = try AurotroneIDNodeTunnelCodec.requestHead(path: path, headers: headers, method: method)
        let stream = try await tunnel.openStream()
        do {
            try await openAuroIDNodeDeadline(.seconds(10), clock: .init()) { try await stream.write(bytes) }
            return AurotroneIDNodeHTTPStream(tunnel: tunnel, stream: stream)
        } catch {
            await stream.reset(code: 4)
            await stream.stop(code: 4)
            throw error
        }
    }

    public func writeBody(_ bytes: Data) async throws {
        guard !self.canceled, !self.finishedBody else { throw AurotroneIDNodeTransportError.closed }
        let frame = try AurotroneIDNodeTunnelCodec.frame(bytes, limit: AurotroneIDNodeTunnelProtocol.maximumHTTPDataBytes)
        let previous = self.writer
        let stream = self.stream
        let task = Task {
            if let previous { try await previous.value }
            try Task.checkCancellation()
            try await openAuroIDNodeDeadline(.seconds(120), clock: .init()) { try await stream.write(frame) }
        }
        self.writer = task
        do {
            try await withTaskCancellationHandler { try await task.value } onCancel: { task.cancel() }
        } catch {
            await self.cancel()
            throw error
        }
    }

    public func finishBody() async throws {
        guard !self.canceled, !self.finishedBody else { throw AurotroneIDNodeTransportError.closed }
        self.finishedBody = true
        do {
            if let writer = self.writer { try await writer.value }
            try Task.checkCancellation()
            try await self.stream.finish()
        } catch {
            await self.cancel()
            throw error
        }
    }

    public func responseHead() async throws -> AurotroneIDNodeTunnelCodec.ResponseHead {
        guard !self.canceled else { throw AurotroneIDNodeTransportError.closed }
        if let head = self.head { return try await self.waitForHead(head) }
        let reader = self.reader
        let tunnel = self.tunnel
        let task = Task {
            try await openAuroIDNodeDeadline(.seconds(120), clock: .init()) {
                guard let bytes = try await reader.next(limit: AurotroneIDNodeTunnelProtocol.maximumHeadBytes) else {
                    throw AurotroneIDNodeTransportError.truncatedFrame
                }
                let response = try AurotroneIDNodeTunnelCodec.responseHead(bytes)
                guard response.status != 101 else { throw AurotroneIDNodeTransportError.invalidHead }
                await tunnel.received()
                return response
            }
        }
        self.head = task
        return try await self.waitForHead(task)
    }

    private func waitForHead(
        _ task: Task<AurotroneIDNodeTunnelCodec.ResponseHead, Error>) async throws
        -> AurotroneIDNodeTunnelCodec.ResponseHead
    {
        do {
            return try await withTaskCancellationHandler {
                try Task.checkCancellation()
                return try await task.value
            } onCancel: {
                task.cancel()
                Task { await self.cancel() }
            }
        } catch {
            await self.cancel()
            throw error
        }
    }

    public func nextBody() async throws -> Data? {
        _ = try await self.responseHead()
        let reader = self.reader
        do {
            let bytes = try await openAuroIDNodeDeadline(.seconds(120), clock: .init()) {
                try await reader.next(limit: AurotroneIDNodeTunnelProtocol.maximumHTTPDataBytes)
            }
            if bytes != nil { await self.tunnel.received() }
            return bytes
        } catch {
            await self.cancel()
            throw error
        }
    }

    public func cancel() async {
        guard !self.canceled else { return }
        self.canceled = true
        self.head?.cancel()
        self.writer?.cancel()
        await self.stream.reset(code: 4)
        await self.stream.stop(code: 4)
    }
}
