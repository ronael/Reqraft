import { useCallback, useRef, useState } from "react";

export interface NewestValue<T> {
  readonly value: T;
  /** Shows what was just saved, or what the main process announces. */
  readonly showSaved: (next: T) => void;
  /** Shows what is read. `false` when something newer was on screen already. */
  readonly showRead: (reading: Promise<T>) => Promise<boolean>;
}

/**
 * A value that this window is not alone to write: the command line, another
 * window or the system's settings change it too, and coming back reads it again.
 *
 * Answers do not always come in the order of the questions. What is saved
 * during a reading is newer than its answer, and so is what a later reading
 * brought: the late answer is dropped, be it a failure. Each value has its own
 * order: saving a setting does not make what is being read about the keys any
 * older.
 */
export function useNewestValue<T>(initial: T): NewestValue<T> {
  const [value, setValue] = useState<T>(initial);
  const asked = useRef(0);
  const shown = useRef(0);

  const showSaved = useCallback((next: T) => {
    asked.current += 1;
    shown.current = asked.current;
    setValue(next);
  }, []);

  const showRead = useCallback(async (reading: Promise<T>) => {
    asked.current += 1;
    const order = asked.current;
    try {
      const next = await reading;
      if (order < shown.current) return false;
      shown.current = order;
      setValue(next);
      return true;
    } catch (cause) {
      if (order < shown.current) return false;
      throw cause;
    }
  }, []);

  return { value, showSaved, showRead };
}
