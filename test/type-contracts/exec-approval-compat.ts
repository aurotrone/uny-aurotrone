import type { GatewayRequestHandlerOptions } from "aurotrone/plugin-sdk/gateway-runtime";
import { expectTypeOf } from "vitest";

expectTypeOf<
  NonNullable<GatewayRequestHandlerOptions["sessionMutationCommitGuard"]>
>().toEqualTypeOf<() => void>();
