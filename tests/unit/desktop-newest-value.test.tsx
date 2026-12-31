// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useNewestValue } from "@/apps/desktop/renderer/shared/useNewestValue.js";

/** A reading whose answer comes when the test says so. */
function reading() {
  const settle: { answer?: (value: string) => void; fail?: (cause: Error) => void } = {};
  const promise = new Promise<string>((resolve, reject) => {
    settle.answer = resolve;
    settle.fail = reject;
  });
  return {
    promise,
    answer: (value: string) => {
      settle.answer?.(value);
    },
    fail: () => {
      settle.fail?.(new Error("unreadable"));
    },
  };
}

function open() {
  const { result } = renderHook(() => useNewestValue("nothing"));
  /** Asks for a reading, and gives what became of it. */
  const read = (question: Promise<string>): Promise<string> => {
    let outcome: Promise<string> = Promise.resolve("");
    act(() => {
      outcome = result.current.showRead(question).then(
        (isNewest) => (isNewest ? "shown" : "dropped"),
        () => "failed",
      );
    });
    return outcome;
  };
  const save = (value: string): void => {
    act(() => {
      result.current.showSaved(value);
    });
  };
  return { read, save, shown: () => result.current.value };
}

afterEach(cleanup);

describe("what is saved here and changed elsewhere", () => {
  it("shows what is read, then what is saved, then what is read again", async () => {
    const window = open();

    await act(async () => {
      expect(await window.read(Promise.resolve("read"))).toBe("shown");
    });
    expect(window.shown()).toBe("read");
    window.save("saved");
    expect(window.shown()).toBe("saved");
    await act(async () => {
      expect(await window.read(Promise.resolve("read again"))).toBe("shown");
    });
    expect(window.shown()).toBe("read again");
  });

  it("drops an answer asked for before something was saved", async () => {
    const window = open();
    const slow = reading();
    const outcome = window.read(slow.promise);
    window.save("saved");

    await act(async () => {
      slow.answer("before the change");
      expect(await outcome).toBe("dropped");
    });

    expect(window.shown()).toBe("saved");
  });

  it("drops the answer of a reading when a later one came first", async () => {
    const window = open();
    const slow = reading();
    const outcome = window.read(slow.promise);
    await act(async () => {
      await window.read(Promise.resolve("later"));
    });

    await act(async () => {
      slow.answer("earlier");
      expect(await outcome).toBe("dropped");
    });

    expect(window.shown()).toBe("later");
  });

  it("shows two answers that come in the order of their questions", async () => {
    const window = open();
    const [first, second] = [reading(), reading()];
    const outcomes = [window.read(first.promise), window.read(second.promise)];

    await act(async () => {
      first.answer("first");
      expect(await outcomes[0]).toBe("shown");
    });
    expect(window.shown()).toBe("first");
    await act(async () => {
      second.answer("second");
      expect(await outcomes[1]).toBe("shown");
    });
    expect(window.shown()).toBe("second");
  });

  it("reports a failure, but not one that something newer has made pointless", async () => {
    const window = open();
    const [early, late] = [reading(), reading()];
    const outcome = window.read(early.promise);
    window.save("saved");
    const lastOutcome = window.read(late.promise);

    await act(async () => {
      early.fail();
      late.fail();
      expect(await outcome).toBe("dropped");
      expect(await lastOutcome).toBe("failed");
    });

    expect(window.shown()).toBe("saved");
  });
});
