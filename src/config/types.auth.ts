import type { z } from "zod";
import type { AurotroneSchemaShape } from "./zod-schema.root-shape.js";

export type AuthConfig = NonNullable<z.input<typeof AurotroneSchemaShape.auth>>;
export type AuthProfileConfig = NonNullable<AuthConfig["profiles"]>[string];
