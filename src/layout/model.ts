/**
 * Visual tab layouts: what a tab shows on the phone, as parts made of elements (edited in the
 * layout editor, drawn by src/web/layout/render.ts). Shared by Obsidian and the phone.
 */

import type { SwitchButton } from "../scripts/api";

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

/**
 * A part or element shown only while the DM turns it on (DM view → Session). Scripts read the
 * switch as `hub.values[key]`: actions use it to check what players may do.
 */
export interface DmSwitch {
  key: string;
  /** In the DM view (default: the part's or element's name). */
  label?: string;
  desc?: string;
  /** Buttons next to the switch in the DM view, each running an action as the DM. */
  buttons?: SwitchButton[];
  /**
   * Instead of on/off, the DM picks one of these (the first until they do): `hub.values[key]` is the
   * one picked. It hides nothing: the part or element is always sent.
   */
  choices?: string[];
  /** Instead of `choices`: the cells of a column of a note's table (`column` set), read when the note changes. */
  choicesFrom?: TableRef;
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
  | "script"
  | "input"
  | "page";

/**
 * Code blocks an element reads (its value; containers pass it down, lists list it):
 * - tab (default): the first ```lang block of the drawn tab;
 * - note: the first one in the whole note;
 * - notes: one per note holding one (that players may see), optionally under `folder`: a list;
 * - switch: those of the notes the DM picked for a session switch (`key`): a list.
 * Each is the block's YAML, or what the action `view` returns for it (given `{ block: { lang, note, source } }`).
 * A value of the YAML that is a [[link]] to a note holding a code block (the note's, the
 * #heading's, or the block whose `name` is the #part) becomes that block's fields, with
 * `$link` (the link as written: shown as the link). Followed once (not the linked block's links).
 * Entries of lists get `note` (the note's path) and `title` (its name) when they don't have them.
 */
export interface DataSource {
  /** The block's language; several, comma-separated: the first block of any of them (and a code block drawn in a note, when it is one of them). Empty for a table. */
  lang: string;
  /** table: the rows of a markdown table of a note (`table`), keyed by header. */
  from?: "tab" | "note" | "notes" | "switch" | "table";
  table?: TableRef;
  key?: string;
  folder?: string;
  view?: string;
}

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
  /** Expression of the element's value (read in what its parent passes down; with `source`, in the source's data). */
  path?: string;
  /** Where its data comes from instead of its parent: a code block of this tab, of the note, or of other notes. */
  source?: DataSource;
  children?: LayoutElement[];
  /** Shown only when this expression is true. */
  when?: string;
  /** Looks: card, title, muted, big, bold, accent, small, right, center, tag, end, wide, h1-h3, or the part's own classes (its CSS). May hold {expressions}. */
  style?: string;
  /** Field, bar: players can change it (a statblock field is written back into the note). */
  editable?: boolean;
  /** Field, bar: the statblock field written (default: its Value, when that is a field). */
  writes?: string;
  /** Bar: players change it only when this is true (e.g. !part.off('hp')). */
  editWhen?: string;
  /** Bar: its number ("12 / 20") after it (tapped to type another, when players can change it). */
  showValue?: boolean;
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
  /** List: lines (separated rows), grid, stack, or inline (side by side, as long as they fit). */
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
  /** Bar: expression of the maximum; input (number): of its largest value. */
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
  /** What tapping, holding… it does (see ElementAction). */
  actions?: ElementAction[];
  /** Hidden until an action shows it. */
  startHidden?: boolean;
  /** A global element (Settings → Parts): its id there. Linked: layouts hold the same object (see globals.ts). */
  global?: string;
  /** A global element's name in Settings → Parts. */
  globalName?: string;
  /**
   * A global element that draws code blocks in notes (Obsidian's reading view): their languages,
   * comma-separated ("inventory, bank, stash"). Drawn there as on the phone; a data source of
   * those languages reads the block drawn.
   */
  vaultBlocks?: string;
  /** Input: the name of the variable it fills (`input.<key>`; may hold {expressions}, and dots: "coins.{item}"). */
  key?: string;
  /** Input: a number, a text, or one of a list (a dropdown). */
  inputKind?: "number" | "slider" | "text" | "choice";
  /** Input (number, slider): shown only, its value following its starting value as the other Inputs change. */
  shownOnly?: boolean;
  /** Input (number): its smallest and largest values, expressions. */
  min?: string;
  /** Input (number): how much its − and + buttons change it (an expression; default 1). */
  step?: string;
  /** Input (choice): the list it picks from (an expression); each entry shows `choiceLabel` and gives `choiceValue` (item = the entry). */
  choices?: string;
  choiceLabel?: string;
  choiceValue?: string;
  /** Page: the action whose result ({ html, css }) it shows, and its arguments. */
  action?: string;
  params?: ActionParam[];
}

