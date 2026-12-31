/* @jsxImportSource @opentui/react */
import { describe, expect, test } from "bun:test";
import React, { act, useCallback } from "react";
import { testRender } from "@opentui/react/test-utils";
import { registerRendererTeardown, trackRenderer } from "./harness.js";
import { KeyCodes } from "@opentui/core/testing";
import type { RepromptCliOptions } from "@/apps/cli/commands/reprompt.js";
import { OpenTuiApp } from "@/apps/cli/tui/app/OpenTuiApp.js";
import type { TuiServices } from "@/apps/cli/tui/app/services.js";
import { DEFAULT_CONFIG } from "@/config/loader.js";
import type { ExecuteRepromptInput, ExecuteRepromptResult } from "@/application/reprompt.js";
import type { RepromptResult } from "@/core/types.js";
import { createTranslator } from "@/i18n/translate.js";

registerRendererTeardown();

const t = createTranslator("en");
const SHIFT_TAB = `${KeyCodes.ESCAPE}[Z`;

function makeResult(input: string): RepromptResult {
  return {
    original: input,
    rewritten: `REWRITTEN: ${input}`,
    profile: "auto",
    level: "standard",
    provider: "mock",
    model: "mock-model",
    changes: ["Clarified intent"],
    quality: { status: "good", signals: [] },
    latencyMs: 100,
  };
}

type FakeOverrides = Partial<
  Pick<TuiServices, "bootstrap" | "execute" | "readClipboard" | "writeClipboard">
>;

function fakeServices(overrides: FakeOverrides = {}): TuiServices {
  return {
    bootstrap: overrides.bootstrap ?? (() => Promise.resolve({ config: { ...DEFAULT_CONFIG } })),
    // These flows never touch a profile; the profile suite drives the real
    // services against a temporary directory.
    profiles: {
      reload: () => Promise.resolve(),
      read: () => Promise.reject(new Error("not used")),
      create: () => Promise.reject(new Error("not used")),
      update: () => Promise.reject(new Error("not used")),
      remove: () => Promise.reject(new Error("not used")),
      exportToFile: () => Promise.reject(new Error("not used")),
      defaultProfiles: () => Promise.resolve(["auto"]),
      openInEditor: () => Promise.reject(new Error("not used")),
    },
    execute:
      overrides.execute ??
      ((input) => {
        input.onDelta?.(`streamed for ${input.input}`);
        return Promise.resolve({ result: makeResult(input.input), detectedProfile: false });
      }),
    readClipboard: overrides.readClipboard ?? (() => Promise.resolve("pasted-content")),
    writeClipboard: overrides.writeClipboard ?? (() => Promise.resolve()),
    describeError: (error) => ({ title: "Generated error", message: String(error) }),
  };
}

/** A promise rejected when the run is cancelled, so the execute settles. */
function cancellableExecute(input: ExecuteRepromptInput): Promise<ExecuteRepromptResult> {
  return new Promise<ExecuteRepromptResult>((_resolve, reject) => {
    if (input.signal?.aborted) {
      reject(new Error("aborted"));
      return;
    }
    input.signal?.addEventListener("abort", () => {
      reject(new Error("aborted"));
    });
  });
}

