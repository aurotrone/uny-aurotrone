import Foundation
import AurotroneProtocol

enum GatewayConnectPayload {
    static func makeClient(
        options: GatewayConnectOptions,
        displayName: String,
        platform: String) -> [String: AurotroneProtocol.AnyCodable]
    {
        var client: [String: AurotroneProtocol.AnyCodable] = [
            "id": AurotroneProtocol.AnyCodable(options.clientId),
            "displayName": AurotroneProtocol.AnyCodable(displayName),
            "version": AurotroneProtocol.AnyCodable(
                Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "dev"),
            "platform": AurotroneProtocol.AnyCodable(platform),
            "mode": AurotroneProtocol.AnyCodable(options.clientMode),
            "instanceId": AurotroneProtocol.AnyCodable(InstanceIdentity.instanceId),
            "deviceFamily": AurotroneProtocol.AnyCodable(InstanceIdentity.deviceFamily),
        ]
        if let model = InstanceIdentity.modelIdentifier {
            client["modelIdentifier"] = AurotroneProtocol.AnyCodable(model)
        }
        return client
    }
}
