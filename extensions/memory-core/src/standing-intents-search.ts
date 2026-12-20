import type {
  EngineConnection,
  SearchSchema,
} from "aurotrone/plugin-sdk/database-engine-worker-runtime";
import { memoryStandingIntentSearchSchema } from "aurotrone/plugin-sdk/memory-core-host-engine-schema";
import { isPostgresSqlConnection } from "aurotrone/plugin-sdk/memory-core-host-engine-storage";

export function standingIntentSearchSchema(db: EngineConnection): SearchSchema {
  return {
    text: {
      intents: isPostgresSqlConnection(db)
        ? memoryStandingIntentSearchSchema.text!.intents!
        : {
            table: "standing_intents_fts",
            alias: "fts",
            fields: ["trigger_keywords"],
            matchField: "trigger_keywords",
          },
    },
  };
}
