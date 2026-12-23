import { createMemo, createSignal } from "solid-js";
import { CONTROL_UI_BUILD_INFO } from "../../build-info.ts";
import { SettingsPageHeader } from "../../components/solid/settings-ui.tsx";
import { SettingsWorkspace } from "../../components/solid/settings-workspace.tsx";
import { projectGateway } from "../../lib/reactive/application.ts";
import { useApplication } from "../../lib/reactive/context.ts";
import { t } from "../../lib/reactive/i18n.ts";
import { createTimeout } from "../../lib/reactive/timers.ts";
import { AboutView } from "./view.tsx";

declare module "@solidjs/web" {
  namespace JSX {
    interface IntrinsicElements {
      "aurotrone-about-page": HTMLAttributes<HTMLElement>;
    }
  }
}

const AUROD_WAVE_MS = 1400;

export function AboutPage() {
  const context = useApplication();
  const gateway = createMemo(() => projectGateway(context.gateway));
  const [auroWaving, setAuroWaving] = createSignal(false);
  const waveReset = createTimeout(() => setAuroWaving(false), AUROD_WAVE_MS);

  function pokeAuro() {
    if (auroWaving()) {
      return;
    }
    setAuroWaving(true);
    waveReset.schedule();
  }

  const gatewayBuild = createMemo(() => {
    const server = gateway().read().snapshot.hello?.server;
    return {
      version: server?.version?.trim() || null,
      commit: server?.commit ?? null,
      builtAt: server?.builtAt ?? null,
    };
  });

  return (
    <aurotrone-about-page>
      <SettingsPageHeader title={t("tabs.about")} />
      <SettingsWorkspace>
        <AboutView
          buildInfo={CONTROL_UI_BUILD_INFO}
          gateway={gatewayBuild()}
          auroWaving={auroWaving()}
          onPokeAuro={pokeAuro}
        />
      </SettingsWorkspace>
    </aurotrone-about-page>
  );
}
