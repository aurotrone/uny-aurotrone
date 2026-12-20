import type { JSX } from "@solidjs/web";
import type { ControlUiSessionPullRequest } from "../../../src/gateway/control-ui-contract.js";
import type { ControlUiSurfaceProps } from "../../../src/plugin-sdk/control-ui.js";
import type { AuroHubRecommendation } from "../../../src/shared/aurohub-recommendations.js";
import type { ApplicationGateway } from "../app/gateway.ts";
import type { LobsterPetProps } from "../components/lobster-pet-contract.ts";
import type { MascotMood } from "../components/mascot-pose.ts";
import type { MessageActionDetails } from "../pages/chat/components/chat-message-markdown.types.ts";
export type { JSX } from "@solidjs/web";

type LegacyAttributes<T extends HTMLElement> = JSX.HTMLAttributes<T> & JSX.Properties<T>;
type DockElementAttributes = JSX.HTMLAttributes<HTMLElement> & {
  [key: `prop:${string}`]: unknown;
};
type Tooltip = HTMLElementTagNameMap["aurotrone-tooltip"];

export type ElementProperties<T> = { [Key in keyof T as `prop:${string & Key}`]?: T[Key] };
type ChatCiProperties = {
  gateway?: ApplicationGateway;
  pullRequest?: ControlUiSessionPullRequest;
  sessionKey: string;
  presented: boolean;
  inline?: boolean;
  controls?: {
    readonly elements: ReadonlySet<HTMLElement>;
    ref(this: void): (element: HTMLElement) => void;
  };
};
type PluginViewProperties = {
  [Surface in keyof ControlUiSurfaceProps]: {
    "prop:surface": Surface;
    "prop:props": ControlUiSurfaceProps[Surface];
  };
}[keyof ControlUiSurfaceProps];

