import { resolveGlobalMap } from "../../shared/global-singleton.js";

export const outboundMessageIdentities = resolveGlobalMap<string, number>(
  Symbol.for("aurotrone.outboundMessageIdentities"),
);