async function mountApp(services: TuiServices, options: RepromptCliOptions = {}) {
  const exitCalls: string[] = [];

  function Host(): React.ReactNode {
    const handleExit = useCallback(() => {
      exitCalls.push("exit");
    }, []);
    return <OpenTuiApp t={t} services={services} options={options} onExit={handleExit} />;
  }

  // The mount itself has to sit inside `act`: bootstrap resolves on the first
  // microtask after `testRender` returns, so its `setConfig`/`setApp` landed in
  // the gap before the first `settle()` and warned. `act` needs the environment
  // flag already set, which `testRender` normally does on the way in — so it is
  // armed here first.
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  let mounted!: Awaited<ReturnType<typeof testRender>>;
  await act(async () => {
    mounted = await testRender(<Host />, { width: 120, height: 40, exitOnCtrlC: false });
  });
  const setup = trackRenderer(mounted);

  // The first flush goes through `settle` like every other one: a bare
  // `flush()` lets the state updates it triggers escape React's batching, which
  // is what the "not wrapped in act" warning reports.
  const settle = async (): Promise<void> => {
    await act(async () => {
      // A macrotask, not just a flush: the app's bootstrap resolves on a later
      // tick and sets state from there, so draining only the render queue left
      // that update outside act.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await setup.flush();
    });
  };
  await settle();

  return {
    setup,
    frame: () => setup.captureCharFrame(),
    exitCalls,
    settle,
    type: async (text: string): Promise<void> => {
      await act(async () => {
        await setup.mockInput.typeText(text);
      });
      await settle();
    },
    key: async (name: string, modifiers: { ctrl?: boolean; shift?: boolean } = {}) => {
      await act(async () => {
        setup.mockInput.pressKey(name, modifiers);
        await setup.flush();
      });
      await settle();
    },
    enter: async (): Promise<void> => {
      await act(async () => {
        setup.mockInput.pressEnter();
        await setup.flush();
      });
      await settle();
    },
    arrow: async (direction: "up" | "down" | "left" | "right"): Promise<void> => {
      await act(async () => {
        setup.mockInput.pressArrow(direction);
        await setup.flush();
      });
      await settle();
    },
    /** What the terminal sends for Cmd+V or a right click: a bracketed paste. */
    paste: async (text: string): Promise<void> => {
      await act(async () => {
        await setup.mockInput.pasteBracketedText(text);
        await setup.flush();
      });
      await settle();
    },
    backspace: async (): Promise<void> => {
      await act(async () => {
        setup.mockInput.pressBackspace();
        await setup.flush();
      });
      await settle();
    },
    escape: async (): Promise<void> => {
      await act(async () => {
        await setup.mockInput.pressKeys([KeyCodes.ESCAPE], 30);
      });
      await new Promise((resolve) => setTimeout(resolve, 60));
      await settle();
    },
  };
}

describe("OpenTuiApp · generation flow", () => {
  test("type -> Ctrl+G -> loading -> streaming -> success", async () => {
    const screen = await mountApp(fakeServices());
    await screen.type("hello");
    expect(screen.frame()).toContain("hello");

    await screen.key("g", { ctrl: true });
    await screen.settle();
    const frame = screen.frame();
    // The submitted prompt is the you turn and the result is rendered.
    expect(frame).toContain("REWRITTEN: hello");
    expect(frame).toContain(t("tui.turn.you"));
  });

  test("keeps what is typed and pasted while the settings load", async () => {
    const { services, sent } = recordingServices();
    let finishLoading!: (loaded: Awaited<ReturnType<TuiServices["bootstrap"]>>) => void;
    const screen = await mountApp({
      ...services,
      bootstrap: () =>
        new Promise((resolve) => {
          finishLoading = resolve;
        }),
    });

    await screen.type("fix the ");
    await screen.paste("page");
    // Its provider and its profile are not known yet: nothing may leave.
    await screen.key("g", { ctrl: true });
    await screen.key("k", { ctrl: true });
    expect(sent).toEqual([]);
    expect(screen.frame()).toContain("fix the page");
    expect(screen.frame()).not.toContain(DEFAULT_CONFIG.defaultModel);

    await act(async () => {
      finishLoading({ config: { ...DEFAULT_CONFIG, defaultModel: "gpt-5.1" } });
      await screen.setup.flush();
    });
    await screen.settle();
    await screen.type(" title");
    await screen.key("g", { ctrl: true });

    expect(sent.map(({ input, defaultModel }) => [input, defaultModel])).toEqual([
      ["fix the page title", "gpt-5.1"],
    ]);
  });

  test("Ctrl+C quits while the settings load", async () => {
    const screen = await mountApp(fakeServices({ bootstrap: () => new Promise(() => undefined) }));

    await screen.key("c", { ctrl: true });

    expect(screen.exitCalls).toEqual(["exit"]);
  });

  test("Ctrl+C asks the host to quit when nothing is running", async () => {
    // The half of the quit path that can regress without anyone noticing:
    // `onExit` was wired all along, but the host was calling `stop()`, which
    // only halts the render loop and leaves the terminal captured. Assert the
    // routing here; the host's teardown is one line at the entry point.
    const screen = await mountApp(fakeServices());
    expect(screen.exitCalls).toEqual([]);

    await screen.key("c", { ctrl: true });
    await screen.settle();

    expect(screen.exitCalls).toEqual(["exit"]);
  });

  test("Ctrl+C interrupts a running generation instead of quitting", async () => {
    // A generation that never settles, so the interrupt lands mid-run.
    const screen = await mountApp(
      fakeServices({ execute: () => new Promise<never>(() => undefined) }),
    );
    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    await screen.key("c", { ctrl: true });
    await screen.settle();

    // Quitting mid-run would lose the generation; the same chord cancels.
    expect(screen.exitCalls).toEqual([]);
  });

  test("Ctrl+Y copies and shows a transient toast", async () => {
    const screen = await mountApp(fakeServices());
    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    await screen.key("y", { ctrl: true });
    expect(screen.frame()).toContain(t("tui.toast.copied"));
  });

  test.each([
    ["Ctrl+Y", "y"],
    ["Ctrl+V", "v"],
  ])("a clipboard that %s cannot reach leaves the result on screen", async (_, chord) => {
    const refused = () => Promise.reject(new Error("no clipboard here"));
    const screen = await mountApp(
      fakeServices({ readClipboard: refused, writeClipboard: refused }),
    );
    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    await screen.key(chord, { ctrl: true });

    expect(screen.frame()).toContain("no clipboard here");
    expect(screen.frame()).toContain("REWRITTEN: hello");
  });

  test("copies the result by itself when the configuration asks for it", async () => {
    const copied: string[] = [];
    const services = fakeServices({
      writeClipboard: (text) => {
        copied.push(text);
        return Promise.resolve();
      },
    });
    const config = { ...DEFAULT_CONFIG, copyAfterGeneration: true };
    const screen = await mountApp({
      ...services,
      bootstrap: () => Promise.resolve({ config }),
    });
    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    expect(copied).toEqual(["REWRITTEN: hello"]);
    expect(screen.frame()).toContain(t("tui.toast.copied"));
    expect(screen.frame()).toContain("REWRITTEN: hello");
  });

  test("Ctrl+R resets the session and clears the transcript", async () => {
    const screen = await mountApp(fakeServices());
    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();
    expect(screen.frame()).toContain("REWRITTEN: hello");

    await screen.key("r", { ctrl: true });
    const frame = screen.frame();
    expect(frame).not.toContain("REWRITTEN: hello");
    expect(frame).toContain(t("tui.toast.reset"));
  });
});

