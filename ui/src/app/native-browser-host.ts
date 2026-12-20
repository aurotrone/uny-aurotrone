type NativeBrowserHostWindow = Window & {
  __AUROTRONE_NATIVE_BROWSER_CUTOUTS__?: boolean;
  webkit?: { messageHandlers?: { aurotroneBrowser?: { postMessage?: unknown } } };
};

function nativeBrowserHost(): NativeBrowserHostWindow | undefined {
  const host: NativeBrowserHostWindow | undefined =
    typeof window === "undefined" ? undefined : window;
  return typeof host?.webkit?.messageHandlers?.aurotroneBrowser?.postMessage === "function"
    ? host
    : undefined;
}

export function hasNativeBrowserBridge(): boolean {
  return nativeBrowserHost() !== undefined;
}

export function supportsNativeBrowserCutouts(): boolean {
  return nativeBrowserHost()?.["__AUROTRONE_NATIVE_BROWSER_CUTOUTS__"] === true;
}
