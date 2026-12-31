import { describe, expect, it } from "vitest";
import { rewrite } from "@/core/engine.js";
import { cleanProfile } from "@/profiles/clean.js";
import { expertProfile } from "@/profiles/expert.js";
import { webDesignProfile } from "@/profiles/web-design.js";
import { MockProvider } from "@/providers/mock.js";
import type {
  ProviderAdapter,
  ProviderHealth,
  ProviderRequest,
  ProviderResponse,
} from "@/core/types.js";

class CaptureProvider implements ProviderAdapter {
  readonly id = "capture";
  readonly name = "Capture";
  request?: ProviderRequest;

  constructor(private readonly rewritten = "ok") {}

  generate(request: ProviderRequest): Promise<ProviderResponse> {
    this.request = request;
    return Promise.resolve({
      text: JSON.stringify({ rewritten: this.rewritten, warnings: [] }),
      usage: { inputTokens: 1, outputTokens: 1 },
      model: request.model,
    });
  }

  validateConfiguration(): Promise<ProviderHealth> {
    return Promise.resolve({ ok: true });
  }
}

class EmptyProvider implements ProviderAdapter {
  readonly id = "empty";
  readonly name = "Empty";

  generate(): Promise<ProviderResponse> {
    return Promise.resolve({
      text: "",
      usage: { inputTokens: 231, outputTokens: 450, reasoningTokens: 450, visibleOutputTokens: 0 },
      model: "gpt-5-mini",
      finishReason: "length",
    });
  }

  validateConfiguration(): Promise<ProviderHealth> {
    return Promise.resolve({ ok: true });
  }
}

class ExpandingProvider implements ProviderAdapter {
  readonly id = "expanding";
  readonly name = "Expanding";

  generate(): Promise<ProviderResponse> {
    return Promise.resolve({
      text: JSON.stringify({
        rewritten:
          "Crée une landing page avec un header, des témoignages, une FAQ, un footer, une palette détaillée, une section pricing, des animations, une stratégie SEO, une navigation responsive, des critères de performance, une base de données, un système d'authentification et plusieurs sections produit détaillées. Ajoute aussi un espace administrateur, des notifications, un programme de fidélité, une gestion multilingue, des tableaux de bord analytiques, un moteur de recherche et une documentation complète du déploiement.",
        warnings: [],
      }),
      usage: { inputTokens: 10, outputTokens: 30, visibleOutputTokens: 30 },
      model: "mock-model",
    });
  }

  validateConfiguration(): Promise<ProviderHealth> {
    return Promise.resolve({ ok: true });
  }
}

class TruncatedProvider implements ProviderAdapter {
  readonly id = "truncated";
  readonly name = "Truncated";

  constructor(
    private readonly text = JSON.stringify({
      rewritten: "Voici la partie exploitable de la reformulation.",
      warnings: [],
    }),
    private readonly ending: Partial<ProviderResponse> = { finishReason: "length" },
  ) {}

  generate(): Promise<ProviderResponse> {
    return Promise.resolve({
      text: this.text,
      usage: { inputTokens: 20, outputTokens: 50, visibleOutputTokens: 50 },
      model: "mock-model",
      ...this.ending,
    });
  }

  validateConfiguration(): Promise<ProviderHealth> {
    return Promise.resolve({ ok: true });
  }
}

class WaitingProvider implements ProviderAdapter {
  readonly id = "waiting";
  readonly name = "Waiting";

  generate(request: ProviderRequest): Promise<ProviderResponse> {
    return new Promise((_resolve, reject) => {
      request.signal?.addEventListener(
        "abort",
        () => {
          reject(new Error(String(request.signal?.reason)));
        },
        { once: true },
      );
    });
  }

  validateConfiguration(): Promise<ProviderHealth> {
    return Promise.resolve({ ok: true });
  }
}

