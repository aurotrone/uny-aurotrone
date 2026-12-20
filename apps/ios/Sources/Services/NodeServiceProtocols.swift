import CoreLocation
import Foundation
import AurotroneKit

struct AurotroneCameraSnapResult: Encodable, Sendable {
    let format: String
    let base64: String
    let width: Int
    let height: Int
}

struct AurotroneCameraClipResult: Encodable, Sendable {
    let format: String
    let base64: String
    let durationMs: Int
    let hasAudio: Bool
}

struct AurotroneCameraDeviceInfo: Codable, Sendable {
    var id: String
    var name: String
    var position: String
    var deviceType: String
}

protocol CameraServicing: Sendable {
    func listDevices() async -> [AurotroneCameraDeviceInfo]
    func snap(
        params: AurotroneCameraSnapParams,
        defaultFacing: AurotroneCameraFacing) async throws -> AurotroneCameraSnapResult
    func clip(
        params: AurotroneCameraClipParams,
        defaultFacing: AurotroneCameraFacing) async throws -> AurotroneCameraClipResult
}

protocol ScreenRecordingServicing: Sendable {
    func record(
        screenIndex: Int?,
        durationMs: Int?,
        fps: Double?,
        includeAudio: Bool?,
        outPath: String?) async throws -> String
}

@MainActor
protocol LocationServicing: Sendable {
    func authorizationStatus() -> CLAuthorizationStatus
    func accuracyAuthorization() -> CLAccuracyAuthorization
    func authorizationSnapshot() -> LocationAuthorizationSnapshot
    func ensureAuthorization(
        mode: AurotroneLocationMode,
        isCurrent: @MainActor () -> Bool) async -> CLAuthorizationStatus
    func currentLocation(
        params: AurotroneLocationGetParams,
        desiredAccuracy: AurotroneLocationAccuracy,
        maxAgeMs: Int?,
        timeoutMs: Int?) async throws -> CLLocation
    func setBackgroundLocationUpdatesEnabled(_ enabled: Bool)
    func setAuthorizationChangeHandler(
        _ handler: @escaping @MainActor @Sendable (LocationAuthorizationSnapshot) -> Void)
    func startMonitoringSignificantLocationChanges(onUpdate: @escaping @Sendable (CLLocation) -> Void)
    func stopMonitoringSignificantLocationChanges()
}

@MainActor
protocol DeviceStatusServicing: Sendable {
    func status() async throws -> AurotroneDeviceStatusPayload
    func info() -> AurotroneDeviceInfoPayload
}

protocol PhotosServicing: Sendable {
    func latest(params: AurotronePhotosLatestParams) async throws -> AurotronePhotosLatestPayload
}

protocol ContactsServicing: Sendable {
    func search(params: AurotroneContactsSearchParams) async throws -> AurotroneContactsSearchPayload
    func add(params: AurotroneContactsAddParams) async throws -> AurotroneContactsAddPayload
}

protocol CalendarServicing: Sendable {
    func events(params: AurotroneCalendarEventsParams) async throws -> AurotroneCalendarEventsPayload
    func add(params: AurotroneCalendarAddParams) async throws -> AurotroneCalendarAddPayload
}

protocol RemindersServicing: Sendable {
    func list(params: AurotroneRemindersListParams) async throws -> AurotroneRemindersListPayload
    func add(params: AurotroneRemindersAddParams) async throws -> AurotroneRemindersAddPayload
}

protocol MotionServicing: Sendable {
    func activities(params: AurotroneMotionActivityParams) async throws -> AurotroneMotionActivityPayload
    func pedometer(params: AurotronePedometerParams) async throws -> AurotronePedometerPayload
}

typealias WatchMessagingStatus = AurotroneWatchStatusPayload

struct WatchExecApprovalResolveEvent: Codable, Equatable, Sendable {
    var replyId: String
    var approvalId: String
    var gatewayStableID: String?
    var decision: AurotroneWatchExecApprovalDecision
    var sentAtMs: Int64?
    var transport: String
}

typealias WatchExecApprovalSnapshotRequestItem = AurotroneWatchExecApprovalSnapshotRequestItem

struct WatchExecApprovalSnapshotRequestEvent: Equatable, Sendable {
    var requestId: String
    var gatewayStableID: String?
    var heldApprovals: [WatchExecApprovalSnapshotRequestItem] = []
    var sentAtMs: Int64?
    var transport: String
}

struct WatchAppSnapshotRequestEvent: Equatable, Sendable {
    var requestId: String
    var sentAtMs: Int64?
    var transport: String
}

struct WatchAppCommandEvent: Codable, Equatable, Sendable {
    var commandId: String
    var command: AurotroneWatchAppCommand
    var sessionKey: String?
    var gatewayStableID: String?
    var text: String?
    var sentAtMs: Int64?
    var transport: String
}

typealias WatchNotificationSendResult = AurotroneWatchNotifyPayload

protocol WatchMessagingServicing: AnyObject, Sendable {
    func status() async -> WatchMessagingStatus
    func setStatusHandler(_ handler: (@Sendable (WatchMessagingStatus) -> Void)?)
    func setChatDeliveryHandler(
        _ handler: (@Sendable (AurotroneWatchChatDeliveryCommand) async throws -> Void)?)
    func setChatDeliveryReceiptAckHandler(
        _ handler: (@Sendable (AurotroneWatchChatDeliveryReceiptAck) async throws -> Void)?)
    func setLegacyChatRejectedHandler(_ handler: (@Sendable () -> Void)?)
    func setExecApprovalResolveHandler(_ handler: (@Sendable (WatchExecApprovalResolveEvent) -> Void)?)
    func setExecApprovalSnapshotRequestHandler(
        _ handler: (@Sendable (WatchExecApprovalSnapshotRequestEvent) -> Void)?)
    func setAppSnapshotRequestHandler(_ handler: (@Sendable (WatchAppSnapshotRequestEvent) -> Void)?)
    func setAppCommandHandler(_ handler: (@Sendable (WatchAppCommandEvent) -> Void)?)
    func sendDirectNodeSetup(setupCode: String) async throws -> WatchNotificationSendResult
    func sendNotification(
        id: String,
        params: AurotroneWatchNotifyParams,
        gatewayStableID: String?,
        chatDeliveryContext: AurotroneWatchChatDeliveryContext?) async throws -> WatchNotificationSendResult
    func sendExecApprovalPrompt(
        _ message: AurotroneWatchExecApprovalPromptMessage) async throws -> WatchNotificationSendResult
    func sendExecApprovalResolved(
        _ message: AurotroneWatchExecApprovalResolvedMessage) async throws -> WatchNotificationSendResult
    func sendExecApprovalExpired(
        _ message: AurotroneWatchExecApprovalExpiredMessage) async throws -> WatchNotificationSendResult
    func syncExecApprovalSnapshot(
        _ message: AurotroneWatchExecApprovalSnapshotMessage) async throws -> WatchNotificationSendResult
    func syncAppSnapshot(
        _ message: AurotroneWatchAppSnapshotMessage) async throws -> WatchNotificationSendResult
    func sendChatDeliveryReceipt(
        _ receipt: AurotroneWatchChatDeliveryReceipt) async throws -> WatchNotificationSendResult
}
