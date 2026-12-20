import { Show } from "solid-js";
import type { AurotroneIdUiError } from "../../lib/aurotrone-id/ui-error.ts";
import { t } from "../../lib/reactive/i18n.ts";

export function AurotroneIdErrorMessage(props: { error: AurotroneIdUiError }) {
  return (
    <>
      <div>{props.error.message}</div>
      <Show when={props.error.detail}>
        <details>
          <summary>{t("aurotroneId.technicalDetails")}</summary>
          <div style={{ "overflow-wrap": "anywhere" }}>{props.error.detail}</div>
        </details>
      </Show>
    </>
  );
}
