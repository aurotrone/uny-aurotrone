import Foundation

public enum AurotroneSystemCommand: String, Codable, Sendable {
    case run = "system.run"
    case which = "system.which"
    case notify = "system.notify"
    case execApprovalsGet = "system.execApprovals.get"
    case execApprovalsSet = "system.execApprovals.set"
}

public enum AurotroneFileSystemCommand: String, Codable, Sendable {
    case listDir = "fs.listDir"
}

public enum AurotroneNotificationPriority: String, Codable, Sendable {
    case passive
    case active
    case timeSensitive
}

public enum AurotroneNotificationDelivery: String, Codable, Sendable {
    case system
    case overlay
    case auto
}

public struct AurotroneSystemNotifyParams: Codable, Sendable, Equatable {
    public var title: String
    public var body: String
    public var sound: String?
    public var priority: AurotroneNotificationPriority?
    public var delivery: AurotroneNotificationDelivery?

    public init(
        title: String,
        body: String,
        sound: String? = nil,
        priority: AurotroneNotificationPriority? = nil,
        delivery: AurotroneNotificationDelivery? = nil)
    {
        self.title = title
        self.body = body
        self.sound = sound
        self.priority = priority
        self.delivery = delivery
    }
}
