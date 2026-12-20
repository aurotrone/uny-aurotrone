import Foundation

/// The bundled CLI could not read the configuration before preparing client credentials.
struct InvalidStartupConfigError: LocalizedError {
    private static let marker = "Cannot prepare client credentials with invalid config at "
    private static let maximumDetailLength = 1000

    /// The configuration path followed by the problems the CLI reported.
    let detail: String

    init?(diagnostic: String) {
        guard let markerRange = diagnostic.range(of: Self.marker) else { return nil }
        let line = diagnostic[markerRange.upperBound...].prefix(while: { !$0.isNewline })
        guard !line.isEmpty else { return nil }
        self.detail = String(line.prefix(Self.maximumDetailLength))
    }

    var errorDescription: String? {
        "Aurotrone could not read the configuration at \(self.detail)\n\n" +
            "If a newer Gateway wrote this configuration, install a compatible Aurotrone app " +
            "and keep those settings. Otherwise, quit Aurotrone, run aurotrone doctor --fix " +
            "with the matching CLI, then reopen Aurotrone. " +
            "Do not delete your data or credentials."
    }
}
