import { beforeEach, describe, expect, it, vi } from "vitest";

/** What Electron's image keeps of its making: its side, its other sizes, its tint. */
class FakeImage {
  readonly representations: { scaleFactor: number; buffer: Buffer }[] = [];
  template = false;

  constructor(readonly side: number) {}

  resize({ width }: { width: number }): FakeImage {
    return new FakeImage(width);
  }

  toPNG(): Buffer {
    return Buffer.from(`${String(this.side)} px`);
  }

  addRepresentation(representation: { scaleFactor: number; buffer: Buffer }): void {
    this.representations.push(representation);
  }

  setTemplateImage(template: boolean): void {
    this.template = template;
  }
}

const getPrimaryDisplay = vi.hoisted(() => vi.fn());
vi.mock("electron", () => ({
  nativeImage: { createFromBuffer: () => new FakeImage(128) },
  screen: { getPrimaryDisplay },
}));
import { createTrayImage } from "@/apps/desktop/main/tray-image.js";
import type { TrayState } from "@/apps/desktop/main/tray-icon.js";

function imageFor(state: TrayState, platform: NodeJS.Platform): FakeImage {
  return createTrayImage(state, platform) as unknown as FakeImage;
}

beforeEach(() => {
  getPrimaryDisplay.mockReturnValue({ scaleFactor: 1 });
});

describe("native tray appearance", () => {
  it("uses macOS adaptive monochrome only at rest, including after a run", () => {
    const states = ["repos", "busy", "error", "repos"] as const;

    expect(states.map((state) => imageFor(state, "darwin").template)).toEqual([
      true,
      false,
      false,
      true,
    ]);
  });

  it.each(["win32", "linux"] as const)("retains colored icons on %s", (platform) => {
    for (const state of ["repos", "busy", "error"] as const) {
      expect(imageFor(state, platform).template).toBe(false);
    }
  });

  it("is drawn for both kinds of Mac screens", () => {
    const image = imageFor("repos", "darwin");

    expect(image.side).toBe(18);
    expect(image.representations).toEqual([{ scaleFactor: 2, buffer: Buffer.from("36 px") }]);
  });

  it.each([
    [1, 16],
    [1.25, 20],
    [1.5, 24],
    [2, 32],
  ])("is drawn for a Windows screen at scale %s", (scaleFactor, side) => {
    getPrimaryDisplay.mockReturnValue({ scaleFactor });

    expect(imageFor("repos", "win32").side).toBe(side);
  });
});
