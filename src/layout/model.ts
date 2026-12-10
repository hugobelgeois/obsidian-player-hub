/**
 * Visual tab layouts: what a tab shows on the phone, as parts made of elements (edited in the
 * layout editor, drawn by src/web/layout/render.ts). Shared by Obsidian and the phone.
 */

import type { SwitchButton } from "../scripts/api";

/**
 * A part or element shown only while the DM turns it on (DM view → Session). Scripts read the
 * switch as `hub.values[key]`: actions use it to check what players may do.
 */
/** Looks of a text set with the editor's format bar (inline styles on the phone). */
export interface TextFormat {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  /** A CSS size: "0.85em", "1.25em", "18px". */
  size?: string;
  /** A CSS color: "#d04040". */
  color?: string;
  align?: "left" | "center" | "right";
}

/** A column of a Table element. */
export interface TableColumn {
  /** Its header. */
  name: string;
  /** The name it reads in each row (rows of objects); empty: the header. Rows of values go by position. */
  key?: string;
  format?: TextFormat;
}

/** A table's columns (from `headers` for tables made before columns). */
export function tableColumns(e: { cols?: TableColumn[]; headers?: string }): TableColumn[] {
  return e.cols ?? (e.headers ?? "").split(",").map((x) => x.trim()).filter(Boolean).map((name) => ({ name }));
}

