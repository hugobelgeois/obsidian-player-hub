/**
 * The visual editor of a tab's layout: its parts (each with a data source) and their elements,
 * arranged by drag and drop. Fields of a Fantasy Statblocks layout can be placed as elements.
 */
import { Modal, Notice, type App } from "obsidian";
import { ELEMENT_TYPES, allElements, cloneElement, clonePart, findParent, newPart, type LayoutElement, type LayoutPart, type MenuDef, type TabLayout } from "../layout/model";
import type { FsLayout } from "../layout/fantasy";
import { globalElementName, hasLoop, linkGlobalElements, localElement } from "../layout/globals";
import { fantasyLayouts, type DataContext } from "./editor/helpers";
import { drawInspector } from "./editor/inspector";
import { stopLive } from "./editor/live";
import { drawPalette } from "./editor/palette";
import { drawTree } from "./editor/tree";

export { fantasyLayouts } from "./editor/helpers";

/** A note the live view draws the tab of (see Pages.previewOf). */
export interface PreviewSource {
  path: string;
  /** The tab's text, as parts get it (statblock parts read it). */
  markdown: string;
  /** The tab's text as Note text shows it. */
  text: string;
  /** The tab's text with everything in it (where pieces are found: tables, code blocks…). */
  tabText: string;
  /** The whole note's text (its code blocks outside the tab are listed in the Data list). */
  noteText?: string;
  /** Whose actions parts call. */
  player: string | null;
  /** The note is the player's own: "own note only" parts are drawn. */
  editable: boolean;
  /** A part drawing code blocks in notes: the block it is drawn with. */
  block?: { lang: string; note: string; source: string };
}

export interface LayoutEditorOptions {
  /** Shown in the title: the page and the tab. */
  title: string;
  layout: TabLayout;
  /** Layouts of the other tabs, to copy parts from. */
  others: { label: string; layout: TabLayout }[];
  /** Names of the actions (Settings → Scripts → Actions), for action sources. */
  actions: string[];
  /** Developer mode: shows setup scripts, CSS, element scripts and Script elements. */
  developer?: boolean;
  /** Settings → Parts: the global elements (changed in place; layouts hold these same objects). */
  globalElements?: LayoutElement[];
  /**
   * Editing one global element on its own (Settings → Parts): the layout's only part is just its
   * frame (the part around it in a tab, for the live view); the element stays its only element.
   */
  globalElement?: LayoutElement;
  /** The live view: notes to draw the tab of, their data, and actions run for a player (read only). */
  preview?: {
    notes: { path: string; title: string }[];
    load(path: string): Promise<PreviewSource | null>;
    get(name: string, args: unknown, player: string | null): Promise<unknown>;
    /** Settings → General → Phone → Global CSS. */
    globalCss: string;
  };
  /** Editing one global element on its own (Settings → Parts): no other parts can be added or removed. */
  globalOnly?: boolean;
  /** Settings → Menus: what "Open a menu" actions can open (changed in place). */
  menus?: MenuDef[];
  /**
   * Editing one menu (Settings → Menus): the layout's only part is the menu (its elements are the
   * menu's); its settings are the menu's (name, title, variables). The caller keeps
   * `menu.elements` equal to that part's elements (Ctrl+Z replaces them).
   */
  menu?: MenuDef;
  /** Opens a menu in its own layout editor (over this one): the menu icon of elements opening it. */
  openMenu?: (m: MenuDef) => void;
  /** The part selected when it opens (default: the first). */
  select?: LayoutPart;
  /** Called after every change (the caller saves). */
  onChange: () => void;
  /** Called when the editor closes. */
  onDone?: () => void;
}

type Selection = { part: LayoutPart; el: LayoutElement | null } | null;

/** The editors open, the last on top (a menu's editor opened from another): keys go to the top one only. */
const openEditors: LayoutEditor[] = [];

/** What Ctrl+C copied: an element or a whole part, kept across editors (paste into another tab's layout). */
let copied: { els: LayoutElement[]; from: string[] } | { part: LayoutPart; from: string } | null = null;

/**
 * The editor's state, selection, undo, copy and paste. Its columns are drawn by the modules of
 * src/ui/editor/ (palette, tree, live, inspector, actions, forms): functions taking the editor as
 * `ed`, which read and change its state (hence no `private` here).
 */
