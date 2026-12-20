import type { ApplicationContext } from "./context-types.ts";

export type * from "./context-types.ts";

export const applicationContext = "aurotrone.application";

export type ApplicationContextRequest = Event & {
  context: typeof applicationContext;
  contextTarget: HTMLElement;
  subscribe?: boolean;
  callback: (value: ApplicationContext, unsubscribe?: () => void) => void;
};
