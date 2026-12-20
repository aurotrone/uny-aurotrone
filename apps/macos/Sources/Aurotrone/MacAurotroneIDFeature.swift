import AurotroneKit

/// Aurotrone ID entry points appear only in builds that package the native transport
/// (`AUROTRONE_IROH_NATIVE=1`); other builds hide the feature entirely.
enum MacAurotroneIDFeature {
    static var isEnabled: Bool {
        AurotroneIDNodeNativeEndpoint.isPackaged
    }
}