export class LayoutEditor extends Modal {
  sel: Selection = null;
  /** Elements selected with Shift/Ctrl+click, in tree order; used while it holds the selected element. */
  picked: LayoutElement[] = [];
  /** Where a Shift+click range starts. */
  anchor: LayoutElement | null = null;
  /** Layouts before the last deletes and pastes, for Ctrl+Z; and those Ctrl+Z left, for Ctrl+Y. */
  undo: LayoutPart[][] = [];
  redo: LayoutPart[][] = [];
  fsLayouts: FsLayout[] = [];
  treeEl!: HTMLElement;
  paletteEl!: HTMLElement;
  inspectorEl!: HTMLElement;
  modeEl!: HTMLElement;
  /** The middle column: the list of elements, or the tab drawn as on the phone (still editable). */
  mode: "tree" | "live" = "live";
  liveNote = "";
  liveData = new Map<string, PreviewSource | null>();
  /** What the live view was drawn from (parts and note): drawn again only when it changes. */
  liveKey = "";
  /** Counts the layout's changes (see changed): the live view draws again when it moves. */
  version = 0;
  liveGen = 0;
  liveTimer: number | undefined;
  liveCleanup: (() => void) | null = null;
  /** What is being dragged: an element of the tree, or something new from the palette. */
  /** What is dragged: an element of the layout, a new one (palette), or an element's ⚡ (`link`: its id; see editor/links.ts). */
  dragging: { id: string; from?: LayoutElement[] } | { make: () => LayoutElement; block?: string; data?: string; ctx?: string; source?: string } | { link: string } | null = null;

  // The Data list (palette.ts).
  /** What each part reads with the drawn note (key: part, its source, note), for the Data list. */
  partData = new Map<string, { ok: boolean; value: unknown }>();

  /** What an element sees (see contextOf), by part, note and the elements around it. */
  contexts = new Map<string, DataContext | null>();

  /** Code block data loaded for the Data list (by where, language and note), and the blocks unfolded there. */
  blockData = new Map<string, unknown>();
  openBlocks = new Set<string>();
  /** The vault's code block languages (null: not read yet). */
  vaultLangs: { lang: string; notes: number }[] | null = null;
  // The Elements list (tree.ts).
  /** Global elements unfolded in the Elements list (by id); linked ones are folded by default. */
  openEls = new Set<string>();
  /** Other elements folded in the Elements list (by id); they are open by default. */
  closedEls = new Set<string>();

  /** Parts unfolded in the Elements list (by id); the others show only their title. */
  openParts = new Set<string>();
  // The inspector (inspector.ts, actions.ts).
  /** Action cards that are unfolded (by action id); the others show one line. */
  openActions = new Set<string>();

  /** Which column tab is open, per table. */
  openCol = new Map<string, number>();

  constructor(app: App, readonly o: LayoutEditorOptions) {
    super(app);
  }

  async onOpen() {
    this.modalEl.addClass("player-hub-layout-editor");
    this.titleEl.setText(`Layout: ${this.o.title}`);
    const main = this.contentEl.createDiv({ cls: "phle-main" });
    this.paletteEl = main.createDiv({ cls: "phle-palette" });
    const center = main.createDiv({ cls: "phle-center" });
    this.modeEl = center.createDiv({ cls: "phle-modebar" });
    this.treeEl = center.createDiv({ cls: "phle-tree" });
    this.liveNote = this.o.preview?.notes[0]?.path ?? "";
    if (!this.o.preview) this.mode = "tree";
    this.inspectorEl = main.createDiv({ cls: "phle-inspector" });
    const first = this.o.select && this.o.layout.parts.includes(this.o.select) ? this.o.select : this.o.layout.parts[0];
    if (first) this.sel = { part: first, el: this.o.globalElement && first.elements.includes(this.o.globalElement) ? this.o.globalElement : null };
    // On the document: clicking a row doesn't focus anything inside the modal.
    activeDocument.addEventListener("keydown", this.onKey, true);
    openEditors.push(this);
    this.drawAll();
    // Then the Fantasy Statblocks layouts (their fields in the palette).
    try {
      this.fsLayouts = await fantasyLayouts(this.app);
    } catch (e) {
      console.error(e);
      new Notice(`Player Hub: can't read the Fantasy Statblocks layouts (${(e as Error).message}).`);
    }
    this.drawAll();
  }

