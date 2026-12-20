import "./styles.css";
import "./styles/settings-native-controls.css";
import "./styles/checkbox.css";
import { unsupportedControlUiBrowser } from "./app/boot-capabilities.ts";
import { prepareApplicationStartup } from "./app/bootstrap-connection.ts";
import { initializeControlUiDocumentHead } from "./app/control-ui-document-head.ts";
import { startEarlyApplicationGateway } from "./app/early-gateway.ts";
import { openAuroIdDocumentConfig } from "./app/aurotrone-id-document.ts";
import { AUROTRONE_ID_CALLBACK_PATH } from "./lib/aurotrone-id/callback-contract.ts";

const aurotroneIdDocument = openAuroIdDocumentConfig();
if (
  aurotroneIdDocument &&
  window.location.pathname.replace(/\/+$/, "") ===
    `${aurotroneIdDocument.basePath.replace(/\/+$/, "")}${AUROTRONE_ID_CALLBACK_PATH}`
) {
  void import("./lib/aurotrone-id/sign-in-callback.ts").then((callback) =>
    callback.finishAurotroneIdCallback(),
  );
} else if (!unsupportedControlUiBrowser) {
  const initial = prepareApplicationStartup();
  initializeControlUiDocumentHead();
  const early = startEarlyApplicationGateway(initial);
  initial.prewarmChatSnapshot();
  void (
    early?.credentials && !early.credentials.hasWarmBoot
      ? early.transport.client.initialConnectSent
      : Promise.resolve()
  )
    .then(() => import("./main.runtime.ts"))
    .then(({ startControlUi }) => startControlUi(initial, early));
}
