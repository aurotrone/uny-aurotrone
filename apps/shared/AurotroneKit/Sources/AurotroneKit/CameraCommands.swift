import Foundation

public enum AurotroneCameraCommand: String, Codable, Sendable {
    case list = "camera.list"
    case snap = "camera.snap"
    case clip = "camera.clip"
    case ptzStatus = "camera.ptz.status"
    case ptzControl = "camera.ptz.control"
}

public enum AurotroneCameraPTZOperation: String, Codable, Sendable {
    case set
    case move
    case home
}

public struct AurotroneCameraPTZAxisValues: Codable, Sendable, Equatable {
    public var panDegrees: Double?
    public var tiltDegrees: Double?
    public var zoomPercent: Double?

    public init(
        panDegrees: Double? = nil,
        tiltDegrees: Double? = nil,
        zoomPercent: Double? = nil)
    {
        self.panDegrees = panDegrees
        self.tiltDegrees = tiltDegrees
        self.zoomPercent = zoomPercent
    }
}

public struct AurotroneCameraPTZStatusParams: Codable, Sendable, Equatable {
    public var deviceId: String

    public init(deviceId: String) {
        self.deviceId = deviceId
    }
}

public struct AurotroneCameraPTZControlParams: Codable, Sendable, Equatable {
    public var deviceId: String
    public var operation: AurotroneCameraPTZOperation
    public var target: AurotroneCameraPTZAxisValues?
    public var delta: AurotroneCameraPTZAxisValues?

    public init(
        deviceId: String,
        operation: AurotroneCameraPTZOperation,
        target: AurotroneCameraPTZAxisValues? = nil,
        delta: AurotroneCameraPTZAxisValues? = nil)
    {
        self.deviceId = deviceId
        self.operation = operation
        self.target = target
        self.delta = delta
    }
}

public enum AurotroneCameraFacing: String, Codable, Sendable {
    case back
    case front
}

public enum AurotroneCameraImageFormat: String, Codable, Sendable {
    case jpg
    case jpeg
}

public enum AurotroneCameraVideoFormat: String, Codable, Sendable {
    case mp4
}

public struct AurotroneCameraSnapParams: Codable, Sendable, Equatable {
    public var facing: AurotroneCameraFacing?
    public var maxWidth: Int?
    public var quality: Double?
    public var format: AurotroneCameraImageFormat?
    public var deviceId: String?
    public var delayMs: Int?

    public init(
        facing: AurotroneCameraFacing? = nil,
        maxWidth: Int? = nil,
        quality: Double? = nil,
        format: AurotroneCameraImageFormat? = nil,
        deviceId: String? = nil,
        delayMs: Int? = nil)
    {
        self.facing = facing
        self.maxWidth = maxWidth
        self.quality = quality
        self.format = format
        self.deviceId = deviceId
        self.delayMs = delayMs
    }
}

public struct AurotroneCameraClipParams: Codable, Sendable, Equatable {
    public var facing: AurotroneCameraFacing?
    public var durationMs: Int?
    public var includeAudio: Bool?
    public var format: AurotroneCameraVideoFormat?
    public var deviceId: String?

    public init(
        facing: AurotroneCameraFacing? = nil,
        durationMs: Int? = nil,
        includeAudio: Bool? = nil,
        format: AurotroneCameraVideoFormat? = nil,
        deviceId: String? = nil)
    {
        self.facing = facing
        self.durationMs = durationMs
        self.includeAudio = includeAudio
        self.format = format
        self.deviceId = deviceId
    }
}
