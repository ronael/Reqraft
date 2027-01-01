import type { ModelInfo } from "@/core/types.js";
import type { BuiltinProvider } from "@/providers/catalog.js";

export const MODEL_PRESETS_UPDATED_AT = "2027-01-02";
export const DEFAULT_MODEL_ID = "claude-haiku-4-5";

export interface ModelPreset {
  id: string;
  name: string;
  provider: BuiltinProvider;
  description: string;
  recommended?: boolean;
  category: "budget" | "fast" | "openai" | "european" | "quality" | "custom";
  contextWindow?: number;
  maxOutputTokens?: number;
  reasoningEffort?: "none" | "low" | "medium" | "high";
}

export const MODEL_PRESETS: ModelPreset[] = [
  {
    id: DEFAULT_MODEL_ID,
    name: "Claude Haiku 4.5",
    provider: "anthropic",
    description: "Rapide et efficace pour le reprompting quotidien.",
    recommended: true,
    category: "fast",
  },
  {
    id: "claude-sonnet-5",
    name: "Claude Sonnet 5",
    provider: "anthropic",
    description: "Meilleur compromis vitesse/intelligence pour les cas complexes.",
    category: "quality",
  },
  {
    id: "gpt-6.2-sol",
    name: "GPT-6.2 Sol",
    provider: "openai",
    description: "Pour tous les jours. Il réfléchit un peu avant de répondre.",
    recommended: true,
    category: "quality",
    reasoningEffort: "low",
  },
  {
    id: "gpt-6-luna",
    name: "GPT-6 Luna",
    provider: "openai",
    description: "Économique : il répond tout de suite, sans réfléchir d'abord.",
    category: "budget",
    reasoningEffort: "none",
  },
  {
    id: "deepseek-v4-flash",
    name: "DeepSeek V4 Flash",
    provider: "deepseek",
    description: "Économique, mode non-thinking par défaut.",
    recommended: true,
    category: "budget",
  },
  {
    id: "deepseek-v4-pro",
    name: "DeepSeek V4 Pro",
    provider: "deepseek",
    description: "Alternative de qualité.",
    category: "quality",
  },
  {
    id: "mistral-small-2603",
    name: "Mistral Small 4",
    provider: "mistral",
    description: "Efficace pour le code et les reformulations rapides.",
    recommended: true,
    category: "european",
  },
];

export function getPresetModels(): ModelPreset[] {
  return [...MODEL_PRESETS];
}

export function getFallbackModelForProvider(providerId: string): string | undefined {
  const providerPresets = MODEL_PRESETS.filter((preset) => preset.provider === providerId);
  return providerPresets.find((preset) => preset.recommended)?.id ?? providerPresets[0]?.id;
}

export function findPreset(providerId: string, modelId: string): ModelPreset | undefined {
  const providerPresets = MODEL_PRESETS.filter((p) => p.provider === providerId);
  return (
    providerPresets.find((p) => p.id === modelId) ??
    providerPresets.find((p) => modelId.startsWith(`${p.id}-`))
  );
}

/**
 * The provider a listed model belongs to, when it is not `providerId`.
 *
 * Nothing for a model no preset lists, nor for a provider without presets: a
 * gateway serves the models of several providers.
 */
export function findOtherOwnerOfModel(
  providerId: string,
  modelId: string,
): BuiltinProvider | undefined {
  if (getFallbackModelForProvider(providerId) === undefined || findPreset(providerId, modelId)) {
    return undefined;
  }
  return MODEL_PRESETS.find((preset) => findPreset(preset.provider, modelId))?.provider;
}

export function listRecommendedModels(): ModelPreset[] {
  return MODEL_PRESETS.filter((p) => p.recommended);
}

export function toModelInfo(preset: ModelPreset): ModelInfo {
  return {
    id: preset.id,
    name: preset.name,
    provider: preset.provider,
    description: preset.description,
    contextWindow: preset.contextWindow,
    maxOutputTokens: preset.maxOutputTokens,
  };
}
