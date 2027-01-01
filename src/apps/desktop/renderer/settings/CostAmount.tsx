interface CostAmountProps {
  /** Nobody can tell when it is undefined: « unknown cost », quieter. */
  dollars: number | undefined;
  write(dollars: number | undefined): string;
}

/** What something cost, at the end of its row. */
export function CostAmount({ dollars, write }: Readonly<CostAmountProps>): React.JSX.Element {
  const className = dollars === undefined ? "costs-amount costs-amount-unknown" : "costs-amount";
  return <span className={className}>{write(dollars)}</span>;
}
