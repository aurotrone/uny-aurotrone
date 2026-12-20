import Foundation

public enum AurotroneComputerCommand: String, Codable, Sendable {
    case act = "computer.act"
}

public enum AurotroneComputerAction: String, Codable, CaseIterable, Sendable {
    case screenshot
    case leftClick = "left_click"
    case rightClick = "right_click"
    case middleClick = "middle_click"
    case doubleClick = "double_click"
    case tripleClick = "triple_click"
    case mouseMove = "mouse_move"
    case leftClickDrag = "left_click_drag"
    case leftMouseDown = "left_mouse_down"
    case leftMouseUp = "left_mouse_up"
    case scroll
    case type
    case key
    case holdKey = "hold_key"
    case wait
    case listApps = "list_apps"
    case listWindows = "list_windows"
    case getAccessibilityTree = "get_accessibility_tree"
    case getCursorPosition = "get_cursor_position"
    case getWindowState = "get_window_state"
    case launchApp = "launch_app"
    case killApp = "kill_app"
    case bringToFront = "bring_to_front"
    case setValue = "set_value"
    case zoom
    case getBrowserState = "get_browser_state"
    case browserPrepare = "browser_prepare"
    case browserNavigate = "browser_navigate"
    case browserClick = "browser_click"
    case browserType = "browser_type"
    case browserDialog = "browser_dialog"
    case browserSetInputFiles = "browser_set_input_files"
    case browserDownload = "browser_download"
    case browserPointer = "browser_pointer"
    case escalateScope = "escalate_scope"
    case getRecordingState = "get_recording_state"
    case startRecording = "start_recording"
    case stopRecording = "stop_recording"
    case replayTrajectory = "replay_trajectory"
    case invokeMenu = "invoke_menu"

    private var isNativeWireAction: Bool {
        switch self {
        case .wait, .zoom, .getBrowserState, .browserPrepare, .browserNavigate,
             .browserClick, .browserType, .browserDialog, .browserSetInputFiles,
             .browserDownload, .browserPointer, .escalateScope, .getRecordingState,
             .startRecording, .stopRecording, .replayTrajectory:
            false
        default:
            true
        }
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let rawValue = try container.decode(String.self)
        guard let action = Self(rawValue: rawValue), action.isNativeWireAction else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "Unsupported native computer action: \(rawValue)")
        }
        self = action
    }
}

public enum AurotroneComputerScrollDirection: String, Codable, Sendable {
    case up
    case down
    case left
    case right
}

public enum AurotroneComputerDeliveryMode: String, Codable, Sendable {
    case background
    case foreground
}

public enum AurotroneComputerEscalationReason: String, Codable, Sendable {
    case axTreePixelMismatch = "ax_tree_pixel_mismatch"
    case backgroundDeliveryFailed = "background_delivery_failed"
    case foregroundIneffective = "foreground_ineffective"
    case noWindowTarget = "no_window_target"
    case other
}

public struct AurotroneComputerActParams: Codable, Sendable, Equatable {
    public var action: AurotroneComputerAction
    public var displayFrameId: String?
    public var x: Double?
    public var y: Double?
    public var fromX: Double?
    public var fromY: Double?
    public var text: String?
    public var keys: String?
    public var modifiers: String?
    public var scrollDirection: AurotroneComputerScrollDirection?
    public var scrollAmount: Int?
    public var durationMs: Int?
    public var screenIndex: Int?
    public var refWidth: Int?
    public var windowRef: String?
    public var elementRef: String?
    public var observationId: String?
    public var deliveryMode: AurotroneComputerDeliveryMode?
    public var query: String?
    public var depth: Int?
    public var maxElements: Int?
    public var includeScreenshot: Bool?
    public var app: String?
    public var value: String?
    public var path: [String]?
    public var x1: Double?
    public var y1: Double?
    public var x2: Double?
    public var y2: Double?
    public var reason: AurotroneComputerEscalationReason?

