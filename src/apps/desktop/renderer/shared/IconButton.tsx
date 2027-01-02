import type { ReactNode } from "react";

interface IconButtonProps {
  /** Read by screen readers and shown as the native tooltip. */
  label: string;
  tone?: "neutral" | "danger";
  active?: boolean;
  disabled?: boolean;
  onClick(): void;
  children: ReactNode;
}

/**
 * A square action button carrying an icon.
 *
 * The label is never dropped, only moved: five labelled buttons per row left
 * the description wrapping in a 170px column, so the wording moves to
 * `aria-label` and `title` — visible on hover, and the only thing a screen
 * reader ever had.
 */
export function IconButton({
  label,
  tone = "neutral",
  active = false,
  disabled = false,
  onClick,
  children,
}: Readonly<IconButtonProps>): React.JSX.Element {
  const classes = ["icon-button"];
  if (tone === "danger") classes.push("icon-button-danger");
  if (active) classes.push("icon-button-active");

  return (
    <button
      type="button"
      className={classes.join(" ")}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
