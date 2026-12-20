import CoreLocation
import Foundation
import AurotroneIPC
import AurotroneKit

@MainActor
protocol MacNodeRuntimeMainActorServices: Sendable {
    func missingPermissions(_ capabilities: [Capability], disabled: [Capability]) async -> AurotroneNodeError?

    func snapshotScreen(
        screenIndex: Int?,
        maxWidth: Int?,
        quality: Double?,
        format: AurotroneScreenSnapshotFormat?,
        desktopPermit: MacDesktopAvailabilityCoordinator.Permit) async throws
        -> ScreenSnapshotResult

    func recordScreen(
        screenIndex: Int?,
        durationMs: Int?,
        fps: Double?,
        includeAudio: Bool?) async throws -> (path: String, durationMs: Int, fps: Double, hasAudio: Bool)

    func locationAuthorizationStatus() -> CLAuthorizationStatus
    func locationAccuracyAuthorization() -> CLAccuracyAuthorization
    func currentLocation(
        desiredAccuracy: AurotroneLocationAccuracy,
        maxAgeMs: Int?,
        timeoutMs: Int?) async throws -> CLLocation

    func performComputerAct(
        _ params: AurotroneComputerActParams,
        lifecycleGeneration: UInt64,
        desktopPermit: MacDesktopAvailabilityCoordinator.Permit) async throws -> AurotroneComputerActResult
    func releaseExecutionInput(_ permit: MacDesktopAvailabilityCoordinator.Permit) async
    func releaseHeldInput(lifecycleGeneration: UInt64) async
}

@MainActor
final class LiveMacNodeRuntimeMainActorServices: MacNodeRuntimeMainActorServices, @unchecked Sendable {
    let desktopAvailability = MacDesktopAvailabilityCoordinator.shared
    private let screenSnapshotter = ScreenSnapshotService()
    private let screenRecorder = ScreenRecordService()
    private let locationService = MacNodeLocationService()
    private let computerAction = ComputerActionService()

    func missingPermissions(_ capabilities: [Capability], disabled: [Capability]) async -> AurotroneNodeError? {
        await PermissionManager.missingPermissions(capabilities, disabled: disabled)
    }

    func snapshotScreen(
        screenIndex: Int?,
        maxWidth: Int?,
        quality: Double?,
        format: AurotroneScreenSnapshotFormat?,
        desktopPermit: MacDesktopAvailabilityCoordinator.Permit) async throws
        -> ScreenSnapshotResult
    {
        try self.desktopAvailability.validate(desktopPermit)
        let result = try await self.screenSnapshotter.snapshot(
            screenIndex: screenIndex,
            maxWidth: maxWidth,
            quality: quality,
            format: format)
        try self.desktopAvailability.validate(desktopPermit)
        return result
    }

    func recordScreen(
        screenIndex: Int?,
        durationMs: Int?,
        fps: Double?,
        includeAudio: Bool?) async throws -> (path: String, durationMs: Int, fps: Double, hasAudio: Bool)
    {
        try await self.screenRecorder.record(
            screenIndex: screenIndex,
            durationMs: durationMs,
            fps: fps,
            includeAudio: includeAudio)
    }

    func locationAuthorizationStatus() -> CLAuthorizationStatus {
        self.locationService.authorizationStatus()
    }

    func locationAccuracyAuthorization() -> CLAccuracyAuthorization {
        self.locationService.accuracyAuthorization()
    }

    func currentLocation(
        desiredAccuracy: AurotroneLocationAccuracy,
        maxAgeMs: Int?,
        timeoutMs: Int?) async throws -> CLLocation
    {
        try await self.locationService.currentLocation(
            desiredAccuracy: desiredAccuracy,
            maxAgeMs: maxAgeMs,
            timeoutMs: timeoutMs)
    }

    func performComputerAct(
        _ params: AurotroneComputerActParams,
        lifecycleGeneration: UInt64,
        desktopPermit: MacDesktopAvailabilityCoordinator.Permit) async throws -> AurotroneComputerActResult
    {
        try self.desktopAvailability.validate(desktopPermit)
        return try await self.computerAction.perform(
            params,
            lifecycleGeneration: lifecycleGeneration,
            inputScopeId: desktopPermit.inputScopeId,
            checkScopeAllowed: { try self.desktopAvailability.validate(desktopPermit) })
    }

    func releaseExecutionInput(_ permit: MacDesktopAvailabilityCoordinator.Permit) async {
        await self.computerAction.releaseHeldInput(inputScopeId: permit.inputScopeId)
    }

    func releaseHeldInput(lifecycleGeneration: UInt64) async {
        await self.computerAction.releaseHeldInput(lifecycleGeneration: lifecycleGeneration)
    }
}
