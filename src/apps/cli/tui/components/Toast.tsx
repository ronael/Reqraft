/* @jsxImportSource @opentui/react */
import React from "react";
import { theme } from "@/apps/cli/tui/theme/index.js";

export type ToastTone = "success" | "neutral" | "error";

export interface ToastProps {
  message: string;
  tone?: ToastTone;
  terminalWidth: number;
}

/** The border and the padding, on both sides. */
const CHROME_COLUMNS = 4;

/**
 * Transient feedback.
 *
 * Rendered as a floating line over the transcript so an action like "copied"
 * is confirmed without changing context or opening a modal. The tone maps to
 * the same semantic colours as everywhere else — no literal hex here.
 *
 * The width is given rather than left to the message: an absolute box measures
 * its text on one row, then cuts it at the edge of the terminal. A failure
 * names a file, and a path cut in half helps nobody.
 */
export function Toast({
  message,
  tone = "neutral",
  terminalWidth,
}: Readonly<ToastProps>): React.ReactNode {
  const { color } = theme.tokens;
  const colors = {
    success: { border: color.success, text: color.success },
    neutral: { border: color.border, text: color.text },
    error: { border: color.error, text: color.error },
  }[tone];
  return (
    <box
      style={{
        position: "absolute",
        alignSelf: "center",
        bottom: 2,
        width: Math.min(message.length + CHROME_COLUMNS, terminalWidth - 2),
        border: true,
        borderStyle: "single",
        borderColor: colors.border,
        paddingLeft: 1,
        paddingRight: 1,
        backgroundColor: color.surfaceRaised,
        zIndex: 30,
      }}
    >
      <text fg={colors.text}>{message}</text>
    </box>
  );
}
