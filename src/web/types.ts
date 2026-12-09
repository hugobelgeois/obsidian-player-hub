export interface SheetAction {
  label: string;
  cta?: boolean;
  /** Uses the quantity picker. */
  withQty?: boolean;
  run: (qty: number) => Promise<void>;
}

export interface MoneyTarget {
  label: string;
  note?: string;
  run: (amount: string) => Promise<void>;
}
