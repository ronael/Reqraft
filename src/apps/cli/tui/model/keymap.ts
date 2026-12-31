import {
  COMMANDS,
  type CommandContext,
  type CommandDefinition,
  type CommandId,
  type KeyChord,
} from "./commands.js";

/**
 * Keyboard routing.
 *
 * One function decides what a key means, by layer, in a fixed order:
 *
 *   overlay open   -> overlay commands only
 *   editor focused -> global chords, then the editor keeps the key as text
 *   otherwise      -> global chords
 *
 * The rule that matters: a key that resolves to a command is never also
 * delivered to the editor. `routeKey` returns either a command or `insert`,
 * never both, so a shortcut cannot end up typed into the prompt.
 */

export interface KeyPress {
  ctrl: boolean;
  /** Key name: a letter, `escape`, `tab`, `shift+tab`. */
  name: string;
  /**
   * The character the key actually produced, when it produced one.
   *
   * `name` is the *key*, not its output: shift+s is named "s", and the space
   * bar is named "space". Routing text by name therefore lower-cased every
   * capital and dropped every space — invisible in a filter, wrong in a form.
   */
  text?: string;
}

export interface RoutingContext extends CommandContext {
  editorFocused: boolean;
}

export type OverlayRoute =
  | { kind: "overlay-nav"; dir: 1 | -1 }
  | { kind: "overlay-tab"; dir: 1 | -1 }
  | { kind: "overlay-adjust"; dir: 1 | -1 }
  | { kind: "overlay-select" }
  | { kind: "overlay-backspace" }
  | { kind: "overlay-type"; text: string };

export type KeyRoute =
  | { kind: "command"; id: CommandId }
  /** The key belongs to the focused editor as literal input. */
  | { kind: "insert" }
  /** Move the overlay highlight (up/down). */
  | { kind: "overlay-nav"; dir: 1 | -1 }
  /**
   * Move between the fields of an overlay that has several (Tab / Shift+Tab).
   * A list overlay has nothing to move between and ignores it.
   */
  | { kind: "overlay-tab"; dir: 1 | -1 }
  /**
   * Change the value of the focused field (left / right). A list has no value
   * to adjust and ignores it; the form uses it for its choice fields.
   */
  | { kind: "overlay-adjust"; dir: 1 | -1 }
  /** Confirm the highlighted overlay row. */
  | { kind: "overlay-select" }
  /** Edit the palette query (backspace or a printable character). */
  | { kind: "overlay-backspace" }
  | { kind: "overlay-type"; text: string }
  /** Nothing claims the key. */
  | { kind: "ignored" };

function matches(chord: KeyChord, key: KeyPress): boolean {
  return chord.ctrl === key.ctrl && chord.name === key.name;
}

function find(
  key: KeyPress,
  context: RoutingContext,
  scopes: readonly CommandDefinition["scope"][],
): CommandDefinition | undefined {
  return COMMANDS.find(
    (command) =>
      scopes.includes(command.scope) &&
      command.isAvailable(context) &&
      command.chords.some((chord) => matches(chord, key)),
  );
}

/**
 * Keys an open overlay claims, by name.
 *
 * A table rather than a chain of ifs: every entry is one key with one meaning,
 * and the set is what the overlays advertise. Arrow keys carry two meanings —
 * up/down walk a list, left/right adjust a value — because a list has nothing
 * to adjust and a form has nothing to walk, so neither ever sees the other's.
 *
 * Tab is here rather than left to the `editor`-scoped `focus-next`, which must
 * not fire while an overlay owns the keyboard. The textarea does not consume
 * Tab, so a form can use it even from its multiline field.
 */
const OVERLAY_KEY_ROUTES: Readonly<Record<string, KeyRoute>> = {
  up: { kind: "overlay-nav", dir: -1 },
  down: { kind: "overlay-nav", dir: 1 },
  left: { kind: "overlay-adjust", dir: -1 },
  right: { kind: "overlay-adjust", dir: 1 },
  tab: { kind: "overlay-tab", dir: 1 },
  "shift+tab": { kind: "overlay-tab", dir: -1 },
  return: { kind: "overlay-select" },
  backspace: { kind: "overlay-backspace" },
};

function routeOverlayKey(key: KeyPress, context: RoutingContext): KeyRoute {
  const command = find(key, context, ["overlay"]);
  if (command) return { kind: "command", id: command.id };
  // Pasting is typing: the field or the filter in front takes it.
  if (key.ctrl && key.name === "v") return { kind: "command", id: "paste" };
  if (key.ctrl) return { kind: "ignored" };

  const named = OVERLAY_KEY_ROUTES[key.name];
  if (named) return named;

  // `text` rather than `name`: the key named "s" produces "S" when shifted, and
  // the space bar is named rather than reported as a character.
  if (key.text !== undefined) return { kind: "overlay-type", text: key.text };

  // An overlay captures everything else: keys must not leak to the editor.
  return { kind: "ignored" };
}

function routeEditorKey(key: KeyPress, context: RoutingContext): KeyRoute {
  const editorCommand = find(key, context, ["editor"]);
  if (editorCommand) return { kind: "command", id: editorCommand.id };
  return context.editorFocused ? { kind: "insert" } : { kind: "ignored" };
}

export function routeKey(key: KeyPress, context: RoutingContext): KeyRoute {
  // Ctrl+C is the escape hatch and outranks every layer, overlays included.
  if (key.ctrl && key.name === "c") {
    return { kind: "command", id: context.isGenerating ? "cancel" : "exit" };
  }

  if (context.hasOverlay) {
    return routeOverlayKey(key, context);
  }

  const global = find(key, context, ["global"]);
  if (global) return { kind: "command", id: global.id };

  return routeEditorKey(key, context);
}