describe("engine", () => {
  it("rewrites input using mock provider", async () => {
    const result = await rewrite({
      input: "corrige ça",
      profile: cleanProfile,
      level: "standard",
      provider: new MockProvider(),
      model: "mock-model",
      includeChanges: true,
    });

    expect(result.original).toBe("corrige ça");
    expect(result.profile).toBe("clean");
    expect(result.level).toBe("standard");
    expect(result.provider).toBe("mock");
    expect(result.rewritten).toContain("[mock]");
    expect(result.changes.length).toBeGreaterThan(0);
    expect(typeof result.latencyMs).toBe("number");
  });

  it("hands a text with a block of code to the mock provider whole", async () => {
    const input = "Corrige ce code :\n```js\nlet a = 1\n```\nEt ajoute un test.";
    const result = await rewrite({
      input,
      profile: cleanProfile,
      level: "standard",
      provider: new MockProvider(),
      model: "mock-model",
      includeChanges: false,
    });

    expect(result.rewritten).toBe(`[mock] ${input}`);
  });

  it("resolves an output budget from the centralized generation policy", async () => {
    const provider = new CaptureProvider();

    await rewrite({
      input: "je voudrais que me crée une landing page style apple en respectant les convention",
      profile: webDesignProfile,
      level: "standard",
      provider,
      model: "mock-model",
      includeChanges: false,
    });

    expect(provider.request?.maxOutputTokens).toBeGreaterThan(0);
  });

  it("rejects empty provider responses", async () => {
    await expect(
      rewrite({
        input: "test",
        profile: cleanProfile,
        level: "standard",
        provider: new EmptyProvider(),
        model: "gpt-5-mini",
        includeChanges: false,
      }),
    ).rejects.toMatchObject({ errorCode: "result.empty", exitCode: 5 });
  });

  it("keeps permissive fidelity findings as non-blocking information", async () => {
    const result = await rewrite({
      input: "fais une landing page style apple",
      profile: webDesignProfile,
      level: "standard",
      provider: new ExpandingProvider(),
      model: "mock-model",
      includeChanges: false,
      fidelityMode: "permissive",
    });

    expect(result.quality.signals).toContainEqual(
      expect.objectContaining({
        code: "unsupported_additions",
        severity: "info",
      }),
    );
  });

  it("returns disproportionate expansions with a review signal in balanced mode", async () => {
    const result = await rewrite({
      input: "fais une landing page style apple",
      profile: webDesignProfile,
      level: "standard",
      provider: new ExpandingProvider(),
      model: "mock-model",
      includeChanges: false,
      fidelityMode: "balanced",
    });

    expect(result.rewritten).toContain("Crée une landing page");
    expect(result.quality.status).toBe("review");
    expect(result.quality.signals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "disproportionate_expansion",
          severity: "warning",
        }),
      ]),
    );
  });

  it("returns strict-mode results with explicit unsupported-addition signals", async () => {
    const result = await rewrite({
      input: "fais une landing page style apple",
      profile: webDesignProfile,
      level: "standard",
      provider: new ExpandingProvider(),
      model: "mock-model",
      includeChanges: false,
      fidelityMode: "strict",
    });

    expect(result.rewritten).toContain("Crée une landing page");
    expect(result.quality.signals).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "unsupported_additions",
          severity: "warning",
        }),
      ]),
    );
  });

  it("keeps a parseable truncated response and marks it as risky", async () => {
    const result = await rewrite({
      input: "rédige une architecture détaillée",
      profile: cleanProfile,
      level: "complete",
      provider: new TruncatedProvider(),
      model: "mock-model",
      includeChanges: false,
    });

    expect(result.rewritten).toContain("partie exploitable");
    expect(result.quality.status).toBe("risky");
    expect(result.quality.signals).toContainEqual(
      expect.objectContaining({ code: "output_truncated", severity: "critical" }),
    );
  });

  it("aborts provider work when the configured timeout expires", async () => {
    await expect(
      rewrite({
        input: "test timeout",
        profile: cleanProfile,
        level: "standard",
        provider: new WaitingProvider(),
        model: "mock-model",
        includeChanges: false,
        timeoutMs: 10,
      }),
    ).rejects.toMatchObject({
      errorCode: "request.timeout",
      params: { timeoutMs: 10 },
    });
  });
});

describe("engine with a time limit longer than Node can count", () => {
  it.each([3_000_000_000, 5_000_000_000])(
    "does not stop the request at once (%d ms)",
    async (timeoutMs) => {
      const answer = rewrite({
        input: "test timeout",
        profile: cleanProfile,
        level: "standard",
        provider: new WaitingProvider(),
        model: "mock-model",
        includeChanges: false,
        timeoutMs,
      });
      const outcome = await Promise.race([
        answer.then(
          () => "answered",
          (error: unknown) => error,
        ),
        new Promise((resolve) => {
          setTimeout(resolve, 60, "still waiting");
        }),
      ]);

      expect(outcome).toBe("still waiting");
    },
  );
});

