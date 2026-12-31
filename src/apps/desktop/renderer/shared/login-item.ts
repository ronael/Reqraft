import type { LoginItemState } from "@/apps/desktop/shared/ipc-contract.js";

/**
 * Why the system did not do what it was asked, or `null` when it did.
 *
 * Read in the state it gives afterwards: a refusal raises no error. Electron
 * writes it to its log, and the registration simply has not changed.
 */
export function loginItemProblem(
  state: LoginItemState,
  asked: boolean,
): "approval" | "refused" | null {
  if (!state.available || state.managedBy !== "app" || state.enabled === asked) return null;
  return state.needsApproval ? "approval" : "refused";
}
