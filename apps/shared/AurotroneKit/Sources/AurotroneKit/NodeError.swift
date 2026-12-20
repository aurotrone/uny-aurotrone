import Foundation

public enum AurotroneNodeErrorCode: String, Codable, Sendable {
    case notPaired = "NOT_PAIRED"
    case unauthorized = "UNAUTHORIZED"
    case backgroundUnavailable = "NODE_BACKGROUND_UNAVAILABLE"
    case invalidRequest = "INVALID_REQUEST"
    case unavailable = "UNAVAILABLE"
    case notReady = "NODE_NOT_READY"
    case systemRunDenied = "SYSTEM_RUN_DENIED"
    case permissionMissing = "PERMISSION_MISSING"
}

public enum AurotronePermissionState: String, Codable, Sendable {
    case notDetermined = "not-determined"
    case denied
    case restartRequired = "restart-required"
    case staleGrant = "stale-grant"
    case disabledInAurotrone = "disabled-in-aurotrone"
}

public struct AurotronePermissionDetails: Codable, Sendable, Equatable {
    public var capabilities: [String]
    public var state: AurotronePermissionState

    public init(capabilities: [String], state: AurotronePermissionState) {
        self.capabilities = capabilities
        self.state = state
    }
}

public struct AurotroneNodeError: Error, Codable, Sendable, Equatable {
    public var code: AurotroneNodeErrorCode
    public var message: String
    public var retryable: Bool?
    public var retryAfterMs: Int?
    public var details: AurotronePermissionDetails?

    public init(
        code: AurotroneNodeErrorCode,
        message: String,
        retryable: Bool? = nil,
        retryAfterMs: Int? = nil,
        details: AurotronePermissionDetails? = nil)
    {
        self.code = code
        self.message = message
        self.retryable = retryable
        self.retryAfterMs = retryAfterMs
        self.details = details
    }
}
