import type {
  ProviderAdapter,
  ProviderHealth,
  ProviderRequest,
  ProviderResponse,
} from "@/core/types.js";

export class MockProvider implements ProviderAdapter {
  readonly id = "mock";
  readonly name = "Mock Provider";

  generate(request: ProviderRequest): Promise<ProviderResponse> {
    const originalInput = extractOriginalInput(request.userPrompt);
    return Promise.resolve({
      text: JSON.stringify({
        rewritten: `[mock] ${originalInput}`,
        changes: ["Mock reformulation applied"],
        warnings: [],
      }),
      usage: { inputTokens: 10, outputTokens: 20, visibleOutputTokens: 20 },
      model: "mock-model",
      finishReason: "stop",
    });
  }

  validateConfiguration(): Promise<ProviderHealth> {
    return Promise.resolve({ ok: true });
  }
}

/** The person's text, between the fences that `core/prompt-builder.ts` puts around it. */
function extractOriginalInput(userPrompt: string): string {
  const fence = /^`{3,}$/m.exec(userPrompt);
  if (fence === null) return userPrompt.trim();
  const [marks] = fence;
  return userPrompt.slice(fence.index + marks.length, userPrompt.lastIndexOf(marks)).trim();
}
