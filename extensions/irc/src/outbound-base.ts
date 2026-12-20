import { sanitizeForPlainText } from "aurotrone/plugin-sdk/channel-outbound";
import {
  chunkTextForOutbound,
  sanitizeAssistantVisibleText,
} from "aurotrone/plugin-sdk/text-chunking";

export function sanitizeIrcAssistantText(text: string): string {
  return sanitizeForPlainText(sanitizeAssistantVisibleText(text));
}

export const ircOutboundBaseAdapter = {
  deliveryMode: "direct" as const,
  chunker: chunkTextForOutbound,
  chunkerMode: "markdown" as const,
  textChunkLimit: 350,
  sanitizeText: ({ text }: { text: string }) => sanitizeIrcAssistantText(text),
};
