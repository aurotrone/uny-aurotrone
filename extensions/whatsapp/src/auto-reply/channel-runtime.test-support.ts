import type { ChannelRuntimeSurface } from "aurotrone/plugin-sdk/channel-contract";
import { buildChannelInboundEventContext } from "aurotrone/plugin-sdk/channel-inbound";
import { createPluginRuntimeMock } from "aurotrone/plugin-sdk/channel-test-helpers";

export function createWhatsAppTestChannelRuntime(): ChannelRuntimeSurface {
  return {
    runtimeContexts: createPluginRuntimeMock().channel.runtimeContexts,
    inbound: { buildContext: buildChannelInboundEventContext },
  };
}
