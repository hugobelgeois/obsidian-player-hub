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

/** A line of a sheet's list. */
export interface SheetItem {
  label: string;
  /** Lines under the label. */
  text?: string;
  /** A title above the first line of each group (lines of a group follow each other). */
  group?: string;
  /** Faded, with a dashed border (something not owned, not available yet...). */
  dim?: boolean;
  /** Set in, as belonging to the line above. */
  indent?: boolean;
  /** Tapping the line; the sheet closes when this ends, and stays open if it throws. */
  run?: (values: SheetValues) => unknown;
}

/** A small button beside a sheet's title. */
export interface SheetIcon {
  /** SVG markup (or a character). */
  icon: string;
  /** What it does, for screen readers and as a tooltip. */
  label: string;
  /** A short mark after the icon (a count...). */
  badge?: string | number;
  /** The sheet closes when this ends (open another one to change what is shown). */
  run: (values: SheetValues) => unknown;
}

/** `ctx.ui.sheet(...)`: a panel over the page. */
export interface SheetOptions {
  title: string;
  /** Small buttons right of the title. */
  icons?: SheetIcon[];
  /** A line under the title. */
  text?: string;
  /** Loads HTML to show (e.g. a note): { html, css }. When it fails, the fields are shown instead. */
  page?: () => Promise<{ html?: string | null; css?: string } | null> | { html?: string | null; css?: string } | null;
  /** [label, value] lines; empty values are skipped. */
  fields?: [string, unknown][];
  /** With a page, only these fields are shown, on one line. */
  pageFields?: string[];
  /** Lines with an explanation, that can be tapped. */
  list?: SheetItem[];
  inputs?: SheetInput[];
  actions?: SheetAction[];
  /** Small lines under the buttons. */
  notes?: (string | null | undefined | false)[];
}