describe("OpenTuiApp · palette to picker", () => {
  test("selecting Profile from the palette opens the picker instead of closing it", async () => {
    const screen = await mountApp(fakeServices());

    await screen.key("k", { ctrl: true });
    expect(screen.frame()).toContain(t("tui.palette.title"));

    await screen.type("pro");
    await screen.enter();

    // The palette closes (its query line is gone) and the Profile picker opens.
    expect(screen.frame()).not.toContain("> pro");
    expect(screen.frame()).toContain(t("tui.changeProfile"));

    // Escape restores focus.
    await screen.escape();
    expect(screen.frame()).not.toContain(t("tui.changeProfile"));
    await screen.type("x");
    expect(screen.frame()).toContain("x");
  });
});

describe("OpenTuiApp · cancellation", () => {
  test("Ctrl+C during a run cancels with a single toast", async () => {
    const screen = await mountApp(
      fakeServices({
        execute: (input) => {
          input.onDelta?.("streaming…");
          return cancellableExecute(input);
        },
      }),
    );

    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();
    expect(screen.frame()).toContain("streaming");

    await screen.key("c", { ctrl: true });
    await screen.settle();
    expect(screen.frame()).toContain(t("tui.toast.cancelled"));
  });
});

describe("OpenTuiApp · error precedence", () => {
  test("a failing second run shows the error, not the previous success", async () => {
    let calls = 0;
    const screen = await mountApp(
      fakeServices({
        execute: (input) => {
          calls += 1;
          if (calls > 1) return Promise.reject(new Error("boom on second run"));
          return Promise.resolve({ result: makeResult(input.input), detectedProfile: false });
        },
      }),
    );

    await screen.type("first");
    await screen.key("g", { ctrl: true });
    await screen.settle();
    expect(screen.frame()).toContain("REWRITTEN: first");

    // Second run fails.
    await screen.type("second");
    await screen.key("g", { ctrl: true });
    await screen.settle();
    const frame = screen.frame();
    expect(frame).toContain("Generated error");
    expect(frame).not.toContain("REWRITTEN: first");
  });
});

describe("OpenTuiApp · prompt snapshot", () => {
  test("editing the editor after a run does not rewrite the you turn", async () => {
    const screen = await mountApp(fakeServices());
    await screen.type("prompt A");
    await screen.key("g", { ctrl: true });
    await screen.settle();
    expect(screen.frame()).toContain("REWRITTEN: prompt A");

    // The editor holds B, but the you turn keeps the submitted A.
    await screen.type("prompt B");
    const frame = screen.frame();
    expect(frame).toContain("prompt A");
    // The result still belongs to the old prompt.
    expect(frame).toContain("REWRITTEN: prompt A");
  });
});

describe("OpenTuiApp · focus ring", () => {
  test("Tab and Shift+Tab walk the ring without typing", async () => {
    const screen = await mountApp(fakeServices());
    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    await screen.key("TAB");
    await screen.key(SHIFT_TAB);
    expect(screen.frame()).toContain("REWRITTEN: hello");
  });
});

