import { webKitHostWindow, type WebKitHostMessages } from "./native-webkit-bridge.ts";

export type NativeNavState = Omit<WebKitHostMessages["aurotroneNav"], "type">;

export function postNativeNavState(state: NativeNavState): void {
  webKitHostWindow()?.webkit?.messageHandlers?.aurotroneNav?.postMessage({
    type: "nav-state",
    ...state,
  });
}