declare module "@solidjs/web" {
  namespace JSX {
    interface EventHandlersElement<T> {
      "onOpenauro-composer-dismiss-invocations"?: EventHandlerUnion<T, CustomEvent>;
    }
    interface ExplicitProperties {
      messageActions: MessageActionDetails | null | undefined;
    }
    interface IntrinsicElements {
      "aurotrone-activity-page": HTMLAttributes<HTMLElement>;
      "aurotrone-cron-scratch-editor": HTMLAttributes<HTMLElement>;
      "aurotrone-ip-location": HTMLAttributes<HTMLElement>;
      "aurotrone-home-session": HTMLAttributes<HTMLElement>;
      "aurotrone-session-owner-chip": HTMLAttributes<HTMLElement> & {
        size?: "row" | "header";
        attribution?: "created" | "owned" | "archived";
      };
      "aurotrone-elapsed-time": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-tool-output": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-sent-comments": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-sources": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-summary-automations": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-details-progress": HTMLAttributes<HTMLElement>;
      "aurotrone-microphone-activity": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-tool-content": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-tool-raw": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-tool-outcome": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-tool-card": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-tool-icon": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-tool-reviews": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-tool-review-outcome": HTMLAttributes<HTMLElement>;
      "aurotrone-custodian-setup-card": HTMLAttributes<HTMLElement>;
      "aurotrone-agent-memory-panel": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-ci-details": HTMLAttributes<HTMLElement> &
        ElementProperties<ChatCiProperties & { menuControls?: boolean }>;
      "aurotrone-chat-ci-automation": HTMLAttributes<HTMLElement> &
        ElementProperties<ChatCiProperties & { sessionId: string; menuPresentation?: boolean }>;
      "aurotrone-panel-empty-state": HTMLAttributes<HTMLElement>;
      "aurotrone-panel-loading-skeleton": HTMLAttributes<HTMLElement> & {
        compact?: string;
        overlay?: string;
      };
      "aurotrone-terminal-panel": DockElementAttributes & { fullscreen?: boolean };
      "aurotrone-browser-panel": DockElementAttributes;
      "aurotrone-link-reader-panel": DockElementAttributes;
      "aurotrone-appearance-background": HTMLAttributes<HTMLElement>;
      "aurotrone-config-page": HTMLAttributes<HTMLElement>;
      "aurotrone-sidebar-update-card": HTMLAttributes<HTMLElement>;
      "aurotrone-native-chrome-setup": HTMLAttributes<HTMLElement>;
      "aurotrone-theme-brand-icon": HTMLAttributes<HTMLElement>;
      "aurotrone-mcp-app-context-strip": HTMLAttributes<HTMLElement>;
      "aurotrone-mcp-app-panel": HTMLAttributes<HTMLElement>;
      "aurotrone-meeting-capture-settings": HTMLAttributes<HTMLElement>;
      "aurotrone-session-storage-settings": HTMLAttributes<HTMLElement>;
      "aurotrone-talk-settings": HTMLAttributes<HTMLElement>;
      "aurotrone-memory-settings": HTMLAttributes<HTMLElement>;
      "aurotrone-memory-memories": HTMLAttributes<HTMLElement>;
      "aurotrone-modal-actions": HTMLAttributes<HTMLElement>;
      "aurotrone-templates-explore": HTMLAttributes<HTMLElement> & {
        "prop:onSelect"?: (
          entry: import("../pages/agents-home/templates-catalog-client.ts").TemplateCatalogEntry,
        ) => void;
      };
      "aurotrone-templates-catalog-dialog": HTMLAttributes<HTMLElement>;
      "aurotrone-github-identity": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-permission-card": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-run-failure-notice": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-retry-status": HTMLAttributes<HTMLElement>;
      "aurotrone-session-diff-menu": HTMLAttributes<HTMLElement>;
      "aurotrone-mcp-servers-card": HTMLAttributes<HTMLElement>;
      "aurotrone-mcp-app-catalog": HTMLAttributes<HTMLElement> & { surface?: string };
      "aurotrone-update-run-view": HTMLAttributes<HTMLElement>;
      "aurotrone-plugins-page": HTMLAttributes<HTMLElement>;
      "aurotrone-dashboards-page": HTMLAttributes<HTMLElement>;
      "aurotrone-lobster-pet": HTMLAttributes<HTMLElement> & ElementProperties<LobsterPetProps>;
      "aurotrone-select-picker": HTMLAttributes<HTMLElementTagNameMap["aurotrone-select-picker"]> & {
        "prop:params": unknown;
      };
      "aurotrone-plugin-view": HTMLAttributes<HTMLElement> &
        PluginViewProperties & {
          "prop:defaultView": unknown;
          "prop:replacementCompanion"?: unknown;
          "prop:presented": boolean;
        };
      "aurotrone-message-reaction-picker": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-aurohub-card": HTMLAttributes<HTMLElement> & {
        "prop:recommendation"?: AuroHubRecommendation;
        "prop:agentId"?: string;
      };
      "resizable-divider": Omit<HTMLAttributes<HTMLElement>, "onResize"> & {
        "prop:orientation"?: "horizontal" | "vertical";
        "prop:label": string;
        "prop:splitRatio": number;
        "prop:minRatio": number;
        "prop:maxRatio": number;
        "prop:measureRatio"?: () => number;
        "prop:measureSize"?: () => number;
        onResize: (event: CustomEvent<{ splitRatio: number }>) => void;
        "onResize-end"?: () => void;
      };
      "aurotrone-tooltip": HTMLAttributes<Tooltip> & {
        "prop:content"?: Tooltip["content"];
        "prop:describe"?: Tooltip["describe"];
        "prop:descriptionTarget"?: Tooltip["descriptionTarget"];
        "prop:pointerThrough"?: Tooltip["pointerThrough"];
        "prop:openOnClick"?: Tooltip["openOnClick"];
        "prop:disabled"?: Tooltip["disabled"];
        "prop:anchor"?: Tooltip["anchor"];
        "prop:placement"?: Tooltip["placement"];
        "prop:closeDelay"?: Tooltip["closeDelay"];
        "prop:hoverDismissDelay"?: Tooltip["hoverDismissDelay"];
        "prop:delay"?: Tooltip["delay"];
        "prop:autoSize"?: Tooltip["autoSize"];
        content?: string;
        disabled?: boolean;
        placement?: Tooltip["placement"];
        "open-on-click"?: boolean;
        "auto-size"?: boolean;
      };
      "aurotrone-viewer-facepile": HTMLAttributes<
        HTMLElementTagNameMap["aurotrone-viewer-facepile"]
      > &
        ElementProperties<
          Pick<
            HTMLElementTagNameMap["aurotrone-viewer-facepile"],
            | "staticParticipants"
            | "staticUsers"
            | "presencePayload"
            | "selfUser"
            | "selfInstanceId"
            | "sessionKey"
            | "excludeIdentities"
            | "totalCount"
            | "maxVisible"
            | "overflowInSlots"
            | "personActivity"
          >
        > & { variant?: "session" };
      "aurotrone-viewer-avatar": HTMLAttributes<HTMLElementTagNameMap["aurotrone-viewer-avatar"]> &
        ElementProperties<
          Pick<
            HTMLElementTagNameMap["aurotrone-viewer-avatar"],
            "identity" | "user" | "markAsViewer"
          >
        > & { variant?: HTMLElementTagNameMap["aurotrone-viewer-avatar"]["variant"] };
      "aurotrone-link-reader-hovercard-provider": HTMLAttributes<
        HTMLElementTagNameMap["aurotrone-link-reader-hovercard-provider"]
      > &
        ElementProperties<
          Pick<
            HTMLElementTagNameMap["aurotrone-link-reader-hovercard-provider"],
            | "client"
            | "readers"
            | "agentId"
            | "sessionKey"
            | "previewSeeds"
            | "pagePreviewContext"
            | "claimedReaders"
          >
        >;
      "aurotrone-chat-pdf-preview": HTMLAttributes<HTMLElement>;
      "aurotrone-chat-skill-learned-notice": HTMLAttributes<HTMLElement>;
      "aurotrone-agent-row-chip": HTMLAttributes<HTMLElement> & {
        "prop:agentId"?: string;
      };
      "aurotrone-systems-page": HTMLAttributes<HTMLElement>;
      "aurotrone-systems-sidebar": HTMLAttributes<
        HTMLElementTagNameMap["aurotrone-systems-sidebar"]
      > &
        ElementProperties<Pick<HTMLElementTagNameMap["aurotrone-systems-sidebar"], "controller">>;
      "aurotrone-mascot": LegacyAttributes<HTMLElement> & {
        mood?: MascotMood;
        "prop:size"?: number;
      };
    }
    interface SVGAttributes<T> {
      "xml:space"?: "default" | "preserve";
    }
  }
}