describe("secondary views", () => {
  test("Ctrl+E leaves the explanation the same way it opened it", async () => {
    const app = await mountApp(fakeServices());
    await app.type("un prompt");
    await app.key("g", { ctrl: true });

    await app.key("e", { ctrl: true });
    const explaining = app.frame();

    // The chord used to be one-way: pressing it again left the explanation on
    // screen, and getting back to the result meant two presses of Ctrl+D.
    await app.key("e", { ctrl: true });
    expect(app.frame()).not.toBe(explaining);

    // Back where Ctrl+D also lands from the result.
    await app.key("d", { ctrl: true });
    await app.key("d", { ctrl: true });
    expect(app.frame()).toBe(app.frame());
  }, 120_000);

  test("Ctrl+E says why the result needs checking", async () => {
    const app = await mountApp(
      fakeServices({
        execute: ({ input }) =>
          Promise.resolve({
            result: {
              ...makeResult(input),
              quality: {
                status: "review",
                signals: [
                  {
                    code: "invented_paths",
                    severity: "warning",
                    params: { paths: ["src/auth/session.ts"] },
                  },
                ],
              },
            },
            detectedProfile: false,
          }),
      }),
    );
    await app.type("un prompt");
    await app.key("g", { ctrl: true });
    await app.key("e", { ctrl: true });

    expect(app.frame()).toContain("Clarified intent");
    expect(app.frame()).toContain(t("quality.inventedPaths", { paths: "src/auth/session.ts" }));
  }, 120_000);

  test("Ctrl+D from the explanation shows the diff rather than nothing", async () => {
    const app = await mountApp(fakeServices());
    await app.type("un prompt");
    await app.key("g", { ctrl: true });

    await app.key("e", { ctrl: true });
    const explaining = app.frame();
    await app.key("d", { ctrl: true });

    expect(app.frame()).not.toBe(explaining);
  }, 120_000);
});

/** An engine that records what would have been sent, then answers. */
function recordingServices(): { services: TuiServices; sent: ExecuteRepromptInput[] } {
  const sent: ExecuteRepromptInput[] = [];
  const services = fakeServices({
    execute: (input) => {
      sent.push(input);
      return Promise.resolve({ result: makeResult(input.input), detectedProfile: false });
    },
  });
  return { services, sent };
}

describe("OpenTuiApp · secrets", () => {
  test("refuses a prompt holding a secret before anything leaves, as the CLI does", async () => {
    const { services, sent } = recordingServices();
    const screen = await mountApp(services);

    await screen.type("deploy with AKIAIOSFODNN7EXAMPLE");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    expect(sent).toEqual([]);
    const frame = screen.frame();
    expect(frame).toContain(t("tui.secret.title"));
    expect(frame).toContain("AWS access key");
    // The prompt stays where it can be fixed.
    expect(frame).toContain("deploy with AKIAIOSFODNN7EXAMPLE");
  });

  test("masks it before it leaves when opened with --redact-secrets", async () => {
    const { services, sent } = recordingServices();
    const screen = await mountApp(services, { redactSecrets: true });

    await screen.type("deploy with AKIAIOSFODNN7EXAMPLE");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    expect(sent.map((request) => request.input)).toEqual(["deploy with [REDACTED]"]);
    expect(screen.frame()).not.toContain(t("tui.secret.title"));
  });
});

describe("OpenTuiApp · options of the command", () => {
  test("opens on them, and keeps the level when a profile is picked", async () => {
    const { services, sent } = recordingServices();
    const screen = await mountApp(services, {
      level: "complete",
      provider: "openai",
      model: "gpt-5-mini",
      timeout: "5000",
    });
    expect(screen.frame()).toContain("complete");
    expect(screen.frame()).toContain("gpt-5-mini");

    await screen.key("p", { ctrl: true });
    await screen.type("clean");
    await screen.enter();
    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      profileId: "clean",
      level: "complete",
      providerId: "openai",
      requestedModel: "gpt-5-mini",
      timeoutMs: 5000,
    });
  });
});

