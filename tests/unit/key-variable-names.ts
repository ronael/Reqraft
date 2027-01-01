/** Names of variables whose words run together. Both were taken for the key itself. */
export const JOINED_NAMES = ["OpenAICompatibleApiKey", "AZUREOPENAIWESTEUROPE2_KEY"] as const;

/** Names that work, and that no window or command takes when they are typed. */
export const REFUSED_NAMES = [
  ["a name with nothing that sets it apart from a key", "KXQZT7PLMBVCXRWQ9DFGH"],
  ["a name that only Windows allows", "AZURE-OPENAI-KEY"],
] as const;
