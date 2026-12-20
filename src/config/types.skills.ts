import type { z } from "zod";
import type { SecretInput } from "./types.secrets.js";
import type { AurotroneSchemaShape } from "./zod-schema.root-shape.js";

type SkillsSchemaInput = NonNullable<z.input<typeof AurotroneSchemaShape.skills>>;

export type SkillConfig = Omit<NonNullable<SkillsSchemaInput["entries"]>[string], "apiKey"> & {
  apiKey?: SecretInput;
};

export type SkillsConfig = Omit<SkillsSchemaInput, "entries"> & {
  entries?: Record<string, SkillConfig>;
};
