import type { TelegramNetworkConfig } from "aurotrone/plugin-sdk/config-contracts";
import {
  captureHttpExchangeAsync,
  resolveEffectiveDebugProxyUrl,
} from "aurotrone/plugin-sdk/proxy-capture";
import { createTelegramTransport, type TelegramTransport } from "./fetch-transport.js";

export {
  isTelegramDownloadConnectionReset,
  resolveTelegramApiBase,
  shouldRetryTelegramTransportFallback,
} from "./fetch-transport.js";
export type { TelegramTransport } from "./fetch-transport.js";

export function resolveTelegramTransport(
  proxyFetch?: typeof fetch,
  options?: { network?: TelegramNetworkConfig },
): TelegramTransport {
  return createTelegramTransport(proxyFetch, {
    ...options,
    debugProxyCapture: { captureHttpExchangeAsync, resolveEffectiveDebugProxyUrl },
  });
}

export function resolveTelegramFetch(
  proxyFetch?: typeof fetch,
  options?: { network?: TelegramNetworkConfig },
): typeof fetch {
  return resolveTelegramTransport(proxyFetch, options).fetch;
}
