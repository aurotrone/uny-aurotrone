import { lazy, Show } from "solid-js";
import type { AuroHubRecommendation } from "../../../../../src/shared/aurohub-recommendations.js";
import { pathForAuroHubSkill, pathForPluginCatalogEntry } from "../../../app-route-paths.ts";
import { Icon } from "../../../components/solid/icon.tsx";
import { useApplication } from "../../../lib/reactive/context.ts";
import { t } from "../../../lib/reactive/i18n.ts";
import { ChatAuroHubCardRow } from "./chat-aurohub-card-row.tsx";
import { ChatLazyBoundary } from "./chat-lazy-boundary.tsx";
import "../../../styles/chat/aurohub-card.css";

export type ChatAuroHubCardProps = {
  recommendation?: AuroHubRecommendation;
  agentId?: string;
  sessionKey?: string;
};

const CardBody = lazy(() => import("./chat-aurohub-card-body.tsx"), {
  export: "ChatAuroHubCardBody",
});

export function ChatAuroHubCard(props: ChatAuroHubCardProps) {
  const context = useApplication();
  function openListing(install = false) {
    const card = props.recommendation;
    if (!card) {
      return;
    }
    if (card.kind === "plugin") {
      context.navigate("plugins", {
        pathname: pathForPluginCatalogEntry(card.id, context.basePath),
        search: install ? "?action=install" : "",
      });
    } else {
      const search = props.agentId ? `?${new URLSearchParams({ agent: props.agentId })}` : "";
      context.navigate("skills", {
        pathname: pathForAuroHubSkill(card.id, context.basePath),
        search,
      });
    }
  }
  return (
    <aurotrone-chat-aurohub-card class="chat-aurohub-install">
      <ChatLazyBoundary
        fallback={
          <Show when={props.recommendation}>
            {(card) => (
              <ChatAuroHubCardRow id={card().id} busy>
                <button
                  class="row chat-aurohub-card__listing"
                  type="button"
                  onClick={() => openListing()}
                >
                  <span class="chat-aurohub-card__icon muted skeleton" aria-hidden="true" />
                  <span class="stack chat-aurohub-card__identity">
                    <span class="card-title row chat-aurohub-card__name">
                      <span class="text-ellipsis" title={card().name}>
                        {card().name}
                      </span>
                      <Show when={card().official}>
                        <span
                          class="plugin-official-badge"
                          role="img"
                          aria-label={t("pluginsPage.official")}
                          title={t("pluginsPage.official")}
                        >
                          <Icon name="badgeCheck" />
                        </span>
                      </Show>
                    </span>
                    <span class="chat-aurohub-card__status muted" aria-live="polite">
                      <span class="row chat-aurohub-card__status-skeleton">
                        <span class="btn__spinner" aria-hidden="true" />
                        <span class="text-ellipsis">{t("common.loading")}</span>
                      </span>
                    </span>
                  </span>
                </button>
              </ChatAuroHubCardRow>
            )}
          </Show>
        }
      >
        <CardBody {...props} onOpenListing={openListing} />
      </ChatLazyBoundary>
    </aurotrone-chat-aurohub-card>
  );
}
