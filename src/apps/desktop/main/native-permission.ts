import type { SystemPermissionPane } from "@/apps/desktop/shared/ipc-contract.js";

/**
 * The macOS permission behind a failed native call, or null for any other
 * cause.
 *
 * osascript reports a missing Accessibility grant as error 1002 ("not allowed
 * to send keystrokes") or -25211 ("not allowed assistive access"), and a
 * refused Automation of System Events as -1743 ("Not authorized to send Apple
 * events"). They are two settings in two panes: sending someone to the wrong
 * one leads nowhere.
 *
 * Only the code that ends the message counts. The words are in the language of
 * the system, and the rest can hold any number, such as a process id.
 */
export function permissionOf(error: unknown): SystemPermissionPane | null {
  const message = error instanceof Error ? error.message : String(error);
  switch (/\((-?\d+)\)$/.exec(message)?.[1]) {
    case "1002":
    case "-25211":
      return "accessibility";
    case "-1743":
      return "automation";
    default:
      return null;
  }
}

/**
 * The field an outcome carries so the capsule can offer the right pane:
 * present only when a permission is the cause, never guessed otherwise.
 */
export function permissionField(error: unknown): { permission?: SystemPermissionPane } {
  const permission = permissionOf(error);
  return permission === null ? {} : { permission };
}