  /** Ctrl/Cmd+C, Ctrl/Cmd+V: copy and paste the selected element or part (not while typing in a field). */
  onKey = (ev: KeyboardEvent) => {
    if (openEditors[openEditors.length - 1] !== this) return;
    const t = ev.target as HTMLElement | null;
    if (t?.closest?.("input, textarea, select, [contenteditable='true']")) return;
    const mod = ev.ctrlKey || ev.metaKey;
    let done = false;
    if (!mod && !ev.altKey && (ev.key === "Delete" || ev.key === "Backspace")) done = this.deleteSelected();
    else if (mod && !ev.altKey) {
      const key = ev.key.toLowerCase();
      // Ctrl+Shift+Z redoes too (as on a Mac).
      if (ev.shiftKey) done = key === "z" && this.undoLast(false);
      else if (key === "c" && !activeWindow.getSelection()?.toString()) done = this.copy();
      else if (key === "x") done = this.cut();
      else if (key === "v") done = this.paste();
      else if (key === "z") done = this.undoLast();
      else if (key === "y") done = this.undoLast(false);
    }
    if (done) {
      ev.preventDefault();
      ev.stopPropagation();
    }
  };

  onClose() {
    activeDocument.removeEventListener("keydown", this.onKey, true);
    openEditors.splice(openEditors.indexOf(this) >>> 0, 1);
    window.clearTimeout(this.liveTimer);
    this.liveGen++;
    stopLive(this);
    this.contentEl.empty();
    this.o.onDone?.();
  }

  get parts() {
    return this.o.layout.parts;
  }

  changed(redraw: "tree" | "all" | "none" = "tree") {
    this.version++;
    this.keepFrame();
    this.o.onChange();
    if (redraw === "none" && this.mode === "live") drawTree(this);
    if (redraw === "all") this.drawAll();
    else if (redraw === "tree") {
      drawTree(this);
      drawPalette(this);
    }
  }

  /** Editing a global element on its own: it stays the frame's only element (what lands beside it goes inside it). */
  keepFrame() {
    const g = this.o.globalElement;
    const part = this.parts[0];
    if (!g || !part || (part.elements.length === 1 && part.elements[0] === g)) return;
    const extra = part.elements.filter((x) => x !== g);
    if (extra.length) {
      if (ELEMENT_TYPES[g.type].container) (g.children ??= []).push(...extra);
      else new Notice(`Only "${globalElementName(g)}" is edited here: what is put beside it isn't kept.`);
    }
    part.elements.splice(0, part.elements.length, g);
    if (this.sel && this.sel.part !== part) this.sel = { part, el: g };
  }

  /** Every element list of this layout (to find global elements in). */
  lists(): LayoutElement[][] {
    return this.parts.map((p) => p.elements);
  }

  /** After putting an element somewhere: an element put inside itself (through global elements) is taken back. */
  looped(): boolean {
    if (!hasLoop(this.lists())) return false;
    new Notice("A global element can't be put inside itself.");
    return true;
  }

  drawAll() {
    // Each column on its own: a column that fails says why instead of staying blank.
    for (const [el, draw] of [
      [this.paletteEl, () => drawPalette(this)],
      [this.treeEl, () => drawTree(this)],
      [this.inspectorEl, () => drawInspector(this)],
    ] as const) {
      try {
        draw();
      } catch (e) {
        console.error(e);
        el.empty();
        el.createDiv({ cls: "phle-error", text: `Can't draw this: ${(e as Error).message}` });
      }
    }
  }

  select(s: Selection) {
    this.sel = s;
    this.picked = [];
    this.anchor = s?.el ?? null;
    this.drawAll();
  }

  /** Every element of the layout, in tree order, with its part. */
  ordered(): { part: LayoutPart; e: LayoutElement }[] {
    return this.parts.flatMap((part) => [...allElements(part.elements)].map((e) => ({ part, e })));
  }

  /** The selected elements: the Shift/Ctrl+click selection, or the one selected element. */
  selected(): LayoutElement[] {
    const el = this.sel?.el;
    if (!el) return [];
    return this.picked.includes(el) ? this.picked : [el];
  }

