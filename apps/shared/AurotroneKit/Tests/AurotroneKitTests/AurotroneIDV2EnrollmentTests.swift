import CryptoKit
import Foundation
import Synchronization
import Testing
@testable import AurotroneKit

struct AurotroneIDV2EnrollmentTests {
    private typealias JSON = AurotroneIDCanonicalJSON
    private typealias Context = AurotroneIDClientRecoveryContext
    private typealias Failure = AurotroneIDNodeEnrollmentError
    private static let scope = AurotroneIDNodeIdentity.base64URL(Data(repeating: 6, count: 32))

    private static func digest(_ bytes: Data) -> String {
        AurotroneIDNodeIdentity.base64URL(Data(SHA256.hash(data: bytes)))
    }

    private static func kit(_ context: Context) -> String {
        var fields = context.subject
        fields["v"] = .integer(2)
        fields["role"] = .string(context.role.rawValue)
        fields["rootPin"] = .string(context.rootPin)
        fields["kind"] = .string("client-recovery")
        fields["secret"] = .string(AurotroneIDNodeIdentity.base64URL(Data(0..<32)))
        fields["checksum"] = .string(Self.digest(JSON.object(fields).encoded))
        return JSON.object(fields).canonical
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    private static func target(member: Bool = false) throws -> (AurotroneIDV2Enrollment, String) {
        let target = try AurotroneIDV2RouteTests.Target { context in
            let recovery = try AurotroneIDV2Device.recoveryKey(kit: Self.kit(context), context: context)
            let snapshot = JSON.object([
                "v": .integer(2), "kind": .string("grant-snapshot"), "auroId": .string("test"),
                "generation": .string("g1"), "rootPin": .string(context.rootPin), "nodes": .array([]),
                "subjects": .array([.object([
                    "accountId": .string("owner"), "role": .string("owner"), "devices": .array([]),
                    "grantId": .string("new"), "scopeDigest": .string(Self.scope), "recoveryKey": .string(recovery),
                ])]),
            ])
            return Self.digest(Data("aurotrone/grant-snapshot/v2\0".utf8) + snapshot.encoded)
        }
        let text = try target.sign()
        let route = try target.verify(text)
        guard case var .object(item) = Self.listing(.object(target.binding), route: route) else {
            throw Failure.malformed
        }
        if member { item["memberRole"] = .string("viewer") }
        let auro = try AurotroneIDV2Auro(.object(item), accountID: member ? "member" : "owner")
        let kit = Self.kit(auro.context)
        let relay = try #require(URL(string: "https://relay.example.test"))
        return try (AurotroneIDV2Enrollment(auro: auro, relayURL: relay), kit)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    private struct RouteRead: AurotroneIDNodeEnrollmentHTTP {
        let status: Int
        let body: Data

        func send(_ request: URLRequest) throws -> AurotroneIDNodeEnrollmentHTTPResponse {
            #expect(request.url?.absoluteString == "https://discovery.example.test/v2/auros/test/route")
            #expect(request.httpMethod == "GET")
            #expect(request.httpBody == nil)
            #expect(request.value(forHTTPHeaderField: "authorization") == nil)
            #expect(request.value(forHTTPHeaderField: "x-aurotrone-registration-holder") == nil)
            return .init(status: self.status, body: self.body)
        }
    }

    private struct AccountRead: AurotroneIDNodeEnrollmentHTTP {
        let items: [JSON]?

        func send(_ request: URLRequest) throws -> AurotroneIDNodeEnrollmentHTTPResponse {
            #expect(request.url?.path == "/v2/account/auros")
            #expect(request.httpMethod == "GET")
            #expect(request.value(forHTTPHeaderField: "authorization") == "Bearer ds_owner")
            guard let items else { throw URLError(.notConnectedToInternet) }
            return .init(status: 200, body: JSON.array(items).encoded)
        }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `a signed in owner can select a auro after a signed route change`() async throws {
        let target = try AurotroneIDV2RouteTests.Target()
        let original = try target.verify(target.sign())
        let server = "iroh:" + String(repeating: "cd", count: 32)
        let text = try target.sign([
            "revision": .integer(1), "predecessorDigest": .string(original.routeDigest), "serverKey": .string(server),
        ])
        let route = try target.verify(text, previous: original)
        let item = Self.listing(.object(target.binding), route: route)
        let origin = try #require(URL(string: "https://discovery.example.test"))
        let discovery = AurotroneIDDiscoveryAccount(origin: origin, http: AccountRead(items: [item]))
        let session = AurotroneIDDiscoverySession(token: "ds_owner", accountID: "owner", email: nil, expiresAt: 300)
        let auros = try await discovery.accessibleAuros(session)
        let auro = try #require(auros.first)
        #expect(auro.hostname == "auro.example.test")
        #expect(auro.route.checkpoint == route.checkpoint)
        let keys = try AurotroneIDV2Keys()
        let saved = AurotroneIDV2Channel(
            device: keys.device,
            context: target.context,
            route: original,
            grantID: "owner-grant",
            scopeDigest: Self.scope,
            clientKey: keys.peer.peerKey)
        let resolver = AurotroneIDV2DialRoute(saved)
        let dial = try await resolver.resolve(session: session, discovery: discovery) { updated in
            #expect(updated.route.checkpoint == route.checkpoint)
        }
        #expect(dial.route.serverKey == server)
        #expect(dial.route.checkpoint == route.checkpoint)
        #expect(dial.clientKey == saved.clientKey)
        #expect(dial.grantID == saved.grantID)
        #expect(dial.scopeDigest == saved.scopeDigest)
        let expired = try await resolver.resolve(session: nil, discovery: discovery) { _ in
            Issue.record("An expired session must not change the saved route")
        }
        #expect(expired.route.serverKey == server)
        let offline = AurotroneIDDiscoveryAccount(origin: origin, http: AccountRead(items: nil))
        let retained = try await resolver.resolve(session: session, discovery: offline) { _ in
            Issue.record("An offline lookup must not change the saved route")
        }
        #expect(retained.route.checkpoint == route.checkpoint)
        #expect(throws: Failure.self) { try AurotroneIDV2Auro(item, accountID: "someone-else") }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    private static func listing(_ binding: JSON, route: AurotroneIDV2Route) -> JSON {
        .object([
            "current": .object([
                "binding": binding, "bindingDigest": .string(route.bindingDigest),
                "route": route.checkpoint, "checkpoint": .object(["bindingDigest": .string(route.bindingDigest)]),
            ]),
            "routeText": .string(route.text), "serverKey": .string(route.serverKey),
        ])
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `only a verified replacement generation confirms an owner reset`() async throws {
        let (enrollment, kit) = try Self.target()
        let evidence = try await self.enroll(Relay(enrollment, mode: .accept), kit: kit).encoded
        let credential = try AurotroneIDV2Credential.restore(
            evidence: evidence,
            secret: enrollment.keys.secret,
            hostname: enrollment.target.hostname,
            auroID: enrollment.target.auroID)
        let resolver = AurotroneIDV2DialRoute(credential.channel)
        let origin = try #require(URL(string: "https://discovery.example.test"))
        let session = AurotroneIDDiscoverySession(token: "ds_owner", accountID: "owner", email: nil, expiresAt: .max)
        func resolve(_ items: [JSON]) async throws -> AurotroneIDV2Channel {
            try await resolver.resolve(
                session: session,
                discovery: AurotroneIDDiscoveryAccount(origin: origin, http: AccountRead(items: items)))
            { _ in
                Issue.record("A replacement binding is never installed as a route update")
            }
        }
        let malformed = try await resolve([.null])
        #expect(malformed.clientKey == credential.channel.clientKey)
        await #expect(throws: Failure.notAdmitted) { try await resolve([]) }
        let other = try AurotroneIDV2RouteTests.Target()
        let changed = try Self.listing(.object(other.binding), route: other.verify(other.sign()))
        await #expect(throws: Failure.notAdmitted) { try await resolve([changed]) }
        let reset = try AurotroneIDV2RouteTests.Target(generation: "g2")
        let replacement = try Self.listing(.object(reset.binding), route: reset.verify(reset.sign()))
        await #expect(throws: Failure.ownerReset) { try await resolve([replacement]) }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `automatic route refresh survives offline restart with the same device keys`() async throws {
        let (enrollment, kit) = try Self.target()
        let evidence = try await self.enroll(Relay(enrollment, mode: .accept), kit: kit).encoded
        let target = enrollment.target
        let credential = try AurotroneIDV2Credential.restore(
            evidence: evidence, secret: enrollment.keys.secret, hostname: target.hostname, auroID: target.auroID)
        let resolver = AurotroneIDV2DialRoute(credential.channel)
        let signer = try AurotroneIDV2RouteTests.Target()
        let server = "iroh:" + String(repeating: "cd", count: 32)
        let text = try signer.sign([
            "bindingDigest": .string(target.route.bindingDigest), "revision": .integer(2),
            "predecessorDigest": .string(Self.digest(Data([1]))), "serverKey": .string(server),
        ])
        let route = try AurotroneIDV2Route(
            binding: target.binding,
            bindingDigest: target.route.bindingDigest,
            context: target.context,
            hostname: target.hostname,
            text: text,
            predecessor: AurotroneIDV2Route.predecessor(text: text, bindingDigest: target.route.bindingDigest))
        let origin = try #require(URL(string: "https://discovery.example.test"))
        let session = AurotroneIDDiscoverySession(token: "ds_owner", accountID: "owner", email: nil, expiresAt: .max)
        let listing = Self.listing(target.binding, route: route)
        let discovery = AurotroneIDDiscoveryAccount(origin: origin, http: AccountRead(items: [listing]))
        await #expect(throws: Failure.unavailable) {
            try await resolver.resolve(session: session, discovery: discovery) { _ in throw Failure.unavailable }
        }
        let unchanged = try await resolver.resolve(session: nil, discovery: discovery) { _ in
            Issue.record("An expired session must not retry a failed write")
        }
        #expect(unchanged.route.checkpoint == credential.channel.route.checkpoint)
        let written = Mutex<Data?>(nil)
        let dial = try await resolver.resolve(session: session, discovery: discovery) { auro in
            let updated = try credential.updatingRoute(.discovered(auro), evidence: evidence)
            written.withLock { $0 = updated }
        }
        #expect(dial.route.serverKey == server)
        let saved = written.withLock { $0 }
        let persisted = try #require(saved)
        let restored = try AurotroneIDV2Credential.restore(
            evidence: persisted, secret: enrollment.keys.secret, hostname: target.hostname, auroID: target.auroID)
        let restarted = AurotroneIDV2DialRoute(restored.channel)
        let stale = Self.listing(target.binding, route: target.route)
        let responses: [[JSON]?] = [nil, [listing], [stale]]
        for items in responses {
            let lookup = AurotroneIDDiscoveryAccount(origin: origin, http: AccountRead(items: items))
            let retained = try await restarted.resolve(session: session, discovery: lookup) { _ in
                Issue.record("An offline, unchanged or stale lookup must not rewrite the saved route")
            }
            #expect(retained.route.checkpoint == route.checkpoint)
            #expect(retained.clientKey == enrollment.keys.peer.peerKey)
            #expect(retained.device.keys == enrollment.keys.device.keys)
        }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `route reads require the exact route envelope and a successful GET`() async throws {
        let origin = try #require(URL(string: "https://discovery.example.test"))
        let rejected = AurotroneIDDiscoveryAccount(origin: origin, http: RouteRead(status: 404, body: Data()))
        await #expect(throws: Failure.discoveryRejected(404)) { try await rejected.signedRoute(auroID: "test") }
        await #expect(throws: Failure.malformed) { try await rejected.signedRoute(auroID: "../test") }
        let head = JSON.object(["route": .string("unverified"), "checkpoint": .null])
        let wrong = AurotroneIDDiscoveryAccount(origin: origin, http: RouteRead(status: 200, body: head.encoded))
        await #expect(throws: Failure.malformed) { try await wrong.signedRoute(auroID: "test") }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    private actor Relay: AurotroneIDNodeEnrollmentHTTP {
        enum Mode {
            case accept, wrongPeer, wrongMethod, unsigned, badSignature, changedRequest, badRoute, wrongStatus
            case lostResult, successor, approval
        }

        let mode: Mode
        let enrollment: AurotroneIDV2Enrollment
        var staged: JSON?
        var stagedID: UUID?
        var replacement: UUID?
        var calls = 0
        var challenge: JSON?
        var confirmed = false
        let askOwner: Bool
        let operationID: String
        let cancelStatus: Int
        nonisolated let proofSent = Mutex(false)

        init(
            _ enrollment: AurotroneIDV2Enrollment,
            mode: Mode,
            askOwner: Bool = false,
            operationID: String = "operation",
            cancelStatus: Int = 204)
        {
            self.enrollment = enrollment
            self.mode = mode
            self.askOwner = askOwner
            self.operationID = operationID
            self.cancelStatus = cancelStatus
        }

        func confirm(_ code: String, matches: Bool) throws -> Bool {
            #expect(self.calls == 2)
            #expect(self.staged == nil)
            guard case var .object(body) = self.challenge else { throw Failure.malformed }
            body["kind"] = .string("client-recovery-request")
            body["profile"] = .string("Ed25519+ML-DSA-87")
            body["v"] = .integer(2)
            let bytes = Data("aurotrone/client-recovery/request/v2\0".utf8) + JSON.object(body).encoded
            let digest = Data(SHA256.hash(data: bytes))
            #expect(try code == AurotroneIDV2Enrollment.comparisonCode(digest))
            self.confirmed = matches
            return matches
        }

        func stage(_ record: JSON, id: UUID, replacing previous: UUID?) throws {
            #expect(self.confirmed == (self.mode == .approval))
            #expect(previous == self.stagedID)
            if let previous {
                #expect(previous != id)
                self.replacement = id
                throw Failure.unavailable
            }
            self.stagedID = id
            self.staged = record
        }

        func send(_ request: URLRequest) throws -> AurotroneIDNodeEnrollmentHTTPResponse {
            self.calls += 1
            let path = "/v2/auros/test/enroll-requests"
            let bearer = request.value(forHTTPHeaderField: "authorization")
            #expect(bearer == (self.calls == 1 ? "Bearer fresh" : "Bearer ds_session"))
            let peer = self.enrollment.keys.peer.peerKey
            let method = self.mode == .approval ? "approval" : "kit"
            if request.url?.path == path + "/req/cancel" {
                #expect(self.mode == .approval)
                #expect(request.httpMethod == "POST")
                #expect(request.httpBody == JSON.object([:]).encoded)
                return .init(status: self.cancelStatus, body: Data())
            }
            switch self.calls {
            case 1:
                #expect(request.url?.path == path)
                #expect(request.httpMethod == "POST")
                var body: [String: JSON] = [
                    "keys": self.enrollment.keys.device.keys, "peerKey": .string(peer), "method": .string(method),
                ]
                if self.askOwner { body["askOwner"] = .bool(true) }
                #expect(request.httpBody == JSON.object(body).encoded)
                return .init(status: self.mode == .wrongStatus ? 200 : 201, body: Data(#"{"requestId":"req"}"#.utf8))
            case 2:
                #expect(request.url?.path == path + "/req")
                #expect(request.httpMethod == "GET")
                let target = self.enrollment.target
                var fields = target.context.subject
                fields["rootPin"] = .string(target.context.rootPin)
                fields["role"] = .string(target.context.role.rawValue)
                fields["bindingDigest"] = .string(target.route.bindingDigest)
                let kit = AurotroneIDV2EnrollmentTests.kit(target.context)
                if target.memberRole != nil, self.mode == .approval {
                    fields["recoveryKey"] = .string("")
                } else {
                    let key = try AurotroneIDV2Device.recoveryKey(kit: kit, context: target.context)
                    fields["recoveryKey"] = .string(key)
                }
                fields["method"] = .string(self.mode == .wrongMethod ? "approval" : method)
                fields["peerKey"] = .string(self.mode == .wrongPeer ? target.route.serverKey : peer)
                fields["grantId"] = .string("new")
                fields["scopeDigest"] = .string(target.memberScope ?? AurotroneIDV2EnrollmentTests.scope)
                fields["keys"] = self.enrollment.keys.device.keys
                fields["predecessorRevision"] = .integer(1)
                fields["predecessorDigest"] = .string(AurotroneIDV2EnrollmentTests.digest(Data([1])))
                fields["operationId"] = .string(self.operationID)
                fields["challenge"] = .string(AurotroneIDV2EnrollmentTests.digest(Data([2])))
                fields["expiresAtMs"] = .integer(111_000)
                self.challenge = .object(fields)
                var state: [String: JSON] = ["request": .object(fields), "proofAccepted": .bool(false)]
                if self.mode != .unsigned {
                    let signing = try AurotroneIDV2RouteTests.Target()
                    let key = self.mode == .badSignature ? signing.owner : signing.gateway
                    let bytes = Data("aurotrone/enrollment-challenge/v2\0".utf8) + JSON.object(fields).encoded
                    state["gatewaySignature"] = try .string(AurotroneIDNodeIdentity.base64URL(key.signature(for: bytes)))
                }
                return .init(status: 200, body: JSON.object(state).encoded)
            case 3:
                let staged = self.staged
                #expect(staged != nil)
                #expect(request.url?.path == path + "/req/proof")
                #expect(request.httpMethod == "POST")
                let body = try JSON.parse(#require(request.httpBody)).fields(["proof"])
                let proof = try body["proof"]!.fields(self.mode == .approval ? ["device"] : ["device", "recovery"])
                _ = try proof["device"]!.fields(["ed25519", "mlDsa87"])
                self.proofSent.withLock { $0 = true }
                return .init(status: 204, body: Data())
            case 4:
                if self.mode == .lostResult { throw URLError(.networkConnectionLost) }
                #expect(request.url?.path == path + "/req")
                var result: [String: JSON] = ["ok": .bool(true)]
                if self.mode == .badRoute { result["route"] = .string("{}") }
                if self.mode == .successor {
                    let current = self.enrollment.target.route
                    let signing = try AurotroneIDV2RouteTests.Target()
                    result["route"] = try .string(signing.sign([
                        "bindingDigest": .string(current.bindingDigest), "revision": .integer(1),
                        "predecessorDigest": .string(current.routeDigest),
                    ]))
                }
                guard let challenge = self.challenge else { throw Failure.malformed }
                return .init(status: 200, body: JSON.object([
                    "request": self.mode == .changedRequest ? .object([:]) : challenge,
                    "proofAccepted": .bool(true), "result": .object(result),
                ]).encoded)
            default: throw Failure.timeout
            }
        }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    private func enroll(
        _ relay: Relay,
        kit: String?,
        account: String = "owner",
        askOwner: Bool = false,
        matches: Bool = true,
        withdrawBeforeCode: Bool = false,
        withdrawAfterProof: Bool = false) async throws -> JSON
    {
        let origin = try #require(URL(string: "https://discovery.example.test"))
        let id = try await relay.enrollment.enroll(
            kit: kit,
            askOwner: askOwner,
            withdrawing: { withdrawBeforeCode || (withdrawAfterProof && relay.proofSent.withLock { $0 }) },
            session: .init(token: "ds_session", accountID: account, email: nil, expiresAt: 300),
            idToken: "fresh",
            discovery: .init(origin: origin, http: relay),
            now: { 1000 },
            wait: { throw Failure.timeout },
            confirm: { try await relay.confirm($0, matches: matches) },
            stage: { try await relay.stage($0, id: $1, replacing: $2) })
        #expect(await relay.stagedID == id)
        let record = await relay.staged
        return try #require(record)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `owner recovery pins grant and restores only the exact device pair and independent peer`() async throws {
        let (enrollment, kit) = try Self.target()
        let relay = Relay(enrollment, mode: .accept)
        let result = try await self.enroll(relay, kit: kit)
        #expect(await relay.calls == 4)
        #expect(await relay.staged == result)
        let restored = try AurotroneIDV2Credential.restore(
            evidence: result.encoded,
            secret: enrollment.keys.secret,
            hostname: enrollment.target.hostname,
            auroID: enrollment.target.auroID)
        #expect(restored.identity.peerKey == enrollment.keys.peer.peerKey)
        #expect(restored.channel.device.keys == enrollment.keys.device.keys)
        #expect(restored.serverKey == enrollment.target.route.serverKey)
        #expect(throws: Failure.invalidIdentity) {
            try AurotroneIDV2Credential.restore(
                evidence: result.encoded,
                secret: SymmetricKey(size: .init(bitCount: 768)),
                hostname: enrollment.target.hostname,
                auroID: enrollment.target.auroID)
        }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `lost result retains the exact staged operation for an admission check`() async throws {
        let (enrollment, kit) = try Self.target()
        let relay = Relay(enrollment, mode: .lostResult)
        await #expect(throws: URLError.self) { try await self.enroll(relay, kit: kit) }
        let staged = await relay.staged
        let record = try #require(staged)
        guard case let .object(fields) = record else { throw Failure.malformed }
        #expect(fields["operationId"] == .string("operation"))
        let restored = try AurotroneIDV2Credential.restore(
            evidence: record.encoded,
            secret: enrollment.keys.secret,
            hostname: enrollment.target.hostname,
            auroID: enrollment.target.auroID)
        #expect(restored.channel.device.keys == enrollment.keys.device.keys)
        #expect(restored.identity.peerKey == enrollment.keys.peer.peerKey)
        #expect(await relay.calls == 4)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `a failed route successor write leaves the staged credential independently restorable`() async throws {
        let (enrollment, kit) = try Self.target()
        let relay = Relay(enrollment, mode: .successor)
        await #expect(throws: Failure.unavailable) { try await self.enroll(relay, kit: kit) }
        let staged = await relay.staged
        let original = try #require(staged)
        #expect(await relay.replacement != nil)
        let restored = try AurotroneIDV2Credential.restore(
            evidence: original.encoded,
            secret: enrollment.keys.secret,
            hostname: enrollment.target.hostname,
            auroID: enrollment.target.auroID)
        #expect(restored.identity.peerKey == enrollment.keys.peer.peerKey)
        #expect(restored.channel.route.revision == 0)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `signed route updates keep device keys and reject rollback even after restoration`() async throws {
        let (enrollment, kit) = try Self.target()
        let relay = Relay(enrollment, mode: .accept)
        var evidence = try await self.enroll(relay, kit: kit).encoded
        let signing = try AurotroneIDV2RouteTests.Target()
        func restore(_ data: Data) throws -> AurotroneIDV2Credential {
            try AurotroneIDV2Credential.restore(
                evidence: data,
                secret: enrollment.keys.secret,
                hostname: enrollment.target.hostname,
                auroID: enrollment.target.auroID)
        }
        var credential = try restore(evidence)
        for revision in 1...3 {
            let next = try signing.sign([
                "bindingDigest": .string(enrollment.target.route.bindingDigest), "revision": .integer(Int64(revision)),
                "predecessorDigest": .string(credential.channel.route.routeDigest),
                "serverKey": .string("iroh:" + String(repeating: "0\(revision)", count: 32)),
            ])
            let origin = try #require(URL(string: "https://discovery.example.test"))
            let http = RouteRead(status: 200, body: JSON.object(["route": .string(next)]).encoded)
            let discovery = AurotroneIDDiscoveryAccount(origin: origin, http: http)
            let fetched = try await discovery.signedRoute(auroID: enrollment.target.auroID)
            evidence = try credential.updatingRoute(.signed(fetched), evidence: evidence)
            credential = try restore(evidence)
            #expect(credential.channel.route.revision == Int64(revision))
            #expect(credential.channel.device.keys == enrollment.keys.device.keys)
            #expect(credential.identity.peerKey == enrollment.keys.peer.peerKey)
            #expect(throws: Failure.rollback) {
                try credential.updatingRoute(.signed(enrollment.target.route.text), evidence: evidence)
            }
        }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `v1 pin and kit or another account never start a v2 ceremony`() async throws {
        #expect(throws: Failure.self) { try AurotroneIDV2Auro(.object(["v": .integer(1)]), accountID: "owner") }
        let (enrollment, kit) = try Self.target()
        let relay = Relay(enrollment, mode: .accept)
        await #expect(throws: AurotroneIDOwnerEnrollmentError.kitInvalid) {
            try await self.enroll(relay, kit: "OCK1-old")
        }
        await #expect(throws: Failure.notAdmitted) { try await self.enroll(relay, kit: kit, account: "other") }
        #expect(await relay.calls == 0)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `reject unsigned and altered enrollment replies`() async throws {
        let (enrollment, kit) = try Self.target()
        let invalid: [Relay.Mode] = [
            .wrongPeer, .wrongMethod, .unsigned, .badSignature, .changedRequest, .badRoute, .wrongStatus,
        ]
        for mode in invalid {
            let relay = Relay(enrollment, mode: mode)
            await #expect(throws: Failure.self) { try await self.enroll(relay, kit: kit) }
            if [.wrongPeer, .wrongMethod, .unsigned, .badSignature].contains(mode) {
                #expect(await relay.calls == 2)
                #expect(await relay.staged == nil)
            }
        }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `comparison codes match the shared approval vectors`() throws {
        let skipped = Data([0xFF, 0xC0, 0x1A, 0x2B, 0x3C, 0x4D, 0x5E, 0x6F]) + Data(count: 24)
        #expect(try AurotroneIDV2Enrollment.comparisonCode(Data(0..<32)) == "222J-62T6")
        #expect(try AurotroneIDV2Enrollment.comparisonCode(skipped) == "23PC-UXBQ")
        #expect(try AurotroneIDV2Enrollment.comparisonCode(Data(repeating: 0xFA, count: 32)) == "DYHQ-ZSVD")
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `comparison codes reject wrong lengths and never pad an incomplete group`() {
        let sevenGroups = Data(repeating: 0xFF, count: 27) + Data([0xF0, 0, 0, 0, 0])
        for digest in [Data(count: 31), Data(count: 33), sevenGroups] {
            #expect(throws: Failure.malformed) { try AurotroneIDV2Enrollment.comparisonCode(digest) }
        }
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `approval posts only device proof after explicit code agreement`() async throws {
        let (enrollment, _) = try Self.target()
        let declined = Relay(enrollment, mode: .approval)
        await #expect(throws: AurotroneIDV2Enrollment.Withdrawn.self) {
            try await self.enroll(declined, kit: nil, matches: false)
        }
        #expect(await declined.calls == 3)
        #expect(await declined.staged == nil)
        let accepted = Relay(enrollment, mode: .approval)
        _ = try await self.enroll(accepted, kit: nil)
        #expect(await accepted.calls == 4)
        #expect(await accepted.confirmed)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test(arguments: [false, true])
    func `member approval checks the signed audience before showing a code`(askOwner: Bool) async throws {
        let (enrollment, _) = try Self.target(member: true)
        let accepted = Relay(
            enrollment, mode: .approval, askOwner: askOwner, operationID: askOwner ? "owner:operation" : "operation")
        _ = try await self.enroll(accepted, kit: nil, account: "member", askOwner: askOwner)
        #expect(await accepted.confirmed)
        #expect(await accepted.calls == 4)
        let redirected = Relay(
            enrollment, mode: .approval, askOwner: askOwner, operationID: askOwner ? "operation" : "owner:operation")
        await #expect(throws: Failure.notAdmitted) {
            try await self.enroll(redirected, kit: nil, account: "member", askOwner: askOwner)
        }
        #expect(await redirected.calls == 2)
        #expect(await redirected.confirmed == false)
        #expect(await redirected.staged == nil)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `only approval for a member can ask the owner`() async throws {
        let (owner, _) = try Self.target()
        let ownerRelay = Relay(owner, mode: .approval)
        await #expect(throws: Failure.notAdmitted) { try await self.enroll(ownerRelay, kit: nil, askOwner: true) }
        #expect(await ownerRelay.calls == 0)
        let (member, kit) = try Self.target(member: true)
        let memberRelay = Relay(member, mode: .accept)
        await #expect(throws: Failure.notAdmitted) {
            try await self.enroll(memberRelay, kit: kit, account: "member", askOwner: true)
        }
        #expect(await memberRelay.calls == 0)
        _ = try await self.enroll(memberRelay, kit: kit, account: "member")
        #expect(await memberRelay.calls == 4)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test func `the applicant can withdraw before the gateway challenges the device`() async throws {
        let (member, _) = try Self.target(member: true)
        let relay = Relay(member, mode: .approval, askOwner: true)
        await #expect(throws: AurotroneIDV2Enrollment.Withdrawn.self) {
            try await self.enroll(relay, kit: nil, account: "member", askOwner: true, withdrawBeforeCode: true)
        }
        #expect(await relay.calls == 2)
        #expect(await relay.staged == nil)
    }

    @available(macOS 26, iOS 26, watchOS 26, tvOS 26, visionOS 26, *)
    @Test(arguments: [204, 409])
    func `only a confirmed withdrawal identifies staged keys for removal`(status: Int) async throws {
        let (member, _) = try Self.target(member: true)
        let relay = Relay(member, mode: .approval, askOwner: true, operationID: "owner:operation", cancelStatus: status)
        do {
            _ = try await self.enroll(relay, kit: nil, account: "member", askOwner: true, withdrawAfterProof: true)
            Issue.record("A withdrawn or claimed request must not report admission")
        } catch let error as AurotroneIDV2Enrollment.Withdrawn {
            #expect(status == 204)
            let staged = await relay.stagedID
            #expect(staged != nil)
            #expect(error.stagedID == staged)
        } catch let error as Failure {
            #expect(status == 409)
            #expect(error == .discoveryRejected(409))
        }
        #expect(await relay.calls == 4)
    }
}
