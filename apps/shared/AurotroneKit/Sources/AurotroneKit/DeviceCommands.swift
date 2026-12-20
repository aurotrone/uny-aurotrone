import Foundation

public enum AurotroneDeviceCommand: String, Codable, Sendable {
    case status = "device.status"
    case info = "device.info"
}

public enum AurotroneBatteryState: String, Codable, Sendable {
    case unknown
    case unplugged
    case charging
    case full
}

public enum AurotroneThermalState: String, Codable, Sendable {
    case nominal
    case fair
    case serious
    case critical
}

public enum AurotroneNetworkPathStatus: String, Codable, Sendable {
    case satisfied
    case unsatisfied
    case requiresConnection
}

public enum AurotroneNetworkInterfaceType: String, Codable, Sendable {
    case wifi
    case cellular
    case wired
    case other
}

public struct AurotroneBatteryStatusPayload: Codable, Sendable, Equatable {
    public var level: Double?
    public var levelPercent: Int?
    public var state: AurotroneBatteryState
    public var lowPowerModeEnabled: Bool

    public init(
        level: Double?,
        state: AurotroneBatteryState,
        lowPowerModeEnabled: Bool,
        levelPercent: Int? = nil)
    {
        self.level = level
        self.levelPercent = levelPercent
        self.state = state
        self.lowPowerModeEnabled = lowPowerModeEnabled
    }
}

public struct AurotroneThermalStatusPayload: Codable, Sendable, Equatable {
    public var state: AurotroneThermalState

    public init(state: AurotroneThermalState) {
        self.state = state
    }
}

public struct AurotroneStorageStatusPayload: Codable, Sendable, Equatable {
    public var totalBytes: Int64
    public var freeBytes: Int64
    public var usedBytes: Int64

    public init(totalBytes: Int64, freeBytes: Int64, usedBytes: Int64) {
        self.totalBytes = totalBytes
        self.freeBytes = freeBytes
        self.usedBytes = usedBytes
    }
}

public struct AurotroneNetworkStatusPayload: Codable, Sendable, Equatable {
    public var status: AurotroneNetworkPathStatus
    public var isExpensive: Bool
    public var isConstrained: Bool
    public var interfaces: [AurotroneNetworkInterfaceType]

    public init(
        status: AurotroneNetworkPathStatus,
        isExpensive: Bool,
        isConstrained: Bool,
        interfaces: [AurotroneNetworkInterfaceType])
    {
        self.status = status
        self.isExpensive = isExpensive
        self.isConstrained = isConstrained
        self.interfaces = interfaces
    }
}

public struct AurotroneDeviceStatusPayload: Codable, Sendable, Equatable {
    public var battery: AurotroneBatteryStatusPayload
    public var thermal: AurotroneThermalStatusPayload
    public var storage: AurotroneStorageStatusPayload
    public var network: AurotroneNetworkStatusPayload
    public var uptimeSeconds: Double

    public init(
        battery: AurotroneBatteryStatusPayload,
        thermal: AurotroneThermalStatusPayload,
        storage: AurotroneStorageStatusPayload,
        network: AurotroneNetworkStatusPayload,
        uptimeSeconds: Double)
    {
        self.battery = battery
        self.thermal = thermal
        self.storage = storage
        self.network = network
        self.uptimeSeconds = uptimeSeconds
    }
}

public struct AurotroneDeviceInfoPayload: Codable, Sendable, Equatable {
    public var deviceName: String
    public var modelIdentifier: String
    public var systemName: String
    public var systemVersion: String
    public var appVersion: String
    public var appBuild: String
    public var locale: String

    public init(
        deviceName: String,
        modelIdentifier: String,
        systemName: String,
        systemVersion: String,
        appVersion: String,
        appBuild: String,
        locale: String)
    {
        self.deviceName = deviceName
        self.modelIdentifier = modelIdentifier
        self.systemName = systemName
        self.systemVersion = systemVersion
        self.appVersion = appVersion
        self.appBuild = appBuild
        self.locale = locale
    }
}
