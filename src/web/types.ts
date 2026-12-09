/** What a sheet's inputs hold when an action runs: numbers (clamped to min/max) or text. */
export type SheetValues = Record<string, number | string | null>;

export interface SheetInput {
  key: string;
  label?: string;
  /** Default number. */
  type?: "number" | "text";
  value?: number | string;
  min?: number;
  max?: number;
  /** −, + and All (when max is set) buttons; the input takes a full line. */
  stepper?: boolean;
}

export interface SheetAction {
  label: string;
  cta?: boolean;
  /** The button is off until this is true. */
  ready?: (values: SheetValues) => unknown;
  /** The sheet closes when this ends; it stays open if it throws. */
  run: (values: SheetValues) => unknown;
}

/** `ctx.ui.sheet(...)`: a panel over the page. */
export interface SheetOptions {
  title: string;
  /** A line under the title. */
  text?: string;
  /** Loads HTML to show (e.g. a note): { html, css }. When it fails, the fields are shown instead. */
  page?: () => Promise<{ html?: string | null; css?: string } | null> | { html?: string | null; css?: string } | null;
  /** [label, value] lines; empty values are skipped. */
  fields?: [string, unknown][];
  /** With a page, only these fields are shown, on one line. */
  pageFields?: string[];
  inputs?: SheetInput[];
  actions?: SheetAction[];
  /** Small lines under the buttons. */
  notes?: (string | null | undefined | false)[];
}