  /** A click on a row: alone, with Shift (a range from the last click), or with Ctrl/Cmd (add or take out). */
  clickRow(ev: MouseEvent, part: LayoutPart, e: LayoutElement) {
    const order = this.ordered();
    /** In tree order, each once. */
    const sort = (list: LayoutElement[]) => {
      const want = new Set(list);
      return [...new Set(order.map((x) => x.e).filter((x) => want.has(x)))];
    };
    if (ev.shiftKey && this.anchor) {
      const a = order.findIndex((x) => x.e === this.anchor);
      const b = order.findIndex((x) => x.e === e);
      if (a >= 0 && b >= 0) {
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.e);
        this.picked = sort([...(ev.ctrlKey || ev.metaKey ? this.selected() : []), ...range]);
        this.sel = { part, el: e };
        this.drawAll();
        return;
      }
    }
    if (ev.ctrlKey || ev.metaKey) {
      const cur = this.selected();
      const next = cur.includes(e) ? cur.filter((x) => x !== e) : sort([...cur, e]);
      this.anchor = e;
      if (!next.length) this.sel = { part, el: null };
      else {
        const main = next.includes(e) ? e : next[next.length - 1];
        this.sel = { part: order.find((x) => x.e === main)!.part, el: main };
      }
      this.picked = next;
      this.drawAll();
      return;
    }
    this.select({ part, el: e });
  }

  /** Deletes a part (with its elements); the one after it gets selected. */
  deletePart(part: LayoutPart): boolean {
    const i = this.parts.indexOf(part);
    if (i < 0 || this.o.globalOnly) return false;
    this.remember();
    this.parts.splice(i, 1);
    const next = this.parts[Math.min(i, this.parts.length - 1)];
    this.sel = next ? { part: next, el: null } : null;
    this.picked = [];
    new Notice(`Deleted the part "${part.name || "(unnamed)"}" (Ctrl+Z to undo)`, 2000);
    this.changed("all");
    return true;
  }

  /** Deletes the selected elements (with what is inside them), or the selected part. */
  deleteSelected(): boolean {
    if (this.sel && !this.sel.el) return this.deletePart(this.sel.part);
    const list = this.selected().filter((e) => e !== this.o.globalElement);
    if (!list.length || !this.sel) return false;
    this.remember();
    const part = this.sel.part;
    for (const e of list)
      for (const p of this.parts) {
        const at = findParent(p.elements, e.id);
        if (at) {
          at.list.splice(at.index, 1);
          break;
        }
      }
    this.sel = { part, el: null };
    this.picked = [];
    new Notice(`Deleted ${list.length} element${list.length > 1 ? "s" : ""} (Ctrl+Z to undo)`, 2000);
    this.changed("all");
    return true;
  }

  /** Keeps the layout as it is, for Ctrl+Z. */
  remember() {
    this.undo.push(structuredClone(this.parts));
    if (this.undo.length > 20) this.undo.shift();
    this.redo = [];
  }

  /** Ctrl+Z (back) or Ctrl+Y (forward again). */
  undoLast(back = true): boolean {
    const [from, to] = back ? [this.undo, this.redo] : [this.redo, this.undo];
    const prev = from.pop();
    if (!prev) return false;
    to.push(structuredClone(this.parts));
    this.parts.splice(0, this.parts.length, ...prev);
    // Global elements too (wherever they are).
    if (this.o.globalElements) linkGlobalElements(this.lists(), this.o.globalElements, true);
    this.sel = this.parts[0] ? { part: this.parts[0], el: null } : null;
    this.picked = [];
    this.changed("all");
    return true;
  }

  /** Takes an element out of its global element: here, it becomes a copy of its own. */
  unlinkElement(part: LayoutPart, e: LayoutElement) {
    const at = findParent(part.elements, e.id);
    if (!at) return;
    this.remember();
    const c = localElement(e, this.o.globalElements ?? []);
    at.list[at.index] = c;
    this.sel = { part, el: c };
    new Notice(`"${globalElementName(e)}" is now a copy of its own here; the global element is unchanged.`);
    this.changed("all");
  }

  /** A new element inside the selected container, else beside the selected element (Ctrl+Z takes it back). */
  addHere(e: LayoutElement) {
    this.remember();
    this.add(e);
  }

  /** A part gets fields of a code block: a part reading nothing reads it from now on; another source is told. */
  useBlock(part: LayoutPart, lang: string | undefined) {
    if (!lang) return;
    if (!part.source || part.source === "none") {
      part.source = "block";
      part.block = lang;
    } else if (part.source !== "block" || (part.block?.trim() || "statblock") !== lang)
      new Notice(`"${part.name}" doesn't read the \`${lang}\` block: its new fields stay empty unless its Data is that block.`, 5000);
  }

  /**
   * Adds an element where the selection says: into a selected container (unless `inside` is false),
   * after a selected element, or at the end of the part (the last one, or a new one). `block`: the
   * code block its data comes from. One put inside itself (through global elements) is taken back:
   * false. `redraw` false: the caller redraws.
   */
  add(e: LayoutElement, o: { block?: string; inside?: boolean; redraw?: boolean } = {}): boolean {
    let part = this.sel?.part;
    if (!part) {
      part = this.parts[this.parts.length - 1];
      if (!part) {
        part = newPart("Part 1");
        this.parts.push(part);
      }
    }
    this.useBlock(part, o.block);
    const at = this.sel?.el;
    if (at && o.inside !== false && ELEMENT_TYPES[at.type].container) (at.children ??= []).push(e);
    else if (at) {
      const p = findParent(part.elements, at.id);
      if (p) p.list.splice(p.index + 1, 0, e);
      else part.elements.push(e);
    } else part.elements.push(e);
    if (this.looped()) {
      const back = findParent(part.elements, e.id);
      if (back) back.list.splice(back.index, 1);
      return false;
    }
    this.sel = { part, el: e };
    if (o.redraw !== false) this.changed("all");
    return true;
  }

  // ---------- copy and paste ----------

  /** Copies the selected element (with what is inside), or the selected part. */
  copy(): boolean {
    if (!this.sel) return false;
    const { part, el } = this.sel;
    if (!el) {
      copied = { part: structuredClone(part), from: part.id };
      new Notice(`Copied the part "${part.name || "(unnamed)"}"`, 1500);
      return true;
    }
    // What is inside a selected element comes with it.
    const top = topOf(this.parts, this.selected());
    copied = { els: top.map((e) => structuredClone(e)), from: top.map((e) => e.id) };
    new Notice(top.length > 1 ? `Copied ${top.length} elements` : `Copied: ${ELEMENT_TYPES[el.type].name}${el.label ? ` "${el.label}"` : ""}`, 1500);
    return true;
  }

  /** Copies the selection, then deletes it (one Ctrl+Z puts it back). */
  cut(): boolean {
    if (!this.copy()) return false;
    return this.deleteSelected();
  }

  /**
   * Pastes a copy: an element goes where Add puts one (into a selected container, after a selected
   * element; after the element it was copied from); a part goes after the selected part.
   */
  paste(): boolean {
    if (!copied) return false;
    if ("part" in copied && this.o.globalOnly) return false;
    this.remember();
    if ("part" in copied) {
      const p = clonePart(copied.part);
      const i = this.sel ? this.parts.indexOf(this.sel.part) : -1;
      this.parts.splice(i >= 0 ? i + 1 : this.parts.length, 0, p);
      this.sel = { part: p, el: null };
      this.changed("all");
      return true;
    }
    const els = copied.els.map(cloneElement);
    if (!els.length) return false;
    const at = this.sel?.el;
    const p = at && this.sel && copied.from.includes(at.id) ? findParent(this.sel.part.elements, at.id) : null;
    if (p && this.sel) {
      // Pasted on what was copied: next to it, not inside it.
      p.list.splice(p.index + 1, 0, ...els);
      this.sel = { part: this.sel.part, el: els[0] };
    } else {
      if (!this.add(els[0], { redraw: false })) return false;
      const q = this.sel ? findParent(this.sel.part.elements, els[0].id) : null;
      if (q) q.list.splice(q.index + 1, 0, ...els.slice(1));
    }
    this.picked = els.length > 1 ? els : [];
    this.anchor = els[0];
    this.changed("all");
    return true;
  }

}

/** The selected elements not inside another selected one (they come with it), in tree order: one walk of the parts. */
function topOf(parts: LayoutPart[], selected: LayoutElement[]): LayoutElement[] {
  const chosen = new Set(selected);
  const top = new Set<LayoutElement>();
  const walk = (list: LayoutElement[], under: boolean) => {
    for (const e of list) {
      const picked = chosen.has(e);
      if (picked && !under) top.add(e);
      if (e.children) walk(e.children, under || picked);
    }
  };
  for (const p of parts) walk(p.elements, false);
  return [...top];
}
