import Foundation

public struct AurotroneCanvasNavigateParams: Codable, Sendable, Equatable {
    public var url: String

    public init(url: String) {
        self.url = url
    }
}

public struct AurotroneCanvasPlacement: Codable, Sendable, Equatable {
    public var x: Double?
    public var y: Double?
    public var width: Double?
    public var height: Double?
}

public struct AurotroneCanvasPresentParams: Codable, Sendable, Equatable {
    public var url: String?
    public var placement: AurotroneCanvasPlacement?

    public init(url: String? = nil, placement: AurotroneCanvasPlacement? = nil) {
        self.url = url
        self.placement = placement
    }
}