/** A variable of a menu: what whoever opens it gives (as a name in its elements' expressions). */
export interface MenuVar {
  name: string;
  /** What it is, for whoever fills it. */
  desc?: string;
}

/**
 * A menu: a panel over the page, made of elements like a part (Settings → Menus; the layout
 * editor). An action's "Open a menu" opens it, filling its variables; its Input elements fill
 * `input`, which its buttons' actions read (e.g. { amount: input.coins }).
 */
export interface MenuDef {
  id: string;
  name: string;
  /** Its title, with {expressions}. */
  title?: string;
  vars?: MenuVar[];
  elements: LayoutElement[];
}

/** One named argument of an action (or variable of a menu) and the expression giving it. */
export interface ActionParam {
  key: string;
  value: string;
}

export type TriggerKind = "tap" | "double" | "hold" | "hover" | "swipe-left" | "swipe-right" | "drag" | "change";
export type EffectKind = "none" | "show" | "hide" | "toggle" | "scroll" | "link" | "action" | "part" | "menu" | "close" | "message";

export const TRIGGERS: Record<TriggerKind, string> = {
  tap: "Tap",
  double: "Double tap",
  hold: "Hold",
  hover: "Hover (mouse)",
  "swipe-left": "Swipe left",
  "swipe-right": "Swipe right",
  drag: "Drag and drop",
  change: "Changed (an Input)",
};
export const EFFECTS: Record<EffectKind, string> = {
  none: "Only the script",
  show: "Show an element or part",
  hide: "Hide an element or part",
  toggle: "Show / hide an element or part",
  scroll: "Scroll to an element or part",
  link: "Open a link",
  action: "Run an action",
  part: "Call the part's function",
  menu: "Open a menu",
  close: "Close the menu",
  message: "Show a message",
};

/** Whether an action is triggered by other elements (`by`) rather than by its own. */
export const triggeredElsewhere = (a: ElementAction) => a.trigger !== "drag" && !!a.by?.length;

