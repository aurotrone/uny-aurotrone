export type TelegramBotFixtureMocks = {
  getRuntimeConfig: typeof import("aurotrone/plugin-sdk/runtime-config-snapshot").readRuntimeConfig;
  resolveStorePath: typeof import("aurotrone/plugin-sdk/session-store-runtime").resolveStorePath;
  getSessionEntryAsync: typeof import("aurotrone/plugin-sdk/session-store-runtime").getSessionEntryAsync;
  readChannelAllowFromStore: typeof import("aurotrone/plugin-sdk/conversation-runtime").readChannelAllowFromStore;
  readSessionUpdatedAtAsync: typeof import("aurotrone/plugin-sdk/session-store-runtime").readSessionUpdatedAtAsync;
  readAmbientTranscriptWatermarkAsync: typeof import("aurotrone/plugin-sdk/session-store-runtime").readAmbientTranscriptWatermarkAsync;
  resolveAmbientTranscriptWatermarkKey: typeof import("aurotrone/plugin-sdk/session-store-runtime").resolveAmbientTranscriptWatermarkKey;
  recordInboundSession: typeof import("aurotrone/plugin-sdk/conversation-runtime").recordInboundSession;
  recordChannelActivity: typeof import("aurotrone/plugin-sdk/channel-activity-runtime").recordChannelActivity;
  resolveInboundLastRouteSessionKey: typeof import("aurotrone/plugin-sdk/routing").resolveInboundLastRouteSessionKey;
  resolvePinnedMainDmOwnerFromAllowlist: typeof import("aurotrone/plugin-sdk/security-runtime").resolvePinnedMainDmOwnerFromAllowlist;
  buildChannelInboundEventContext: typeof import("aurotrone/plugin-sdk/channel-inbound").buildChannelInboundEventContext;
  upsertChannelPairingRequest: typeof import("aurotrone/plugin-sdk/conversation-runtime").upsertChannelPairingRequest;
  enqueueRoutedSystemEvent: typeof import("aurotrone/plugin-sdk/system-event-runtime").enqueueRoutedSystemEvent;
  dispatchReplyWithBufferedBlockDispatcher: typeof import("aurotrone/plugin-sdk/reply-dispatch-runtime").dispatchReplyWithBufferedBlockDispatcher;
  loadWebMedia: typeof import("aurotrone/plugin-sdk/web-media").loadWebMedia;
  buildModelsProviderData: typeof import("aurotrone/plugin-sdk/models-provider-runtime").buildPreparedModelsProviderData;
  prepareSkillCommandsForAgents: typeof import("aurotrone/plugin-sdk/skill-commands-runtime").prepareSkillCommandsForAgents;
  syncTelegramMenuCommands: typeof import("./bot-native-command-menu.js").syncTelegramMenuCommands;
  wasSentByBot: (
    ...args: Parameters<typeof import("./sent-message-cache.js").wasSentByBot>
  ) => boolean | Promise<boolean>;
  resolveApproval: (
    params: {
      cfg: import("aurotrone/plugin-sdk/config-contracts").AurotroneConfig;
      approvalId: string;
      decision: import("aurotrone/plugin-sdk/approval-reply-runtime").ExecApprovalReplyDecision;
      channel: "telegram";
      accountId?: string | null;
      senderId?: string | null;
      gatewayUrl?: string;
    } & (
      | {
          approvalKind: import("aurotrone/plugin-sdk/approval-handler-runtime").ChannelApprovalKind;
          resolveMethod?: never;
        }
      | {
          approvalKind?: never;
          resolveMethod: import("aurotrone/plugin-sdk/approval-handler-runtime").ChannelApprovalKind;
        }
    ),
  ) => Promise<import("aurotrone/plugin-sdk/approval-gateway-runtime").ApprovalResolveResult | void>;
  createTelegramDraftStream: typeof import("./draft-stream.js").createTelegramDraftStream;
  deliverReplies: typeof import("./bot/delivery.js").deliverReplies;
  deliverStructuredReplies: typeof import("./bot/delivery.js").deliverStructuredReplies;
  deliverStructuredInboundReplyWithMessageSendContext: typeof import("aurotrone/plugin-sdk/channel-outbound").deliverStructuredInboundReplyWithMessageSendContext;
  emitTelegramMessageSentHooks: typeof import("./bot/delivery.js").emitTelegramMessageSentHooks;
  editMessageTelegram: typeof import("./send.js").editMessageTelegram;
  recordOutboundMessageForPromptContext: typeof import("./outbound-message-context.js").recordOutboundMessageForPromptContext;
  createChannelMessageReplyPipeline: typeof import("aurotrone/plugin-sdk/channel-outbound").createChannelMessageReplyPipeline;
};
