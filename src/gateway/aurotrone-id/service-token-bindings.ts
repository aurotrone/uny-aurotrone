import type { AurotroneIdAuthority } from "./authority.js";
import {
  setDeviceTokenBindingOwner,
  setDeviceTokenBindingsLoading,
} from "./device-token-binding.js";

export function createTokenBindingPublisher(params: {
  authority: () => Promise<AurotroneIdAuthority>;
  log: { warn: (message: string) => void };
  closed: () => boolean;
}) {
  const publish = (owner: AurotroneIdAuthority) => {
    if (params.closed()) {
      return;
    }
    setDeviceTokenBindingOwner({
      lookup: (deviceId, role) => owner.tokenBinding(deviceId, role),
      record: (deviceId, role, peerKey) => owner.bindToken(deviceId, role, peerKey),
      forget: (tokens) => owner.unbindTokens(tokens),
      reportMismatch: (event) =>
        params.log.warn(
          `aurotrone-id: security: refused device token for ${event.deviceId} (${event.role}) presented from ${event.presentedFrom ?? "a non-tunnel connection"}; bound to ${event.boundTo ?? "no tunnel key"}`,
        ),
    });
  };

  const load = async () => {
    try {
      const owner = await params.authority();
      if ((await owner.load())?.token_bindings?.length) {
        publish(owner);
      }
    } catch (error) {
      if (params.closed()) {
        return;
      }
      setDeviceTokenBindingOwner("unreadable");
      params.log.warn(
        `aurotrone-id: security: could not read device-token bindings; refusing device tokens until the Gateway restarts or Aurotrone ID turns on: ${String(error)}`,
      );
    }
  };

  return {
    publish,
    loadAtStart(): Promise<void> {
      const loaded = load();
      setDeviceTokenBindingsLoading(loaded);
      return loaded;
    },
  };
}
