import Foundation

public enum AurotroneAppGroup {
    public static let canonicalIdentifier = "group.ai.aurotronefoundation.app.shared"

    public static var identifier: String {
        let raw = Bundle.main.object(forInfoDictionaryKey: "AurotroneAppGroupIdentifier") as? String
        return raw?.trimmedNonEmpty ?? self.canonicalIdentifier
    }
}
