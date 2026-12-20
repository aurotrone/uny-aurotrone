import Foundation
import AurotroneKit

/// Profile preferences select an enrollment; the native trust store and Keychain retain authority and W.
@MainActor
final class MacNodeAurotroneIDSelectionStore {
    static let shared = MacNodeAurotroneIDSelectionStore(
        defaults: AppDefaults.standard,
        databaseURL: AppProfile.current.stateDirectoryURL().appendingPathComponent("node-enrollment.sqlite"))

    enum LoadError: Error { case invalidSelection }

    private let defaults: UserDefaults
    private let key = "aurotrone.mac.node.openAuroID.target"
    let databaseURL: URL

    init(defaults: UserDefaults, databaseURL: URL) {
        self.defaults = defaults
        self.databaseURL = databaseURL
    }

    func load() throws -> MacNodeAurotroneIDTarget? {
        guard let stored = self.defaults.object(forKey: self.key) else { return nil }
        guard let fields = stored as? [String: String],
              let hostname = fields["hostname"], !hostname.isEmpty,
              let rawID = fields["enrollmentID"], let enrollmentID = UUID(uuidString: rawID)
        else { throw LoadError.invalidSelection }
        let auroID = fields["auroID"]
        let origin = fields["discoveryOrigin"]
        let discoveryOrigin: URL?
        if auroID != nil || origin != nil {
            guard let auroID, !auroID.isEmpty, let origin,
                  let validated = try? AurotroneIDNodeEnrollmentLink.discoveryOrigin(origin)
            else { throw LoadError.invalidSelection }
            discoveryOrigin = validated
        } else {
            discoveryOrigin = nil
        }
        return MacNodeAurotroneIDTarget(
            hostname: hostname,
            enrollmentID: enrollmentID,
            databaseURL: self.databaseURL,
            identityStore: AurotroneIDNodeIdentityKeychainStore(enrollmentID: enrollmentID),
            auroID: auroID,
            discoveryOrigin: discoveryOrigin)
    }

    func save(_ target: MacNodeAurotroneIDTarget?) {
        guard let target else {
            self.defaults.removeObject(forKey: self.key)
            return
        }
        var fields = ["hostname": target.hostname, "enrollmentID": target.enrollmentID.uuidString]
        fields["auroID"] = target.auroID
        fields["discoveryOrigin"] = target.discoveryOrigin?.absoluteString
        self.defaults.set(fields, forKey: self.key)
    }
}