    public init(
        action: AurotroneComputerAction,
        displayFrameId: String? = nil,
        x: Double? = nil,
        y: Double? = nil,
        fromX: Double? = nil,
        fromY: Double? = nil,
        text: String? = nil,
        keys: String? = nil,
        modifiers: String? = nil,
        scrollDirection: AurotroneComputerScrollDirection? = nil,
        scrollAmount: Int? = nil,
        durationMs: Int? = nil,
        screenIndex: Int? = nil,
        refWidth: Int? = nil,
        windowRef: String? = nil,
        elementRef: String? = nil,
        observationId: String? = nil,
        deliveryMode: AurotroneComputerDeliveryMode? = nil,
        query: String? = nil,
        depth: Int? = nil,
        maxElements: Int? = nil,
        includeScreenshot: Bool? = nil,
        app: String? = nil,
        value: String? = nil,
        path: [String]? = nil,
        x1: Double? = nil,
        y1: Double? = nil,
        x2: Double? = nil,
        y2: Double? = nil,
        reason: AurotroneComputerEscalationReason? = nil)
    {
        self.action = action
        self.displayFrameId = displayFrameId
        self.x = x
        self.y = y
        self.fromX = fromX
        self.fromY = fromY
        self.text = text
        self.keys = keys
        self.modifiers = modifiers
        self.scrollDirection = scrollDirection
        self.scrollAmount = scrollAmount
        self.durationMs = durationMs
        self.screenIndex = screenIndex
        self.refWidth = refWidth
        self.windowRef = windowRef
        self.elementRef = elementRef
        self.observationId = observationId
        self.deliveryMode = deliveryMode
        self.query = query
        self.depth = depth
        self.maxElements = maxElements
        self.includeScreenshot = includeScreenshot
        self.app = app
        self.value = value
        self.path = path
        self.x1 = x1
        self.y1 = y1
        self.x2 = x2
        self.y2 = y2
        self.reason = reason
    }
}

public enum AurotroneComputerActionEffect: String, Codable, Sendable {
    case confirmed
    case unverifiable
    case suspectedNoop = "suspected_noop"
}

public struct AurotroneComputerBounds: Codable, Sendable, Equatable {
    public var x: Double
    public var y: Double
    public var width: Double
    public var height: Double

    public init(x: Double, y: Double, width: Double, height: Double) {
        self.x = x
        self.y = y
        self.width = width
        self.height = height
    }
}

public struct AurotroneComputerObservationElement: Codable, Sendable, Equatable {
    public var elementRef: String
    public var role: String
    public var label: String?
    public var value: String?
    public var bounds: AurotroneComputerBounds

    public init(
        elementRef: String,
        role: String,
        label: String? = nil,
        value: String? = nil,
        bounds: AurotroneComputerBounds)
    {
        self.elementRef = elementRef
        self.role = role
        self.label = label
        self.value = value
        self.bounds = bounds
    }
}

public struct AurotroneComputerObservation: Codable, Sendable, Equatable {
    public var kind: String
    public var base64: String?
    public var format: String?
    public var width: Int?
    public var height: Int?
    public var observationId: String?
    public var elements: [AurotroneComputerObservationElement]?

    public init(
        kind: String,
        base64: String? = nil,
        format: String? = nil,
        width: Int? = nil,
        height: Int? = nil,
        observationId: String? = nil,
        elements: [AurotroneComputerObservationElement]? = nil)
    {
        self.kind = kind
        self.base64 = base64
        self.format = format
        self.width = width
        self.height = height
        self.observationId = observationId
        self.elements = elements
    }
}

public struct AurotroneComputerEscalation: Codable, Sendable, Equatable {
    public var recommended: String
    public var reasonCode: String

    public init(recommended: String, reasonCode: String) {
        self.recommended = recommended
        self.reasonCode = reasonCode
    }
}

public struct AurotroneComputerActResult: Codable, Sendable, Equatable {
    public var ok: Bool
    public var effect: AurotroneComputerActionEffect?
    public var observation: AurotroneComputerObservation?
    public var escalation: AurotroneComputerEscalation?
    public var details: [String: AnyCodable]?

    public init(
        ok: Bool,
        effect: AurotroneComputerActionEffect? = nil,
        observation: AurotroneComputerObservation? = nil,
        escalation: AurotroneComputerEscalation? = nil,
        details: [String: AnyCodable]? = nil)
    {
        self.ok = ok
        self.effect = effect
        self.observation = observation
        self.escalation = escalation
        self.details = details
    }
}