describe("engine on an answer that stopped early", () => {
  const CUT_ENVELOPE = '{"rewritten":"Corrige le total du panier';
  const WHOLE_ENVELOPE = '{"rewritten":"Corrige le total du panier.","warnings":[]}';
  const OUTPUT_TRUNCATED = { code: "output_truncated", severity: "critical" };

  const run = (text: string, ending: Partial<ProviderResponse>) =>
    rewrite({
      input: "corrige le total du panier",
      profile: cleanProfile,
      level: "standard",
      provider: new TruncatedProvider(text, ending),
      model: "mock-model",
      includeChanges: false,
    });

  it.each([
    "length",
    "max_tokens",
    "content_filter",
    "refusal",
    "model_context_window_exceeded",
    "model_length",
    "insufficient_system_resource",
  ])("keeps the text of one stopped by %s, marked as risky", async (finishReason) => {
    const result = await run(CUT_ENVELOPE, { finishReason });

    expect(result.rewritten).toBe("Corrige le total du panier");
    expect(result.quality).toEqual({ status: "risky", signals: [OUTPUT_TRUNCATED] });
  });

  it.each([
    { kind: "an envelope", text: CUT_ENVELOPE },
    { kind: "prose", text: "Corrige le total du panier" },
  ])("marks $kind whose stream was interrupted as risky", async ({ text }) => {
    const result = await run(text, { interrupted: true });

    expect(result.rewritten).toBe("Corrige le total du panier");
    expect(result.quality.status).toBe("risky");
    expect(result.quality.signals).toContainEqual(OUTPUT_TRUNCATED);
  });

  it("removes the fence around a cut text", async () => {
    const result = await run("```markdown\nCorrige le total du", { finishReason: "length" });

    expect(result.rewritten).toBe("Corrige le total du");
    expect(result.quality.signals).toContainEqual(OUTPUT_TRUNCATED);
  });

  it("keeps a cut text that begins with code", async () => {
    const text = "`npm install` échoue sur le paquet";

    const result = await run(text, { finishReason: "length" });

    expect(result.rewritten).toBe(text);
    expect(result.quality.signals).toContainEqual(OUTPUT_TRUNCATED);
  });

  it("reports an envelope without text as an empty answer, never as the JSON itself", async () => {
    await expect(
      run('{"rewritten":"","warnings":[]}', { finishReason: "stop" }),
    ).rejects.toMatchObject({ errorCode: "result.empty" });
  });

  it("trusts a whole envelope from a server that never says it is done", async () => {
    const result = await run(WHOLE_ENVELOPE, { interrupted: true });

    expect(result.rewritten).toBe("Corrige le total du panier.");
    expect(result.quality).toEqual({ status: "good", signals: [] });
  });
});

/** A profile whose purpose is `develop`: same call, other budget and checks. */
describe("engine with a profile that develops an idea", () => {
  const develop = (input: string, provider: ProviderAdapter, profile = expertProfile) =>
    rewrite({
      input,
      profile,
      level: "standard",
      provider,
      model: "mock-model",
      includeChanges: false,
      fidelityMode: "strict",
    });

  it("reports neither the length nor the topics it was chosen to add", async () => {
    const result = await develop("fais une landing page style apple", new ExpandingProvider());

    expect(result.profile).toBe("expert");
    expect(result.quality).toEqual({ status: "good", signals: [] });
  });

  it("still reports what can be checked: invented files and commands, lost terms", async () => {
    const provider = new CaptureProvider(
      "Corrige le panier dans src/cart/total.ts, puis lance npm run migrate.",
    );
    const result = await develop("corrige le panier dans src/shop/Cart.tsx", provider);

    expect(result.quality.status).toBe("review");
    expect(result.quality.signals.map((signal) => signal.code)).toEqual([
      "invented_paths",
      "invented_commands",
      "missing_technical_terms",
    ]);
  });

  it("keeps the text of an answer cut short, never its plan", async () => {
    const plan = '{"plan":"français ; cas A';
    const cut = `${plan}","rewritten":"Crée un site.\\nCommence par`;
    const result = await develop("site de café", new TruncatedProvider(cut));

    expect(result.rewritten).toBe("Crée un site.\nCommence par");
    expect(result.quality).toEqual({
      status: "risky",
      signals: [{ code: "output_truncated", severity: "critical" }],
    });
    await expect(develop("site de café", new TruncatedProvider(plan))).rejects.toMatchObject({
      errorCode: "result.empty",
    });
  });

  it("leaves room for a full prompt, however short the idea", async () => {
    const developed = new CaptureProvider();
    const rewritten = new CaptureProvider();
    await develop("site de café", developed);
    await develop("site de café", rewritten, cleanProfile);

    expect(developed.request?.maxOutputTokens).toBeGreaterThan(
      rewritten.request?.maxOutputTokens ?? Number.POSITIVE_INFINITY,
    );
  });
});

