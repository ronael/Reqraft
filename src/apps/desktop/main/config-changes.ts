import { ConfigSchema, type Config } from "@/config/schema.js";
import { finishBeforeQuit } from "./quit.js";

/** Changes the settings file; an edit that returns what it received writes nothing. */
export type ChangeConfig = (
  edit: (current: Config) => Partial<Config>,
) => Promise<{ before: Config; after: Config }>;

let last: Promise<unknown> = Promise.resolve();

/**
 * Changes the settings file one change at a time.
 *
 * Each reads the file, then writes it back whole. Two started together read
 * the same text, and the last to finish erased the other: a field saves itself
 * when it is left, and the click that leaves it may change a setting too.
 *
 * `load` reads the person's own configuration, as `rp config set` does: the one
 * that applies here may hold a project's values, which have no business in a
 * permanent file.
 */
export function configChanges(file: {
  load: () => Promise<Config>;
  save: (config: Config) => Promise<void>;
}): ChangeConfig {
  return (edit) => {
    const turn = last.then(async () => {
      const before = await file.load();
      const edited = edit(before);
      if (edited === before) return { before, after: before };
      const after = ConfigSchema.parse(edited);
      await file.save(after);
      return { before, after };
    });
    last = turn.catch(() => undefined);
    finishBeforeQuit(turn);
    return turn;
  };
}