/** One trigger of an element and what it does: an effect (on a target), then an optional script. */
export interface ElementAction {
  id: string;
  trigger: TriggerKind;
  effect?: EffectKind;
  /** Show, hide, toggle, scroll: the id of an element or a part of the page. */
  target?: string;
  /** Drag: ids of the elements and parts it can be dropped on. */
  dropOn?: string[];
  /**
   * Triggered by other elements of the same part (their ids; not for drags): the trigger happens on them, not on
   * this element, and the action runs with this element's data (in a list: the entry of the one triggering it when
   * it is in the same entry, else the one last touched, else the first).
   */
  by?: string[];
  /** Done only when this is true (read when it happens: input.… is what the player filled). Drag: dropped only where it is true (target, targetParent, targetValue, targetPart: what it is dropped on). */
  when?: string;
  /** Message: the text shown, with {expressions}. */
  message?: string;
  /** Part's function: of this element's part (default), or of the part it is dropped on (drag). */
  fnOf?: "self" | "target";
  /** Link: [[note]], an item… with {expressions}. */
  link?: string;
  /** Action: its name. */
  action?: string;
  /** Part's function: a name of what the part's setup script returned (ctx.part). */
  fn?: string;
  /** Action or function: the arguments, an expression ({ key: item.key }); for a function, an array gives several. */
  args?: string;
  /** Action: its arguments one by one (name = expression), instead of `args`; menu: the values of its variables. */
  params?: ActionParam[];
  /** Menu: the id of the menu it opens (Settings → Menus). */
  menu?: string;
  /** Inside a menu: the menu closes once the effect is done. */
  closeMenu?: boolean;
  /** Runs after the effect, with the element's ctx plus ctx.event, ctx.trigger and ctx.targets. */
  script?: string;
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

/**
 * A markdown table of a note: the first table under the heading `heading` (any case), else the
 * `table`-th of the note (1 for the first). Its rows are entries keyed by header, cells as text.
 */
export interface TableRef {
  /** The note's path. */
  note: string;
  table?: number;
  heading?: string;
  /** Read sideways: each column (after the first) is an entry, keyed by the first column's cells, its header as `Name` (or the first header). */
  flip?: boolean;
  /** The column read (a DM switch's choices, an Input's). */
  column?: string;
}

/** Whether a data source reads something: a code block language, or a note's table. */
export function hasSource(src: DataSource | undefined): src is DataSource {
  return !!src && (src.from === "table" ? !!src.table?.note : !!src.lang?.trim());
}

/** What a data source reads, in words: "the `inventory` block", "the table "Lieux" of Règles". */
export function sourceName(src: DataSource): string {
  if (src.from === "table") {
    const t = src.table;
    const note = (t?.note ?? "").split("/").pop()?.replace(/\.md$/, "") ?? "";
    return `the table ${t?.heading ? `"${t.heading}"` : `#${t?.table ?? 1}`} of ${note}`;
  }
  return `the \`${src.lang}\` block${src.from && src.from !== "tab" ? "s" : ""}`;
}

/** Every table a list of elements reads (data sources and DM switches' choices). */
export function* tableRefs(list: LayoutElement[]): Generator<TableRef> {
  for (const e of allElements(list)) {
    if (e.source?.from === "table" && e.source.table?.note) yield e.source.table;
    if (e.dmSwitch?.choicesFrom?.note) yield e.dmSwitch.choicesFrom;
  }
}

/** Built-in calls (answered by the plugin, not by an action script; see Scripts.call): code blocks of notes (data sources), */
export const BLOCKS_ACTION = "@blocks";
/** …the fields of the code blocks [[links]] point to, */
export const LINKS_ACTION = "@links";
/** …and the vault's code block languages. */
export const LANGS_ACTION = "@langs";
/** …and the rows of a note's table (`TableRef` as arguments). */
export const TABLE_ACTION = "@table";

/** Languages written comma-separated ("inventory, bank, stash"). */
export function langList(text: string | undefined): string[] {
  return (text ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/** The code block languages a global element draws in notes. */
export function elementLangs(e: LayoutElement): string[] {
  return langList(e.vaultBlocks);
}

/** What a tab shows on the phone, top to bottom. */
export interface TabLayout {
  parts: LayoutPart[];
}

/** Containers whose value (their path, or their data source) their elements read (see render.ts `inside`). */
export const PASSES = new Set<ElementType>(["group", "row", "grid", "collapse", "tabs"]);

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
  input: { name: "Input", icon: "pencil-line", container: false, desc: "A number, a text or a choice the player fills: input.<its name> for the buttons' actions." },
  page: { name: "Note page", icon: "book-open", container: false, desc: "A page an action gives: a note drawn as in Obsidian." },
};

/** A new menu, with nothing in it. */
export function newMenu(name: string): MenuDef {
  return { id: newId(), name, title: name, vars: [], elements: [] };
}

/** An action's arguments: its named ones (each expression worked out by `evaluate`), else its expression. */
export function actionArgs(a: Pick<ElementAction, "args" | "params">, evaluate: (expr: string) => unknown): unknown {
  if (a.params?.length) return Object.fromEntries(a.params.filter((p) => p.key.trim()).map((p) => [p.key.trim(), p.value.trim() ? evaluate(p.value) : undefined]));
  return a.args?.trim() ? evaluate(a.args) : undefined;
}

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

/** A copy with new ids (to paste or reuse it elsewhere); its actions aim at the copies of their targets. */
export function cloneElement(e: LayoutElement): LayoutElement {
  const ids = new Map<string, string>();
  const c = copyElement(e, ids);
  retarget([c], ids);
  return c;
}

/** A copy with new ids (its elements not linked to global elements). */
export function clonePart(p: LayoutPart): LayoutPart {
  const ids = new Map<string, string>([[p.id, newId()]]);
  const elements = p.elements.map((e) => copyElement(e, ids));
  retarget(elements, ids);
  const { elements: _, ...own } = p;
  return { ...structuredClone(own), id: ids.get(p.id)!, elements };
}

/** Copies are local: not linked to a global element (the same ids can't be twice in a tab). */
function copyElement(e: LayoutElement, ids: Map<string, string>): LayoutElement {
  const id = newId();
  ids.set(e.id, id);
  // (cloned without its children: they are copied one by one below)
  const { children, ...own } = e;
  const c: LayoutElement = { ...structuredClone(own), id, children: children?.map((x) => copyElement(x, ids)) };
  if (!children) delete c.children;
  delete c.global;
  delete c.globalName;
  delete c.vaultBlocks;
  return c;
}

function retarget(list: LayoutElement[], ids: Map<string, string>) {
  for (const e of allElements(list))
    for (const a of e.actions ?? []) {
      if (a.target && ids.has(a.target)) a.target = ids.get(a.target);
      if (a.by) a.by = a.by.map((id) => ids.get(id) ?? id);
    }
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