/** A format as CSS declarations (empty: none). */
export function formatCss(f: TextFormat | undefined): string {
  if (!f) return "";
  const out: string[] = [];
  if (f.bold) out.push("font-weight:700");
  if (f.italic) out.push("font-style:italic");
  const lines = [f.underline && "underline", f.strike && "line-through"].filter(Boolean);
  if (lines.length) out.push(`text-decoration:${lines.join(" ")}`);
  if (f.size && /^[\d.]+(em|rem|px|%)$/.test(f.size)) out.push(`font-size:${f.size}`);
  if (f.color && /^(#[0-9a-f]{3,8}|var\(--[\w-]+\)|[a-z]+)$/i.test(f.color)) out.push(`color:${f.color}`);
  if (f.align) out.push(`text-align:${f.align}`);
  return out.join(";");
}

export interface DmSwitch {
  key: string;
  /** In the DM view (default: the part's or element's name). */
  label?: string;
  desc?: string;
  /** Buttons next to the switch in the DM view, each running an action as the DM. */
  buttons?: SwitchButton[];
  /** While it is on, the DM also picks notes (e.g. the open merchants): `hub.values[notes.key]` is their paths. */
  notes?: {
    key: string;
    label?: string;
    /** Only notes with a code block of this language. */
    block?: string;
    /** Only notes in this folder. */
    folder?: string;
    /** Shown on each ticked note; the action gets `{ note: path }`. */
    buttons?: SwitchButton[];
  };
}

export type ElementType =
  | "group"
  | "row"
  | "grid"
  | "collapse"
  | "tabs"
  | "list"
  | "text"
  | "field"
  | "table"
  | "bar"
  | "image"
  | "icon"
  | "button"
  | "note"
  | "script";

/**
 * One element. Expressions (`path`, `when`, `filter`, `{…}` in texts) are JavaScript read with the
 * part's data: a statblock field by its name ("hp", "stats[0]"), `data` (the whole source), and in a
 * list `item` (the entry), `parent` (the entry of the list around it) and `index`.
 */
export interface LayoutElement {
  id: string;
  type: ElementType;
  /** Title (group, collapse, a tab of tabs), label (field, button), or text with {expressions} (text). */
  label?: string;
  /** Expression of the element's value. */
  path?: string;
  children?: LayoutElement[];
  /** Shown only when this expression is true. */
  when?: string;
  /** Looks: card, title, muted, big, bold, accent, small, right, center, tag, end, wide, h1-h3, or the part's own classes (its CSS). May hold {expressions}. */
  style?: string;
  /** Field: players can change it (a statblock field is written back into the note). */
  editable?: boolean;
  /** Text, field, button: bold, italic, size, color… (the editor's format bar). */
  format?: TextFormat;
  /** Run once the element is drawn, with ctx.el, ctx.value, ctx.item, ctx.tap(fn), ctx.drag(data), ctx.drop({ accept, drop })… */
  script?: string;
  /** Script element: a .js file of the vault instead of `script`. */
  file?: string;
  /** Field: inline (label: value), stacked (label above), value (value only). */
  display?: string;
  /** Field, table: shown when there is no value. */
  fallback?: string;
  /** List: keep the entries for which this is true. */
  filter?: string;
  /** List: tabs by this expression of each entry. */
  tabsBy?: string;
  /** List: the order of those tabs (an expression giving names). */
  tabOrder?: string;
  /** List: an "All" tab first. */
  tabAll?: boolean;
  /** List: text at the right of its tabs (`tab` is the open one, null for All). */
  tabInfo?: string;
  /** List: text when it has no entries. */
  empty?: string;
  /** List: lines (separated rows), grid, or stack. */
  layout?: string;
  /** Grid (or a list as grid): number of columns; none = as many as fit. */
  columns?: number;
  /** Table: column headers, comma separated (older tables; `cols` replaces it once edited). */
  headers?: string;
  /** Table: its columns, in order. */
  cols?: TableColumn[];
  /** Table: looks of the header row, or no header row. */
  headerFormat?: TextFormat;
  hideHeader?: boolean;
  /** Bar: expression of the maximum. */
  max?: string;
  /** Collapse: open at first. */
  open?: boolean;
  /** Note: hide statblocks in the tab's text. */
  hideStatblocks?: boolean;
  /** Note: show only this piece of the tab's text ("table:1", "callout:2"… see vault/pieces.ts). */
  piece?: string;
  /** Note with a piece: the piece rendered, put in by the server for the phone (not saved). */
  html?: string;
  /** Shown only while the DM turns it on (under the switch of the part or element around it). */
  dmSwitch?: DmSwitch;
}

export type SourceKind = "none" | "block" | "action";

export interface LayoutPart {
  id: string;
  name: string;
  /** What its elements read: nothing, a YAML code block of the tab, or what an action returns. */
  source?: SourceKind;
  /** Source "block": the code block's language (default "statblock"). */
  block?: string;
  /** Source "action": the action's name and its arguments (JSON). */
  action?: string;
  args?: string;
  /** Source "block": a Fantasy Statblocks layout whose fields the editor offers (optional). */
  statblock?: string;
  /** Shown only on the player's own note. */
  ownOnly?: boolean;
  /** Shown only when this expression is true. */
  when?: string;
  /** Shown only while the DM turns it on. */
  dmSwitch?: DmSwitch;
  /** Run first: what it returns is `ctx.part` for the elements' scripts (helpers, actions…). */
  setup?: string;
  /** CSS for the part's own classes. */
  css?: string;
  elements: LayoutElement[];
  /** What it is a copy of (an example): "Reset" uses it. */
  origin?: string;
}

/** What a tab shows on the phone, top to bottom. */
export interface TabLayout {
  parts: LayoutPart[];
}

export const newId = () => Math.random().toString(36).slice(2, 10);

/** What the editor knows of each element type. */
export const ELEMENT_TYPES: Record<ElementType, { name: string; icon: string; container: boolean; desc: string }> = {
  group: { name: "Group", icon: "box", container: true, desc: "Elements stacked, with an optional title (style card for a card)." },
  row: { name: "Row", icon: "columns-3", container: true, desc: "Elements side by side." },
  grid: { name: "Grid", icon: "layout-grid", container: true, desc: "Elements in columns." },
  collapse: { name: "Collapse", icon: "chevrons-down-up", container: true, desc: "A title that opens to show its elements." },
  tabs: { name: "Tabs", icon: "panel-top", container: true, desc: "Each element inside is a tab (its title is the tab's name)." },
  list: { name: "List", icon: "list", container: true, desc: "Its elements repeated for each entry of a list (item = the entry)." },
  text: { name: "Text", icon: "type", container: false, desc: "Text, with {expressions}." },
  field: { name: "Field", icon: "text-cursor-input", container: false, desc: "A value with its label; may be editable." },
  table: { name: "Table", icon: "table", container: false, desc: "A list of values (or of rows) under headers." },
  bar: { name: "Bar", icon: "gauge", container: false, desc: "A value out of a maximum." },
  image: { name: "Image", icon: "image", container: false, desc: "An image of the vault (a file name or link)." },
  icon: { name: "Icon", icon: "smile", container: false, desc: "SVG markup (e.g. an item's type icon)." },
  button: { name: "Button", icon: "mouse-pointer-click", container: false, desc: "A button; its script says what a tap does (ctx.tap)." },
  note: { name: "Note text", icon: "file-text", container: false, desc: "The tab's text, as in the vault." },
  script: { name: "Script", icon: "code", container: false, desc: "Drawn by its script (ctx.el, ctx.h…)." },
};

export function newElement(type: ElementType, o: Partial<LayoutElement> = {}): LayoutElement {
  const e: LayoutElement = { id: newId(), type, ...o };
  if (ELEMENT_TYPES[type].container && !e.children) e.children = [];
  if (type === "list" && e.tabAll === undefined) e.tabAll = true;
  return e;
}

export function newPart(name = "New part", o: Partial<LayoutPart> = {}): LayoutPart {
  return { id: newId(), name, source: "none", elements: [], ...o };
}

/** Every element of a tree, depth first. */
export function* allElements(list: LayoutElement[]): Generator<LayoutElement> {
  for (const e of list) {
    yield e;
    if (e.children) yield* allElements(e.children);
  }
}

/** A copy with new ids (to paste or reuse it elsewhere). */
export function cloneElement(e: LayoutElement): LayoutElement {
  return { ...structuredClone(e), id: newId(), children: e.children?.map(cloneElement) };
}

export function clonePart(p: LayoutPart): LayoutPart {
  return { ...structuredClone(p), id: newId(), elements: p.elements.map(cloneElement) };
}

/** The list holding an element, and its position. */
export function findParent(list: LayoutElement[], id: string): { list: LayoutElement[]; index: number } | null {
  const i = list.findIndex((e) => e.id === id);
  if (i >= 0) return { list, index: i };
  for (const e of list) {
    if (!e.children) continue;
    const r = findParent(e.children, id);
    if (r) return r;
  }
  return null;
}

/** A path made only of names and indexes ("hp", "stats[1]", "a.b"), as keys; null for any other expression. */
export function pathKeys(path: string): (string | number)[] | null {
  const p = path.trim();
  if (!/^[\p{L}_$][\p{L}\p{N}_$]*(\.[\p{L}_$][\p{L}\p{N}_$]*|\[\d+\])*$/u.test(p)) return null;
  const keys: (string | number)[] = [];
  for (const m of p.matchAll(/([\p{L}_$][\p{L}\p{N}_$]*)|\[(\d+)\]/gu)) keys.push(m[1] !== undefined ? m[1] : Number(m[2]));
  return keys;
}