/**
 * `profile: "auto"` — the model picks a profile itself, in the same call that
 * produces the rewrite, and reports its choice in the response's `profile`
 * field. No separate classification round-trip, no local heuristic.
 */
describe("engine with the auto profile", () => {
  it("sends a condensed guidance line for every built-in profile, and reads back which one was applied", async () => {
    const provider = new CaptureProvider();

    const result = await rewrite({
      input: "ajoute un bouton dans le dashboard",
      profile: "auto",
      level: "standard",
      provider,
      model: "mock-model",
      includeChanges: true,
    });

    for (const id of ["clean", "code", "frontend", "web-design", "debug", "review", "writing"]) {
      expect(provider.request?.systemPrompt).toContain(id);
    }
    expect(provider.request?.systemPrompt).toContain("Aucun profil n'a été précisé");
    // CaptureProvider always answers { rewritten: "ok" }, with no profile field:
    // this is the "profile absent" case, observable as a fallback signal.
    expect(result.profile).toBe("clean");
    expect(result.quality.signals).toContainEqual(
      expect.objectContaining({ code: "profile_detection_fallback", severity: "info" }),
    );
  });

  it("uses the profile the model reports, when it is a known id", async () => {
    const provider = new (class implements ProviderAdapter {
      readonly id = "capture";
      readonly name = "Capture";
      generate(request: ProviderRequest): Promise<ProviderResponse> {
        return Promise.resolve({
          text: JSON.stringify({ rewritten: "ok", profile: "frontend", warnings: [] }),
          usage: { inputTokens: 1, outputTokens: 1 },
          model: request.model,
        });
      }
      validateConfiguration(): Promise<ProviderHealth> {
        return Promise.resolve({ ok: true });
      }
    })();

    const result = await rewrite({
      input: "ajoute un bouton dans le dashboard",
      profile: "auto",
      level: "standard",
      provider,
      model: "mock-model",
      includeChanges: true,
    });

    expect(result.profile).toBe("frontend");
    // A confident, valid choice is not a fallback — no signal to raise.
    expect(result.quality.signals).not.toContainEqual(
      expect.objectContaining({ code: "profile_detection_fallback" }),
    );
  });

  it("falls back to clean when the model reports an id that does not exist", async () => {
    const provider = new (class implements ProviderAdapter {
      readonly id = "capture";
      readonly name = "Capture";
      generate(request: ProviderRequest): Promise<ProviderResponse> {
        return Promise.resolve({
          text: JSON.stringify({ rewritten: "ok", profile: "invented-profile", warnings: [] }),
          usage: { inputTokens: 1, outputTokens: 1 },
          model: request.model,
        });
      }
      validateConfiguration(): Promise<ProviderHealth> {
        return Promise.resolve({ ok: true });
      }
    })();

    const result = await rewrite({
      input: "peu importe",
      profile: "auto",
      level: "standard",
      provider,
      model: "mock-model",
      includeChanges: true,
    });

    expect(result.profile).toBe("clean");
    expect(result.quality.signals).toContainEqual(
      expect.objectContaining({ code: "profile_detection_fallback", severity: "info" }),
    );
  });

  it("falls back to clean, with both signals, when the response is not structured JSON at all", async () => {
    const provider = new (class implements ProviderAdapter {
      readonly id = "capture";
      readonly name = "Capture";
      generate(request: ProviderRequest): Promise<ProviderResponse> {
        // Plain text, not JSON: parseResult reads it as "raw" and finds no
        // fields at all, `profile` included.
        return Promise.resolve({
          text: "Voici le prompt reformulé, sans JSON autour.",
          usage: { inputTokens: 1, outputTokens: 1 },
          model: request.model,
        });
      }
      validateConfiguration(): Promise<ProviderHealth> {
        return Promise.resolve({ ok: true });
      }
    })();

    const result = await rewrite({
      input: "peu importe",
      profile: "auto",
      level: "standard",
      provider,
      model: "mock-model",
      includeChanges: true,
    });

    expect(result.profile).toBe("clean");
    expect(result.quality.signals).toContainEqual(
      expect.objectContaining({ code: "unstructured_response" }),
    );
    expect(result.quality.signals).toContainEqual(
      expect.objectContaining({ code: "profile_detection_fallback" }),
    );
  });
});
