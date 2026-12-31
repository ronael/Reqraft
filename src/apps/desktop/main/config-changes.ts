import { ConfigSchema, type Config } from "@/config/schema.js";

/** Changes the settings file; an edit that returns what it received writes nothing. */
export type ChangeConfig = (
  edit: (current: Config) => Partial<Config>,
) => Promise<{ before: Config; after: Config }>;

let last: Promise<unknown> = Promise.resolve();
let underWay = 0;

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
    underWay += 1;
    const turn = last
      .then(async () => {
        const before = await file.load();
        const edited = edit(before);
        if (edited === before) return { before, after: before };
        const after = ConfigSchema.parse(edited);
        await file.save(after);
        return { before, after };
      })
      .finally(() => {
        underWay -= 1;
      });
    last = turn.catch(() => undefined);
    return turn;
  };
}

/** A disk that does not answer must not keep the application open. */
const QUIT_LIMIT_MS = 2000;

/**
 * Lets the changes under way reach the file before the application leaves.
 *
 * Quitting closes the windows, and the field being typed in saves itself then:
 * the process ended before its value was written.
 */
export function finishChangesBeforeQuit(
  app: Pick<NodeJS.EventEmitter, "on"> & { readonly quit: () => void },
): void {
  let held = false;
  app.on("will-quit", (event: Electron.Event) => {
    if (held || underWay === 0) return;
    held = true;
    event.preventDefault();
    const limit = new Promise((resolve) => {
      setTimeout(resolve, QUIT_LIMIT_MS);
    });
    void Promise.race([last, limit]).then(() => {
      app.quit();
    });
  });
}