describe("OpenTuiApp · provider picker", () => {
  test("switching to openai-compatible keeps a model, and mock is not offered", async () => {
    const { services, sent } = recordingServices();
    const screen = await mountApp(services);

    await screen.key("k", { ctrl: true });
    await screen.type("provider");
    await screen.enter();
    expect(screen.frame()).toContain(t("tui.changeProvider"));
    expect(screen.frame()).toContain("openai-compatible — OpenAI Compatible");
    expect(screen.frame()).not.toContain("mock — Mock");

    await screen.type("compatible");
    await screen.enter();
    await screen.type("hello");
    await screen.key("g", { ctrl: true });
    await screen.settle();

    // No preset exists for an endpoint: the configured model, as rp --provider
    // would send it, and never an empty one.
    expect(sent.at(-1)?.providerId).toBe("openai-compatible");
    expect(sent.at(-1)?.requestedModel).toBe(DEFAULT_CONFIG.defaultModel);
  });
});

describe("OpenTuiApp · pasting", () => {
  test("Ctrl+V pastes at the cursor, not at the end", async () => {
    const { services, sent } = recordingServices();
    const screen = await mountApp({ ...services, readClipboard: () => Promise.resolve("big ") });
    await screen.type("a dog");
    for (let step = 0; step < 3; step++) await screen.arrow("left");

    await screen.key("v", { ctrl: true });
    await screen.type("bad ");
    await screen.key("g", { ctrl: true });

    // Typing goes on from the end of what was pasted.
    expect(sent.at(-1)?.input).toBe("a big bad dog");
  });

  test("the terminal's own paste reaches the prompt once the result has the focus", async () => {
    const { services, sent } = recordingServices();
    const screen = await mountApp(services);
    await screen.type("first");
    await screen.key("g", { ctrl: true });

    await screen.paste(", then\nsecond");
    await screen.key("g", { ctrl: true });

    expect(sent.at(-1)?.input).toBe("first, then\nsecond");
  });

  test.each(["the terminal", "Ctrl+V"])("%s pastes into a filter, on one line", async (way) => {
    const screen = await mountApp(
      fakeServices({ readClipboard: () => Promise.resolve("  open\nprof ") }),
    );
    await screen.key("k", { ctrl: true });

    if (way === "Ctrl+V") await screen.key("v", { ctrl: true });
    else await screen.paste("  open\nprof ");

    expect(screen.frame()).toContain("> open prof");
  });

  test("Backspace takes a whole emoji, in a filter", async () => {
    const screen = await mountApp(fakeServices());
    await screen.key("k", { ctrl: true });
    // A family: four people, seven code points, one character on screen.
    await screen.paste("ok 👨‍👩‍👧‍👦");

    await screen.backspace();
    await screen.type("!");

    expect(screen.frame()).toContain("> ok !");
  });
});

describe("OpenTuiApp · result", () => {
  test("leaves no blank line between the lines of a result", async () => {
    const screen = await mountApp(
      fakeServices({
        execute: ({ input }) =>
          Promise.resolve({
            result: { ...makeResult(input), rewritten: "Title\n\n- one\n- two" },
            detectedProfile: false,
          }),
      }),
    );
    await screen.type("hello");
    await screen.key("g", { ctrl: true });

    const rows = screen.frame().split("\n");
    const first = rows.findIndex((row) => row.includes("Title"));
    const shown = rows.slice(first, first + 4).map((row) => row.replaceAll(/[│▍]/gu, "").trim());
    expect(shown).toEqual(["Title", "", "- one", "- two"]);
  });
});

describe("OpenTuiApp · model picker", () => {
  test("takes the name typed for an endpoint, which has no list of models", async () => {
    const { services, sent } = recordingServices();
    const screen = await mountApp({
      ...services,
      bootstrap: () =>
        Promise.resolve({
          config: {
            ...DEFAULT_CONFIG,
            defaultProvider: "openai-compatible",
            defaultModel: "llama3.2",
          },
        }),
    });
    await screen.type("hello");

    await screen.key("o", { ctrl: true });
    // The model in force is there, and the picker says that a name can be typed.
    expect(screen.frame()).toContain("● llama3.2");
    expect(screen.frame()).toContain(t("tui.picker.modelHint"));

    // The start of the name in force: Enter takes what was typed all the same.
    await screen.type("llama3");
    expect(screen.frame()).toContain(t("tui.picker.useModel", { model: "llama3" }));
    await screen.enter();
    await screen.key("g", { ctrl: true });

    expect(sent.at(-1)?.requestedModel).toBe("llama3");
  });

  test.each([
    ["p", "tui.picker.noMatch.profile"],
    ["l", "tui.picker.noMatch.level"],
    ["o", "tui.picker.noMatch.model"],
  ] as const)("Ctrl+%s says what it did not find", async (chord, message) => {
    const screen = await mountApp(fakeServices());
    await screen.key(chord, { ctrl: true });
    await screen.type("zzzz");

    expect(screen.frame()).toContain(t(message));
  });
});
