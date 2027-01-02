import { HIDDEN_VALUE, isKeyVariableName } from "@/providers/endpoint-rules.js";
import type { Config } from "./schema.js";

/**
 * The configuration as a terminal prints it, without what may hold a key.
 *
 * A header may carry a token, and an earlier `rp init` saved a key typed where
 * the name of its variable was asked. Both stay in the file, and out of an
 * output that gets shared.
 */
export function withoutSecrets(config: Config): Config {
  if (!config.providers) return config;
  const providers = Object.fromEntries(
    Object.entries(config.providers).map(([id, { apiKeyEnv, customHeaders, ...provider }]) => [
      id,
      {
        ...provider,
        ...(apiKeyEnv === undefined
          ? {}
          : { apiKeyEnv: isKeyVariableName(apiKeyEnv) ? apiKeyEnv : HIDDEN_VALUE }),
        ...(customHeaders === undefined
          ? {}
          : {
              customHeaders: Object.fromEntries(
                Object.keys(customHeaders).map((name) => [name, HIDDEN_VALUE]),
              ),
            }),
      },
    ]),
  );
  return { ...config, providers };
}
