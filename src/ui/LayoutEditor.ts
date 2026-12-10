/**
 * The visual editor of a tab's layout: its parts (each with a data source) and their elements,
 * arranged by drag and drop. Fields of a Fantasy Statblocks layout can be placed as elements.
 */
import { Component, MarkdownRenderer, Modal, Notice, Setting, setIcon, type App } from "obsidian";
import {
  ELEMENT_TYPES,
  allElements,
  cloneElement,
  clonePart,
  findParent,
  newElement,
  newPart,
  type DmSwitch,
  type TextFormat,
  EFFECTS,
  TRIGGERS,
  type EffectKind,
  type ElementAction,
  type TriggerKind,
  tableColumns,
  type ElementType,
  type LayoutElement,
  type LayoutPart,
  type TabLayout,
} from "../layout/model";
import { blockFields, fieldElement, fsFields, fsToElements, type FsLayout } from "../layout/fantasy";
import { readStatblock } from "../layout/statblock";
import { PIECE_KINDS, pieceMarkdown, tabPieces, tabTables, type PieceKind } from "../vault/pieces";
import { PART_EXAMPLES, examplePart } from "../kit/layouts";
import { layoutSwitches } from "../layout/switches";
import type { SwitchButton } from "../scripts/api";
import { renderPart, type BaseCtx } from "../web/layout/render";
import { h } from "../web/h";
import { scopeCss } from "./scopeCss";
import { localCopy, makeGlobal, setPartContent } from "../layout/globals";
import PHONE_CSS from "../web/app.css?raw";

/** A note the live view draws the tab of (see Pages.previewOf). */
export interface PreviewSource {
  path: string;
  /** The tab's text, as parts get it (statblock parts read it). */
  markdown: string;
  /** The tab's text as Note text shows it. */
  text: string;
  /** The tab's text with everything in it (where pieces are found: tables, code blocks…). */
  tabText: string;
  /** Whose actions parts call. */
  player: string | null;
  /** The note is the player's own: "own note only" parts are drawn. */
  editable: boolean;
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
  /** Settings → Parts: the global parts (changed in place; the layout holds these same objects). */
  globals?: LayoutPart[];
  /** The live view: notes to draw the tab of, their data, and actions run for a player (read only). */
  preview?: {
    notes: { path: string; title: string }[];
    load(path: string): Promise<PreviewSource | null>;
    get(name: string, args: unknown, player: string | null): Promise<unknown>;
    /** Settings → General → Phone → Global CSS. */
    globalCss: string;
  };
  /** Editing one global part on its own (Settings → Parts): no other parts can be added, none removed or unlinked. */
  globalOnly?: boolean;
  /** The part selected when it opens (default: the first). */
  select?: LayoutPart;
  /** Called after every change (the caller saves). */
  onChange: () => void;
  /** Called when the editor closes. */
  onDone?: () => void;
}

type Selection = { part: LayoutPart; el: LayoutElement | null } | null;

/** What Ctrl+C copied: an element or a whole part, kept across editors (paste into another tab's layout). */
let copied: { els: LayoutElement[]; from: string[] } | { part: LayoutPart; from: string } | null = null;

/** Help shown under the script fields. */
const ELEMENT_SCRIPT_HELP =
  "Runs once the element is drawn. ctx.el (the element), ctx.value (its value), ctx.item / ctx.parent / ctx.index (in a list), ctx.data (the part's data), ctx.part (what the setup returned), ctx.tap(fn), ctx.drag(data, label), ctx.drop({ accept, drop }), ctx.set(value) (statblock fields), ctx.h, ctx.ui, ctx.get / ctx.call (actions), ctx.toast, ctx.roll, ctx.store.";
const SETUP_HELP =
  "Runs before the elements: what it returns is ctx.part for their scripts, and `part` in their expressions (helpers, sheets, actions). ctx.data is the part's data.";
const EXPR_HELP = "JavaScript: a statblock field (hp, stats[0]), a name of the action's result (me.purse), item.… in a list, data for all of it.";

export class LayoutEditor extends Modal {
  private sel: Selection = null;
  /** Elements selected with Shift/Ctrl+click, in tree order; used while it holds the selected element. */
  private picked: LayoutElement[] = [];
  /** Where a Shift+click range starts. */
  private anchor: LayoutElement | null = null;
  /** Layouts before the last deletes and pastes, for Ctrl+Z; and those Ctrl+Z left, for Ctrl+Y. */
  private undo: LayoutPart[][] = [];
  private redo: LayoutPart[][] = [];
  private fsLayouts: FsLayout[] = [];
  private treeEl!: HTMLElement;
  private paletteEl!: HTMLElement;
  private inspectorEl!: HTMLElement;
  private modeEl!: HTMLElement;
  /** The middle column: the list of elements, or the tab drawn as on the phone (still editable). */
  private mode: "tree" | "live" = "live";
  private liveNote = "";
  private liveData = new Map<string, PreviewSource | null>();
  /** What the live view was drawn from (parts and note): drawn again only when it changes. */
  private liveKey = "";
  private liveGen = 0;
  private liveTimer: number | undefined;
  private liveCleanup: (() => void) | null = null;
  /** What is being dragged: an element of the tree, or something new from the palette. */
  private dragging: { id: string } | { make: () => LayoutElement; block?: string } | null = null;

  constructor(app: App, private o: LayoutEditorOptions) {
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
    if (first) this.sel = { part: first, el: null };
    // On the document: clicking a row doesn't focus anything inside the modal.
    activeDocument.addEventListener("keydown", this.onKey, true);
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
  private onKey = (ev: KeyboardEvent) => {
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
    window.clearTimeout(this.liveTimer);
    this.liveGen++;
    this.stopLive();
    this.contentEl.empty();
    this.o.onDone?.();
  }

  private get parts() {
    return this.o.layout.parts;
  }

  private changed(redraw: "tree" | "all" | "none" = "tree") {
    this.o.onChange();
    if (redraw === "none" && this.mode === "live") this.drawTree();
    if (redraw === "all") this.drawAll();
    else if (redraw === "tree") {
      this.drawTree();
      this.drawPalette();
    }
  }

  private drawAll() {
    // Each column on its own: a column that fails says why instead of staying blank.
    for (const [el, draw] of [
      [this.paletteEl, () => this.drawPalette()],
      [this.treeEl, () => this.drawTree()],
      [this.inspectorEl, () => this.drawInspector()],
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

  private select(s: Selection) {
    this.sel = s;
    this.picked = [];
    this.anchor = s?.el ?? null;
    this.drawAll();
  }

  /** Every element of the layout, in tree order, with its part. */
  private ordered(): { part: LayoutPart; e: LayoutElement }[] {
    return this.parts.flatMap((part) => [...allElements(part.elements)].map((e) => ({ part, e })));
  }

  /** The selected elements: the Shift/Ctrl+click selection, or the one selected element. */
  private selected(): LayoutElement[] {
    const el = this.sel?.el;
    if (!el) return [];
    return this.picked.includes(el) ? this.picked : [el];
  }

  /** A click on a row: alone, with Shift (a range from the last click), or with Ctrl/Cmd (add or take out). */
  private clickRow(ev: MouseEvent, part: LayoutPart, e: LayoutElement) {
    const order = this.ordered();
    const sort = (list: LayoutElement[]) => order.map((x) => x.e).filter((x) => list.includes(x));
    if (ev.shiftKey && this.anchor) {
      const a = order.findIndex((x) => x.e === this.anchor);
      const b = order.findIndex((x) => x.e === e);
      if (a >= 0 && b >= 0) {
        const range = order.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.e);
        this.picked = sort([...(ev.ctrlKey || ev.metaKey ? this.selected() : []), ...range].filter((x, i, l) => l.indexOf(x) === i));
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
  private deletePart(part: LayoutPart): boolean {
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
  private deleteSelected(): boolean {
    if (this.sel && !this.sel.el) return this.deletePart(this.sel.part);
    const list = this.selected();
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
  private remember() {
    this.undo.push(structuredClone(this.parts));
    if (this.undo.length > 20) this.undo.shift();
    this.redo = [];
  }

  /** Ctrl+Z (back) or Ctrl+Y (forward again). */
  private undoLast(back = true): boolean {
    const [from, to] = back ? [this.undo, this.redo] : [this.redo, this.undo];
    const prev = from.pop();
    if (!prev) return false;
    to.push(structuredClone(this.parts));
    // A global part comes back as itself, with its content of then (in every tab).
    const restored = prev.map((p) => {
      const g = p.global ? this.o.globals?.find((x) => x.global === p.global) : undefined;
      if (!g) return p;
      setPartContent(g, p);
      return g;
    });
    this.parts.splice(0, this.parts.length, ...restored);
    this.sel = this.parts[0] ? { part: this.parts[0], el: null } : null;
    this.picked = [];
    this.changed("all");
    return true;
  }

  // ---------- palette ----------

  private drawPalette() {
    const el = this.paletteEl;
    el.empty();
    el.createDiv({ cls: "phle-head", text: "Elements" });
    el.createDiv({ cls: "phle-hint", text: "Click to add to the selection, or drag into the tree." });
    const grid = el.createDiv({ cls: "phle-chips" });
    for (const [type, info] of Object.entries(ELEMENT_TYPES) as [ElementType, (typeof ELEMENT_TYPES)[ElementType]][]) {
      if (type === "script" && !this.o.developer) continue;
      const chip = this.chip(grid, info.icon, info.name, info.desc, () => newElement(type, defaults(type)));
      chip.addClass("is-type");
    }
    const part = this.sel?.part;
    const fs = part?.source === "block" && part.statblock ? this.fsLayouts.find((l) => l.name === part.statblock) : undefined;
    if (part?.source === "block") {
      const lang = part.block?.trim() || "statblock";
      el.createDiv({ cls: "phle-head", text: "Block fields" });
      let fields = fs ? fsFields(fs) : null;
      if (fs) el.createDiv({ cls: "phle-hint", text: `From "${fs.name}". Each is placed as the element that suits it.` });
      else {
        // Without a Fantasy Statblocks layout: the keys of the block in the drawn note.
        const loaded = this.liveData.has(this.liveNote);
        const src = this.liveData.get(this.liveNote);
        if (!loaded && this.o.preview && this.liveNote) void this.liveSource().then(() => this.drawPalette());
        const data = src ? readStatblock(src.markdown, lang) : null;
        fields = blockFields(data);
        const note = this.o.preview?.notes.find((n) => n.path === this.liveNote)?.title ?? "the note";
        el.createDiv({
          cls: "phle-hint",
          text: !loaded ? "Reading the note…" : fields.length ? `The \`${lang}\` block of ${note} (pick another note above the live view).` : `${note} has no \`${lang}\` block in this tab (or it is empty).`,
        });
      }
      const list = el.createDiv({ cls: "phle-chips" });
      for (const f of fields ?? []) this.chip(list, kindIcon(f.kind), f.label, `${f.key} (${f.kind})`, () => fieldElement(f));
    }
    if (!this.o.globalOnly) this.drawGlobalParts(el);
    this.drawTabBlocks(el);
  }

  /** Settings → Parts: click one to put it in this tab, linked (editing it changes it everywhere). */
  private drawGlobalParts(el: HTMLElement) {
    const globals = this.o.globals;
    if (!globals) return;
    el.createDiv({ cls: "phle-head", text: "Global parts" });
    if (!globals.length) {
      el.createDiv({ cls: "phle-hint", text: "None yet: select a part and use \"Make it global\" to share it between tabs." });
      return;
    }
    el.createDiv({ cls: "phle-hint", text: "Click to add one to this tab, linked: editing it here changes it in every tab." });
    const list = el.createDiv({ cls: "phle-chips is-list" });
    for (const g of globals) {
      const here = this.parts.includes(g);
      const chip = list.createDiv({ cls: "phle-chip" + (here ? " is-disabled" : ""), attr: { "aria-label": here ? "Already in this tab" : `Add "${g.name}" to this tab` } });
      setIcon(chip.createSpan({ cls: "phle-chip-icon" }), "link");
      chip.createSpan({ text: g.name || "(unnamed)" });
      chip.onclick = () => {
        if (this.parts.includes(g)) return void new Notice(`"${g.name}" is already in this tab.`);
        this.remember();
        this.parts.push(g);
        this.sel = { part: g, el: null };
        this.changed("all");
      };
    }
  }

  /** Takes a part out of its global part: this tab gets its own copy. */
  private unlink(part: LayoutPart) {
    const i = this.parts.indexOf(part);
    if (i < 0) return;
    this.remember();
    const c = localCopy(part);
    this.parts[i] = c;
    this.sel = { part: c, el: null };
    new Notice(`"${part.name}" is now this tab's own copy; the global part is unchanged.`);
    this.changed("all");
  }

  /**
   * What the tab of the drawn note holds: tables, code blocks, math blocks, callouts, footnotes,
   * rules. Each becomes a Note text showing that piece (the same piece of every note); a YAML code
   * block brings its fields instead (+ makes a new part reading it).
   */
  private drawTabBlocks(el: HTMLElement) {
    if (!this.o.preview || !this.liveNote) return;
    el.createDiv({ cls: "phle-head", text: "Elements in this tab" });
    if (!this.liveData.has(this.liveNote)) {
      el.createDiv({ cls: "phle-hint", text: "Reading the note…" });
      void this.liveSource().then(() => this.drawPalette());
      return;
    }
    const src = this.liveData.get(this.liveNote);
    const note = this.o.preview.notes.find((n) => n.path === this.liveNote)?.title ?? "the note";
    if (!src) {
      el.createDiv({ cls: "phle-hint", text: `${note} has no such tab.` });
      return;
    }
    const pieces = tabPieces(src.tabText);
    if (!pieces.length) {
      el.createDiv({ cls: "phle-hint", text: `No tables, code blocks, math, callouts, footnotes or rules in this tab of ${note}.` });
      return;
    }
    el.createDiv({ cls: "phle-hint", text: `In ${note}. Click or drag to show one in a part (the same piece of each note). A YAML code block brings its fields; + makes a part reading it.` });
    const list = el.createDiv({ cls: "phle-chips is-list" });
    const firstOf = new Set<string>();
    // Tables parts can read (`tables[i]`): those of the tab's own text (not of titles shown inside it).
    const ownTables = tabPieces(src.markdown).filter((x) => x.kind === "table");
    const tableData = tabTables(src.markdown);
    for (const p of pieces) {
      const ti = p.kind === "table" ? ownTables.findIndex((x) => x.markdown === p.markdown) : -1;
      if (ti >= 0) {
        // A markdown table: a Table element reading it, so each note shows its own.
        const headers = tableData[ti].headers;
        this.chip(list, "table", `Table ${p.index} · ${p.label}`, `A Table element showing tables[${ti}] (${tableData[ti].rows.length} rows): the same table of each note.`, () =>
          newElement("table", { path: `tables[${ti}]`, headers: headers.join(", ") }),
        );
        continue;
      }
      const info = PIECE_KINDS[p.kind];
      // The first YAML block of a language: its fields (parts read the first block of a language).
      const data = p.kind === "code" && p.lang && !firstOf.has(p.lang) ? readStatblock(src.markdown, p.lang) : null;
      if (p.lang) firstOf.add(p.lang);
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const lang = p.lang!;
        const layout = typeof (data as Record<string, unknown>).layout === "string" ? String((data as Record<string, unknown>).layout) : "";
        const fs = layout ? this.fsLayouts.find((l) => l.name === layout) : undefined;
        const fields = () => (fs ? fsToElements(fs).elements : blockFields(data).map(fieldElement));
        const chip = this.chip(
          list,
          "braces",
          `${lang}${layout ? ` · ${layout}` : ""} (fields)`,
          `The \`${lang}\` block's fields: ${Object.keys(data).slice(0, 8).join(", ")}${fs ? ` (as the "${fs.name}" layout arranges them)` : ""}`,
          () => newElement("group", { children: fields() }),
          lang,
        );
        const plus = chip.createSpan({ cls: "phle-chip-plus", attr: { "aria-label": "As a new part reading this block" } });
        setIcon(plus, "plus-square");
        plus.onclick = (ev) => {
          ev.stopPropagation();
          const part = newPart(fs ? fs.name : lang, { source: "block", block: lang, statblock: fs?.name, elements: fields() });
          this.remember();
          const i = this.sel ? this.parts.indexOf(this.sel.part) : -1;
          this.parts.splice(i >= 0 ? i + 1 : this.parts.length, 0, part);
          this.sel = { part, el: null };
          this.changed("all");
        };
        continue;
      }
      this.chip(list, info.icon, `${info.name} ${p.index}${p.kind === "hr" ? "" : ` · ${p.label}`}`, p.markdown.slice(0, 300), () => newElement("note", { piece: p.ref }));
    }
  }

  /** A part gets fields of a code block: a part reading nothing reads it from now on; another source is told. */
  private useBlock(part: LayoutPart, lang: string | undefined) {
    if (!lang) return;
    if (!part.source || part.source === "none") {
      part.source = "block";
      part.block = lang;
    } else if (part.source !== "block" || (part.block?.trim() || "statblock") !== lang)
      new Notice(`"${part.name}" doesn't read the \`${lang}\` block: its new fields stay empty unless its Data is that block.`, 5000);
  }

  private chip(parent: HTMLElement, icon: string, text: string, tip: string, make: () => LayoutElement, block?: string): HTMLElement {
    const chip = parent.createDiv({ cls: "phle-chip", attr: { draggable: "true", "aria-label": tip } });
    setIcon(chip.createSpan({ cls: "phle-chip-icon" }), icon);
    chip.createSpan({ text });
    chip.onclick = () => this.add(make(), block);
    chip.ondragstart = (e) => {
      this.dragging = { make, block };
      e.dataTransfer?.setData("text/plain", text);
    };
    chip.ondragend = () => (this.dragging = null);
    return chip;
  }

  /** Adds an element where the selection says: into a selected container, after a selected element, or at the end of the part. */
  private add(e: LayoutElement, block?: string) {
    let part = this.sel?.part;
    if (!part) {
      part = this.parts[this.parts.length - 1];
      if (!part) {
        part = newPart("Part 1");
        this.parts.push(part);
      }
    }
    this.useBlock(part, block);
    const at = this.sel?.el;
    if (at && ELEMENT_TYPES[at.type].container) (at.children ??= []).push(e);
    else if (at) {
      const p = findParent(part.elements, at.id);
      if (p) p.list.splice(p.index + 1, 0, e);
      else part.elements.push(e);
    } else part.elements.push(e);
    this.sel = { part, el: e };
    this.changed("all");
  }

  // ---------- copy and paste ----------

  /** Copies the selected element (with what is inside), or the selected part. */
  private copy(): boolean {
    if (!this.sel) return false;
    const { part, el } = this.sel;
    if (!el) {
      copied = { part: structuredClone(part), from: part.id };
      new Notice(`Copied the part "${part.name || "(unnamed)"}"`, 1500);
      return true;
    }
    // What is inside a selected element comes with it.
    const list = this.selected();
    const top = list.filter((e) => !list.some((o) => o !== e && [...allElements(o.children ?? [])].includes(e)));
    copied = { els: top.map((e) => structuredClone(e)), from: top.map((e) => e.id) };
    new Notice(top.length > 1 ? `Copied ${top.length} elements` : `Copied: ${ELEMENT_TYPES[el.type].name}${el.label ? ` "${el.label}"` : ""}`, 1500);
    return true;
  }

  /** Copies the selection, then deletes it (one Ctrl+Z puts it back). */
  private cut(): boolean {
    if (!this.copy()) return false;
    return this.deleteSelected();
  }

  /**
   * Pastes a copy: an element goes where Add puts one (into a selected container, after a selected
   * element; after the element it was copied from); a part goes after the selected part.
   */
  private paste(): boolean {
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
      this.add(els[0]);
      const q = this.sel ? findParent(this.sel.part.elements, els[0].id) : null;
      if (q) q.list.splice(q.index + 1, 0, ...els.slice(1));
    }
    this.picked = els.length > 1 ? els : [];
    this.anchor = els[0];
    this.changed("all");
    return true;
  }

  // ---------- tree ----------

  /** The middle column: the list of elements, or the live view. */
  private drawTree() {
    this.drawModeBar();
    if (this.mode === "live") this.drawLive();
    else this.drawList();
  }

  private drawModeBar() {
    const bar = this.modeEl;
    bar.empty();
    const seg = bar.createDiv({ cls: "phle-seg" });
    for (const [m, icon, text] of [["tree", "list-tree", "Elements"], ["live", "smartphone", "Live"]] as const) {
      const b = seg.createEl("button", { cls: this.mode === m ? "is-active" : "" });
      setIcon(b.createSpan(), icon);
      b.createSpan({ text });
      b.onclick = () => {
        if (this.mode === m) return;
        this.mode = m;
        this.stopLive();
        this.liveKey = "";
        this.treeEl.empty();
        this.drawTree();
      };
    }
    if (this.mode !== "live" || !this.o.preview) return;
    const notes = this.o.preview.notes;
    if (notes.length) {
      const sel = bar.createEl("select", { cls: "dropdown phle-live-note", attr: { "aria-label": "Note drawn" } });
      for (const n of notes) sel.createEl("option", { value: n.path, text: n.title });
      sel.value = this.liveNote;
      sel.onchange = () => {
        this.liveNote = sel.value;
        this.drawLive();
        this.drawPalette();
      };
    }
    const reload = bar.createEl("button", { cls: "phle-format-btn", attr: { "aria-label": "Read the note and the actions again" } });
    setIcon(reload, "refresh-cw");
    reload.onclick = () => {
      this.liveData.clear();
      this.liveKey = "";
      this.drawLive();
      this.drawPalette();
    };
  }

  /** Parts unfolded in the Elements list (by id); the others show only their title. */
  private openParts = new Set<string>();

  private drawList() {
    const el = this.treeEl;
    el.empty();
    if (!this.parts.length) el.createDiv({ cls: "phle-hint", text: "No parts: the tab shows its text as in the vault. Add a part below." });
    this.parts.forEach((part, i) => {
      // Folded unless opened, or holding the selected element.
      const open = this.openParts.has(part.id) || (this.sel?.part === part && !!this.sel.el);
      const box = el.createDiv({ cls: "phle-part" + (this.sel?.part === part && !this.sel.el ? " is-selected" : "") + (open ? "" : " is-folded") });
      const head = box.createDiv({ cls: "phle-part-head" });
      const fold = head.createSpan({ cls: "phle-part-fold", attr: { "aria-label": open ? "Fold" : "Unfold" } });
      setIcon(fold, open ? "chevron-down" : "chevron-right");
      fold.onclick = (ev) => {
        ev.stopPropagation();
        if (open) {
          this.openParts.delete(part.id);
          if (this.sel?.part === part && this.sel.el) this.sel = { part, el: null };
        } else this.openParts.add(part.id);
        this.drawTree();
        this.drawInspector();
      };
      setIcon(head.createSpan({ cls: "phle-row-icon" }), part.source === "block" ? "scroll-text" : part.source === "action" ? "zap" : "square");
      head.createSpan({ cls: "phle-part-name", text: part.name || "(unnamed part)" });
      head.createSpan({ cls: "phle-row-desc", text: sourceText(part) });
      if (part.dmSwitch?.key) setIcon(head.createSpan({ cls: "phle-row-marks", attr: { "aria-label": `Toggled by the DM (${part.dmSwitch.key})` } }), "toggle-right");
      const btns = head.createSpan({ cls: "phle-row-btns" });
      if (part.global && !this.o.globalOnly) {
        this.iconBtn(btns, "link", "Global part: editing it changes it in every tab. Click to unlink (this tab gets its own copy).", false, () => this.unlink(part));
        btns.lastElementChild?.addClass("phle-linked");
      }
      this.iconBtn(btns, "arrow-up", "Move up", i === 0, () => {
        [this.parts[i - 1], this.parts[i]] = [this.parts[i], this.parts[i - 1]];
        this.changed();
      });
      this.iconBtn(btns, "arrow-down", "Move down", i === this.parts.length - 1, () => {
        [this.parts[i + 1], this.parts[i]] = [this.parts[i], this.parts[i + 1]];
        this.changed();
      });
      head.onclick = () => this.select({ part, el: null });
      // Dropped on a part's title: first in the part.
      this.dropZone(head, (moved) => part.elements.unshift(moved), part);
      if (!open) {
        head.createSpan({ cls: "phle-part-count", text: `${part.elements.length} element${part.elements.length === 1 ? "" : "s"}` });
        return;
      }
      const list = box.createDiv({ cls: "phle-elements" });
      for (const e of part.elements) this.drawRow(list, part, e, 0);
      // Dropped below the last element: last in the part.
      const end = box.createDiv({ cls: "phle-end", text: part.elements.length ? "" : "Empty: add elements from the left." });
      this.dropZone(end, (moved) => part.elements.push(moved), part);
    });
    if (!this.o.globalOnly) this.drawAddPart(el);
  }

  // ---------- live view ----------

  /** Draws the tab as on the phone when the layout or the note changed; otherwise only marks the selection. */
  private drawLive() {
    const key = JSON.stringify([this.parts, this.liveNote]);
    if (key === this.liveKey) return this.markLive();
    this.liveKey = key;
    window.clearTimeout(this.liveTimer);
    // Typing in the inspector: draw once it pauses.
    this.liveTimer = window.setTimeout(() => void this.renderLive(), this.treeEl.hasChildNodes() ? 250 : 0);
  }

  private stopLive() {
    try {
      this.liveCleanup?.();
    } catch (e) {
      console.error(e);
    }
    this.liveCleanup = null;
  }

  private async renderLive() {
    const gen = ++this.liveGen;
    const pv = this.o.preview;
    const root = createDiv({ cls: "phle-preview" });
    const style = root.createEl("style");
    style.textContent = scopeCss(PHONE_CSS, ".phle-preview") + "\n" + scopeCss(pv?.globalCss ?? "", ".phle-preview");
    // Parts' own CSS, before the global CSS so that it still wins.
    const partStyle = createEl("style");
    root.insertBefore(partStyle, style);
    const cleanups: (() => void)[] = [];
    if (!pv || !this.liveNote) root.createDiv({ cls: "phle-hint", text: "No note to draw this tab with: this page's folder has no notes." });
    const src = await this.liveSource();
    if (pv && this.liveNote) {
      if (!src) root.createDiv({ cls: "phle-hint", text: "This note has no such tab: the parts are drawn without its text." });
    }
    const markdown = src?.markdown ?? "";
    const store = new Map<string, unknown>();
    if (!this.parts.length) root.createDiv({ cls: "phle-hint", text: "No parts: the tab shows its text as in the vault. Add a part from the list view." });
    for (const part of this.parts) {
      const box = root.createDiv({ cls: "phle-pv-part", attr: { "data-phle-part": part.id } });
      const head = box.createDiv({ cls: "phle-pv-head", text: part.name || "(unnamed part)" });
      head.onclick = (ev) => {
        ev.stopPropagation();
        this.select({ part, el: null });
      };
      this.dropZone(head, (moved) => part.elements.unshift(moved), part);
      const body = box.createDiv({ cls: "phle-pv-body" });
      const ctx: BaseCtx = {
        h: h as BaseCtx["h"],
        ui: {
          text: (el: HTMLElement, html?: string) => {
            if (html !== undefined) {
              el.innerHTML = html;
              return;
            }
            const c = new Component();
            c.load();
            cleanups.push(() => c.unload());
            el.addClass("markdown-rendered");
            void MarkdownRenderer.render(this.app, src?.text ?? "", el, src?.path ?? "", c);
          },
          sheet: () => new Notice("Sheets open on the phone."),
          style: (css: string) => {
            partStyle.textContent += "\n" + scopeCss(css, ".phle-preview");
          },
          draggable: () => {},
          dropTarget: () => {},
          pickPlayer: () => new Notice("Opens on the phone."),
        } as BaseCtx["ui"],
        markdown,
        note: src?.path ?? "",
        tab: "",
        editable: src?.editable ?? false,
        store: { get: (k: string) => store.get(k), set: (k: string, v: unknown) => void store.set(k, v) },
        get: (name: string, args?: unknown) => pv!.get(name, args ?? {}, src?.player ?? null),
        call: async () => {
          new Notice("Actions don't run in the live view.");
          return null;
        },
        redraw: () => {
          this.liveKey = "";
          this.drawLive();
        },
        setMarkdown: () => {},
        save: async () => {},
        toast: (t: string) => new Notice(String(t)),
        roll: () => null,
        noActions: true,
        onElement: (e: LayoutElement, node: HTMLElement) => this.hookLive(part, e, node),
      };
      try {
        const fileUrl = (link: string) => {
          const f = this.app.metadataCache.getFirstLinkpathDest(link, src?.path ?? "");
          return f ? this.app.vault.getResourcePath(f) : link;
        };
        // Note text showing one piece: rendered here, as the server does for the phone.
        const shown = structuredClone(part);
        for (const e of allElements(shown.elements)) {
          if (e.type !== "note" || !e.piece) continue;
          const md = src ? pieceMarkdown(src.tabText, e.piece) : null;
          if (md === null) continue;
          const div = createDiv();
          const c = new Component();
          c.load();
          cleanups.push(() => c.unload());
          await MarkdownRenderer.render(this.app, md, div, src?.path ?? "", c);
          e.html = div.innerHTML;
        }
        cleanups.push(await renderPart(shown, body, ctx, fileUrl));
      } catch (e) {
        body.createDiv({ cls: "phle-error", text: (e as Error).message });
      }
      if (!body.hasChildNodes())
        body.createDiv({
          cls: "phle-hint",
          text: part.ownOnly && !src?.editable ? "Nothing shown: only on the player's own note." : "Nothing shown with this note (its data, or Show when).",
        });
      const end = box.createDiv({ cls: "phle-end" });
      this.dropZone(end, (moved) => part.elements.push(moved), part);
    }
    if (gen !== this.liveGen || this.mode !== "live") {
      for (const f of cleanups) f();
      return;
    }
    // Clicks select (Shift and Ctrl as in the list); tabs and collapses still open.
    root.addEventListener(
      "click",
      (ev) => {
        const t = ev.target as HTMLElement;
        const node = t.closest<HTMLElement>("[data-phle-id]");
        if (!node || !root.contains(node)) return;
        const found = this.findById(node.dataset.phleId!);
        if (found) this.clickRow(ev, found.part, found.e);
        if (t.closest(".ph-tabs, summary")) return;
        ev.preventDefault();
        ev.stopPropagation();
      },
      true,
    );
    this.stopLive();
    this.liveCleanup = () => cleanups.forEach((f) => f());
    this.treeEl.replaceChildren(root);
    this.markLive();
  }

  /** The note the live view draws (read once; ↻ reads it again). */
  private async liveSource(): Promise<PreviewSource | null> {
    const pv = this.o.preview;
    if (!pv || !this.liveNote) return null;
    if (!this.liveData.has(this.liveNote)) this.liveData.set(this.liveNote, await pv.load(this.liveNote).catch(() => null));
    return this.liveData.get(this.liveNote) ?? null;
  }

  private findById(id: string): { part: LayoutPart; e: LayoutElement } | null {
    for (const part of this.parts) for (const e of allElements(part.elements)) if (e.id === id) return { part, e };
    return null;
  }

  /** Marks the selected elements and part in the live view. */
  private markLive() {
    const ids = new Set(this.selected().map((e) => e.id));
    for (const n of Array.from(this.treeEl.querySelectorAll<HTMLElement>("[data-phle-id]"))) n.toggleClass("phle-pv-selected", ids.has(n.dataset.phleId!));
    const part = this.sel && !this.sel.el ? this.sel.part.id : null;
    for (const n of Array.from(this.treeEl.querySelectorAll<HTMLElement>("[data-phle-part]"))) n.toggleClass("is-selected", n.dataset.phlePart === part);
  }

  /** A drawn element of the live view: dragged, and dropped on (before, after, or inside a container). */
  private hookLive(part: LayoutPart, drawn: LayoutElement, node: HTMLElement) {
    // The part is drawn from a copy: changes go to the layout's own element.
    const e = this.findById(drawn.id)?.e ?? drawn;
    node.dataset.phleId = e.id;
    node.draggable = true;
    const info = ELEMENT_TYPES[e.type];
    const parentEl = [...allElements(part.elements)].find((x) => x.children?.includes(e));
    // In a row, before and after are left and right.
    const across = parentEl?.type === "row";
    node.addEventListener("dragstart", (ev) => {
      ev.stopPropagation();
      this.dragging = { id: e.id };
      ev.dataTransfer?.setData("text/plain", e.id);
    });
    node.addEventListener("dragend", () => (this.dragging = null));
    const zone = (ev: DragEvent): "before" | "after" | "inside" => {
      const r = node.getBoundingClientRect();
      const f = across ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
      if (info.container && f > 0.25 && f < 0.75) return "inside";
      return f < 0.5 ? "before" : "after";
    };
    const clear = () => node.removeClass("phle-drop-before", "phle-drop-after", "phle-drop-inside", "phle-drop-across");
    node.addEventListener("dragover", (ev) => {
      if (!this.dragging || ("id" in this.dragging && (this.dragging.id === e.id || isInside(e, this.dragging.id)))) return;
      ev.preventDefault();
      ev.stopPropagation();
      clear();
      node.addClass(`phle-drop-${zone(ev)}`);
      if (across) node.addClass("phle-drop-across");
    });
    node.addEventListener("dragleave", (ev) => {
      if (!node.contains(ev.relatedTarget as Node)) clear();
    });
    node.addEventListener("drop", (ev) => {
      if (!this.dragging) return;
      ev.preventDefault();
      ev.stopPropagation();
      clear();
      const z = zone(ev);
      this.drop((moved) => {
        if (z === "inside") (e.children ??= []).push(moved);
        else {
          const p = findParent(part.elements, e.id);
          if (p) p.list.splice(z === "before" ? p.index : p.index + 1, 0, moved);
        }
      }, part);
    });
  }

  private drawRow(parent: HTMLElement, part: LayoutPart, e: LayoutElement, depth: number) {
    const info = ELEMENT_TYPES[e.type];
    const row = parent.createDiv({ cls: "phle-row" + (this.selected().includes(e) ? " is-selected" : ""), attr: { draggable: "true" } });
    row.style.paddingLeft = `${8 + depth * 18}px`;
    setIcon(row.createSpan({ cls: "phle-row-icon" }), info.icon);
    row.createSpan({ cls: "phle-row-type", text: info.name });
    row.createSpan({ cls: "phle-row-desc", text: summary(e) });
    const marks = row.createSpan({ cls: "phle-row-marks" });
    if (e.dmSwitch?.key) setIcon(marks.createSpan({ attr: { "aria-label": `Toggled by the DM (${e.dmSwitch.key})` } }), "toggle-right");
    if (e.when?.trim()) setIcon(marks.createSpan({ attr: { "aria-label": `Shown when ${e.when}` } }), "eye");
    if (e.startHidden) setIcon(marks.createSpan({ attr: { "aria-label": "Hidden until an action shows it" } }), "eye-off");
    if (e.actions?.length) setIcon(marks.createSpan({ attr: { "aria-label": `Actions: ${e.actions.map((a) => TRIGGERS[a.trigger]).join(", ")}` } }), "zap");
    if (e.editable) setIcon(marks.createSpan({ attr: { "aria-label": "Editable" } }), "pencil");
    if (e.script?.trim() || e.file) setIcon(marks.createSpan({ attr: { "aria-label": "Has a script" } }), "code");
    row.onclick = (ev) => {
      ev.stopPropagation();
      this.clickRow(ev, part, e);
    };
    // Shift+click would select the text of the rows.
    row.onmousedown = (ev) => {
      if (ev.shiftKey) ev.preventDefault();
    };
    row.ondragstart = (ev) => {
      ev.stopPropagation();
      this.dragging = { id: e.id };
      ev.dataTransfer?.setData("text/plain", e.id);
    };
    row.ondragend = () => (this.dragging = null);
    // Drop: on the top quarter before it, the bottom quarter after it, the middle inside (containers).
    const zone = (ev: DragEvent): "before" | "after" | "inside" => {
      const r = row.getBoundingClientRect();
      const y = (ev.clientY - r.top) / r.height;
      if (info.container && y > 0.25 && y < 0.75) return "inside";
      return y < 0.5 ? "before" : "after";
    };
    row.ondragover = (ev) => {
      if (!this.dragging || ("id" in this.dragging && (this.dragging.id === e.id || isInside(e, this.dragging.id)))) return;
      ev.preventDefault();
      ev.stopPropagation();
      row.removeClass("drop-before", "drop-after", "drop-inside");
      row.addClass(`drop-${zone(ev)}`);
    };
    row.ondragleave = () => row.removeClass("drop-before", "drop-after", "drop-inside");
    row.ondrop = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      row.removeClass("drop-before", "drop-after", "drop-inside");
      const z = zone(ev);
      this.drop((moved) => {
        if (z === "inside") (e.children ??= []).push(moved);
        else {
          const p = findParent(part.elements, e.id);
          if (p) p.list.splice(z === "before" ? p.index : p.index + 1, 0, moved);
        }
      }, part);
    };
    for (const c of e.children ?? []) this.drawRow(parent, part, c, depth + 1);
  }

  /** A place to drop on (a part's title, the end of a part). */
  private dropZone(el: HTMLElement, put: (e: LayoutElement) => void, part: LayoutPart) {
    el.ondragover = (ev) => {
      if (!this.dragging) return;
      ev.preventDefault();
      el.addClass("drop-inside");
    };
    el.ondragleave = () => el.removeClass("drop-inside");
    el.ondrop = (ev) => {
      ev.preventDefault();
      el.removeClass("drop-inside");
      this.drop(put, part);
    };
  }

  /** Puts what is dragged where `put` says: a new element, or one taken out of its place. */
  private drop(put: (e: LayoutElement) => void, part: LayoutPart | undefined) {
    const d = this.dragging;
    this.dragging = null;
    if (!d) return;
    this.remember();
    let moved: LayoutElement;
    if ("make" in d) moved = d.make();
    else {
      let found: LayoutElement | null = null;
      for (const p of this.parts) {
        const at = findParent(p.elements, d.id);
        if (at) {
          found = at.list.splice(at.index, 1)[0];
          break;
        }
      }
      if (!found) return;
      moved = found;
    }
    put(moved);
    const into = part ?? this.parts.find((p) => [...allElements(p.elements)].includes(moved))!;
    if ("make" in d) this.useBlock(into, d.block);
    this.sel = { part: into, el: moved };
    this.changed("all");
  }

  private drawAddPart(el: HTMLElement) {
    new Setting(el).setName("Add a part").addDropdown((d) => {
      d.addOption("", "Choose…");
      d.addOption("empty", "Empty part");
      d.addOption("block", "Code block part (a YAML block of the tab: statblock…)");
      for (const [id, ex] of Object.entries(PART_EXAMPLES)) d.addOption(`example:${id}`, `Example: ${ex.name}`);
      (this.o.globals ?? []).forEach((g, i) => {
        if (!this.parts.includes(g)) d.addOption(`global:${i}`, `Global: ${g.name || "(unnamed)"} (linked)`);
      });
      this.o.others.forEach((other, i) => other.layout.parts.forEach((p, j) => d.addOption(`copy:${i}:${j}`, `Copy of ${p.name || "(unnamed)"} (${other.label})`)));
      d.onChange((v) => {
        if (!v) return;
        let part: LayoutPart | null = null;
        if (v === "empty") part = newPart(`Part ${this.parts.length + 1}`);
        else if (v === "block") part = newPart("Block", { source: "block", block: "statblock" });
        else if (v.startsWith("example:")) part = examplePart(v.slice(8));
        else if (v.startsWith("global:")) part = this.o.globals?.[Number(v.slice(7))] ?? null;
        else if (v.startsWith("copy:")) {
          const [, i, j] = v.split(":").map(Number);
          const src = this.o.others[i]?.layout.parts[j];
          if (src) part = clonePart(src);
        }
        if (!part) return;
        this.parts.push(part);
        this.sel = { part, el: null };
        this.changed("all");
      });
    });
  }

  private iconBtn(parent: HTMLElement, icon: string, tip: string, disabled: boolean, run: () => void) {
    const b = parent.createEl("button", { cls: "clickable-icon phle-btn", attr: { "aria-label": tip } });
    setIcon(b, icon);
    b.disabled = disabled;
    b.onclick = (ev) => {
      ev.stopPropagation();
      run();
    };
  }

  // ---------- inspector ----------

  private drawInspector() {
    const el = this.inspectorEl;
    el.empty();
    if (!this.sel) {
      el.createDiv({ cls: "phle-hint", text: "Select a part or an element to change it." });
      return;
    }
    const many = this.selected();
    if (many.length > 1) {
      el.createDiv({ cls: "phle-head", text: `${many.length} elements selected` });
      el.createDiv({ cls: "phle-hint", text: "Shift+click selects a range, Ctrl+click adds or takes out one. Ctrl+C copies them, Delete removes them (Ctrl+Z undoes, Ctrl+Y redoes)." });
      new Setting(el).addButton((b) => b.setButtonText("Copy").onClick(() => this.copy())).addButton((b) => b.setWarning().setButtonText("Delete").onClick(() => this.deleteSelected()));
      return;
    }
    if (this.sel.el) this.drawElementSettings(el, this.sel.part, this.sel.el);
    else this.drawPartSettings(el, this.sel.part);
  }

  private text(el: HTMLElement, name: string, desc: string, get: () => string | undefined, set: (v: string) => void, placeholder = "") {
    return new Setting(el)
      .setName(name)
      .setDesc(desc)
      .addText((t) =>
        t
          .setPlaceholder(placeholder)
          .setValue(get() ?? "")
          .onChange((v) => {
            set(v);
            this.changed("tree");
          }),
      );
  }

  private toggle(el: HTMLElement, name: string, desc: string, get: () => boolean, set: (v: boolean) => void) {
    return new Setting(el)
      .setName(name)
      .setDesc(desc)
      .addToggle((t) =>
        t.setValue(get()).onChange((v) => {
          set(v);
          this.changed("tree");
        }),
      );
  }

  private code(el: HTMLElement, name: string, desc: string, get: () => string | undefined, set: (v: string) => void, rows = 8) {
    new Setting(el).setName(name).setDesc(desc).setClass("phle-code-setting");
    const box = el.createEl("textarea", { cls: "player-hub-code phle-code", attr: { rows: String(rows), spellcheck: "false" } });
    box.value = get() ?? "";
    box.onkeydown = (e) => {
      if (e.key !== "Tab") return;
      e.preventDefault();
      box.setRangeText("  ", box.selectionStart, box.selectionEnd, "end");
      box.dispatchEvent(new Event("input"));
    };
    box.oninput = () => {
      set(box.value);
      this.changed("tree");
    };
  }

  private drawPartSettings(el: HTMLElement, part: LayoutPart) {
    el.createDiv({ cls: "phle-head", text: "Part" });
    const i = this.parts.indexOf(part);
    new Setting(el)
      .setName("Name")
      .addText((t) =>
        t.setValue(part.name).onChange((v) => {
          part.name = v.trim();
          this.changed("tree");
        }),
      )
      .addExtraButton((b) =>
        b
          .setIcon("copy")
          .setTooltip("Duplicate")
          .setDisabled(!!this.o.globalOnly)
          .onClick(() => {
            if (this.o.globalOnly) return;
            const c = clonePart(part);
            c.name = `${part.name} (copy)`;
            this.parts.splice(i + 1, 0, c);
            this.sel = { part: c, el: null };
            this.changed("all");
          }),
      )
      .addExtraButton((b) =>
        b
          .setIcon("rotate-ccw")
          .setTooltip(part.origin && PART_EXAMPLES[part.origin] ? `Reset to the "${PART_EXAMPLES[part.origin].name}" example` : "Only parts made from an example can be reset")
          .setDisabled(!(part.origin && PART_EXAMPLES[part.origin]))
          .onClick(() => {
            const ex = part.origin ? examplePart(part.origin) : null;
            if (!ex) return;
            this.remember();
            // A global part is reset in place (in every tab).
            if (part.global) setPartContent(part, ex);
            else {
              this.parts[i] = ex;
              this.sel = { part: ex, el: null };
            }
            this.changed("all");
          }),
      )
      .addExtraButton((b) =>
        b
          .setIcon("trash")
          .setTooltip(this.o.globalOnly ? "Delete it in Settings → Parts" : "Delete this part")
          .setDisabled(!!this.o.globalOnly)
          .onClick(() => this.deletePart(part)),
      );
    if (this.o.globals && !this.o.globalOnly) {
      const g = new Setting(el).setName(part.global ? "Global part" : "Make it global");
      if (part.global) {
        g.setDesc("Linked: editing it here changes it in every tab holding it (Settings → Parts). Unlink to give this tab its own copy.").addButton((b) =>
          b
            .setIcon("unlink")
            .setButtonText("Unlink")
            .onClick(() => this.unlink(part)),
        );
      } else
        g.setDesc("Saves it in Settings → Parts, so other tabs can hold it too. It stays here, linked: edits change it everywhere.").addButton((b) =>
          b
            .setIcon("link")
            .setButtonText("Make it global")
            .onClick(() => {
              makeGlobal(part, this.o.globals!);
              this.changed("all");
            }),
        );
    }

    // What it reads is set by what is put in it (a code block's fields, an example part); its settings show here.
    if (part.source === "block") {
      new Setting(el)
        .setName("Code block")
        .setDesc("The language of the block: its YAML is the part's data (the first such block of the tab). statblock, inventory, or any other.")
        .addText((t) =>
          t
            .setPlaceholder("statblock")
            .setValue(part.block ?? "")
            .onChange((v) => {
              part.block = v.trim() || undefined;
              this.changed("tree");
              this.drawPalette();
            }),
        );
      new Setting(el)
        .setName("Fantasy Statblocks layout")
        .setDesc(
          this.fsLayouts.length
            ? "Optional. Lists its fields on the left (else the block's own keys, from the drawn note), and can place them all as it arranges them."
            : "Optional; none found (is that plugin on?). The block's own keys are listed on the left.",
        )
        .addDropdown((d) => {
          d.addOption("", "None");
          for (const l of this.fsLayouts) d.addOption(l.name, l.name);
          if (part.statblock && !this.fsLayouts.some((l) => l.name === part.statblock)) d.addOption(part.statblock, `${part.statblock} (missing)`);
          d.setValue(part.statblock ?? "").onChange((v) => {
            part.statblock = v || undefined;
            this.changed("all");
          });
        })
        .addButton((b) =>
          b
            .setButtonText("Place all its fields")
            .setTooltip("Adds the layout's groups and fields as elements, as Fantasy Statblocks arranges them")
            .setDisabled(!part.statblock)
            .onClick(() => {
              const fs = this.fsLayouts.find((l) => l.name === part.statblock);
              if (!fs) return;
              const { elements, skipped } = fsToElements(fs);
              part.elements.push(...elements);
              if (skipped) new Notice(`${skipped} block(s) of "${fs.name}" have no equivalent (scripts, dice actions…): add elements with scripts for them.`);
              this.changed("all");
            }),
        );
      el.createDiv({ cls: "phle-hint", text: "Fields marked editable are written back into the note's block when a player changes them." });
    }
    if (part.source === "action") {
      new Setting(el)
        .setName("Action")
        .setDesc("Its result is the part's data (ctx.data); its names can be used directly in expressions.")
        .addDropdown((d) => {
          d.addOption("", "Choose…");
          for (const a of this.o.actions) d.addOption(a, a);
          if (part.action && !this.o.actions.includes(part.action)) d.addOption(part.action, `${part.action} (missing)`);
          d.setValue(part.action ?? "").onChange((v) => {
            part.action = v || undefined;
            this.changed("tree");
          });
        });
      if (this.o.developer) this.text(el, "Arguments", "JSON, e.g. {\"page\": 2}. Empty: none.", () => part.args, (v) => (part.args = v.trim() || undefined), "{}");
    }
    this.toggle(el, "Only on the player's own note", "Hidden on notes of other characters.", () => !!part.ownOnly, (v) => (part.ownOnly = v || undefined));
    this.text(el, "Show when", `Shown only when this is true. ${EXPR_HELP}`, () => part.when, (v) => (part.when = v.trim() || undefined));
    this.visibility(el, part, true);
    if (!this.o.developer) {
      if (part.setup?.trim() || part.css?.trim()) el.createDiv({ cls: "phle-hint", text: "This part has a setup script or CSS: turn on Developer mode (Settings) to see them." });
      return;
    }
    this.code(el, "Setup script", SETUP_HELP, () => part.setup, (v) => (part.setup = v.trim() ? v : undefined), 10);
    this.code(el, "CSS", "Looks of the part's own classes (write them in the elements' Style).", () => part.css, (v) => (part.css = v.trim() ? v : undefined), 6);
  }

  private drawElementSettings(el: HTMLElement, part: LayoutPart, e: LayoutElement) {
    const info = ELEMENT_TYPES[e.type];
    const head = el.createDiv({ cls: "phle-head phle-el-head" });
    setIcon(head.createSpan({ cls: "phle-row-icon" }), info.icon);
    head.createSpan({ text: info.name });
    el.createDiv({ cls: "phle-hint", text: info.desc });

    const where = () => findParent(part.elements, e.id);
    new Setting(el)
      .setName("Element")
      .addExtraButton((b) =>
        b.setIcon("arrow-up").setTooltip("Move up").onClick(() => {
          const p = where();
          if (!p || p.index === 0) return;
          [p.list[p.index - 1], p.list[p.index]] = [p.list[p.index], p.list[p.index - 1]];
          this.changed();
        }),
      )
      .addExtraButton((b) =>
        b.setIcon("arrow-down").setTooltip("Move down").onClick(() => {
          const p = where();
          if (!p || p.index === p.list.length - 1) return;
          [p.list[p.index + 1], p.list[p.index]] = [p.list[p.index], p.list[p.index + 1]];
          this.changed();
        }),
      )
      .addExtraButton((b) =>
        b.setIcon("copy").setTooltip("Duplicate").onClick(() => {
          const p = where();
          if (!p) return;
          const c = cloneElement(e);
          p.list.splice(p.index + 1, 0, c);
          this.sel = { part, el: c };
          this.changed("all");
        }),
      )
      .addExtraButton((b) =>
        b.setIcon("trash").setTooltip("Delete (with what is inside)").onClick(() => {
          const p = where();
          if (!p) return;
          this.remember();
          p.list.splice(p.index, 1);
          this.sel = { part, el: null };
          this.changed("all");
        }),
      );

    const t = e.type;
    const label: Partial<Record<ElementType, [string, string]>> = {
      group: ["Title", "Optional. May hold {expressions}."],
      list: ["Title", "Optional."],
      collapse: ["Title", "What is shown closed."],
      text: ["Text", "With {expressions}: \"{me.purse}\", \"Level {lvl}\"."],
      field: ["Label", "Shown before (or above) the value."],
      button: ["Label", "May hold {expressions}."],
      row: ["Tab name", "When this is a tab of a Tabs element."],
      grid: ["Tab name", "When this is a tab of a Tabs element."],
    };
    if (label[t]) this.text(el, label[t]![0], label[t]![1], () => e.label, (v) => (e.label = v || undefined));
    const value: Partial<Record<ElementType, string>> = {
      field: "Value",
      table: "Value",
      bar: "Value",
      image: "Image",
      icon: "SVG markup",
      list: "Entries",
    };
    if (value[t]) this.text(el, value[t]!, EXPR_HELP, () => e.path, (v) => (e.path = v.trim() || undefined), "hp");

    if (t === "field") {
      new Setting(el)
        .setName("Display")
        .addDropdown((d) =>
          d
            .addOptions({ inline: "Label: value", stacked: "Label above the value", value: "Value only" })
            .setValue(e.display ?? "inline")
            .onChange((v) => {
              e.display = v;
              this.changed("tree");
            }),
        );
      this.text(el, "When empty", "Shown when there is no value (empty: the field is hidden).", () => e.fallback, (v) => (e.fallback = v || undefined), "—");
      this.toggle(
        el,
        "Editable",
        part.source === "block" ? "Players can change it from the phone; it is written into the note's code block." : "Only fields of a code block part (and named by a plain path) can be changed.",
        () => !!e.editable,
        (v) => (e.editable = v || undefined),
      );
    }
    if (t === "table") {
      this.drawColumns(el, e);
      this.text(el, "When empty", "", () => e.fallback, (v) => (e.fallback = v || undefined), "—");
    }
    if (t === "bar") this.text(el, "Maximum", EXPR_HELP, () => e.max, (v) => (e.max = v.trim() || undefined), "me.max");
    if (t === "grid") this.number(el, "Columns", "None: as many as fit.", () => e.columns, (v) => (e.columns = v));
    if (t === "collapse") this.toggle(el, "Open at first", "", () => !!e.open, (v) => (e.open = v || undefined));
    if (t === "note") {
      const [kind, n] = (e.piece ?? "").split(":");
      new Setting(el)
        .setName("Shows")
        .setDesc("The tab's whole text, or one piece of it: the same piece (e.g. the first table) of every note.")
        .addDropdown((d) => {
          d.addOption("", "The whole text");
          for (const [k, i] of Object.entries(PIECE_KINDS)) d.addOption(k, i.name);
          d.setValue(kind ?? "").onChange((v) => {
            e.piece = v ? `${v}:${Number(n) || 1}` : undefined;
            this.changed("all");
          });
        });
      if (e.piece)
        this.number(el, `Which ${PIECE_KINDS[kind as PieceKind]?.name.toLowerCase() ?? "piece"}`, "1 for the first of the tab, 2 for the second…", () => Number(n) || 1, (v) => {
          e.piece = `${kind}:${v ?? 1}`;
        });
      else this.toggle(el, "Hide statblocks", "When they are drawn by elements of this layout.", () => !!e.hideStatblocks, (v) => (e.hideStatblocks = v || undefined));
    }
    if (t === "list") {
      new Setting(el)
        .setName("Look")
        .addDropdown((d) =>
          d
            .addOptions({ lines: "Lines", grid: "Grid", stack: "Stacked" })
            .setValue(e.layout ?? "lines")
            .onChange((v) => {
              e.layout = v;
              this.changed("all");
            }),
        );
      if (e.layout === "grid") this.number(el, "Columns", "None: as many as fit.", () => e.columns, (v) => (e.columns = v));
      this.text(el, "Keep when", "Entries for which this is true (item is the entry).", () => e.filter, (v) => (e.filter = v.trim() || undefined), "item.qty > 0");
      this.text(el, "Tabs by", "Groups the entries in tabs by this (e.g. item.category).", () => e.tabsBy, (v) => (e.tabsBy = v.trim() || undefined), "item.tab");
      this.text(el, "Tab order", "An expression giving the tab names in order.", () => e.tabOrder, (v) => (e.tabOrder = v.trim() || undefined));
      this.toggle(el, "\"All\" tab", "", () => e.tabAll !== false, (v) => (e.tabAll = v));
      this.text(el, "Next to the tabs", "Text at the right of the tabs (tab = the open one, null for All).", () => e.tabInfo, (v) => (e.tabInfo = v.trim() || undefined));
      this.text(el, "When empty", "Empty: nothing.", () => e.empty, (v) => (e.empty = v), "Empty");
    }
    if (t === "text" || t === "field" || t === "button") this.formatBar(el, e);
    if (t === "script" && this.o.developer) this.text(el, "Vault file", "Optional: a .js file run instead of the script below.", () => e.file, (v) => (e.file = v.trim() || undefined), "Scripts/part.js");

    this.text(el, "Show when", `Shown only when this is true. ${EXPR_HELP}`, () => e.when, (v) => (e.when = v.trim() || undefined), "item.equipped");
    this.visibility(el, e, false);
    this.toggle(el, "Hidden at first", "Not shown until an action (of this or another element) shows it.", () => !!e.startHidden, (v) => (e.startHidden = v || undefined));
    this.drawActions(el, e);
    this.text(
      el,
      "Style",
      "card, title, muted, big, bold, accent, small, right, center, tag, end, wide, h1, h2, h3, or classes of the part's CSS. May hold {expressions}.",
      () => e.style,
      (v) => (e.style = v.trim() || undefined),
      "card",
    );
    if (!this.o.developer) {
      if (e.script?.trim() || e.file) el.createDiv({ cls: "phle-hint", text: "This element has a script: turn on Developer mode (Settings) to see it." });
      return;
    }
    this.code(el, t === "script" ? "Script" : "Script (optional)", ELEMENT_SCRIPT_HELP, () => e.script, (v) => (e.script = v.trim() ? v : undefined), t === "script" ? 14 : 6);
  }

  /**
   * An element's actions: one card per trigger (tap, double tap, hold…), each with what it does
   * (show, hide or scroll to an element or a part, open a link, run an action) and, in Developer
   * mode, a script run after it.
   */
  private drawActions(el: HTMLElement, e: LayoutElement) {
    const box = el.createDiv({ cls: "phle-actions" });
    const targets: Record<string, string> = { "": "Choose…" };
    for (const p of this.parts) {
      targets[p.id] = `Part: ${p.name}`;
      const walk = (list: LayoutElement[], depth: number) => {
        for (const c of list) {
          if (c !== e) targets[c.id] = `${"\u00a0\u00a0".repeat(depth)}${ELEMENT_TYPES[c.type]?.name ?? c.type}${summary(c) ? `: ${summary(c)}` : ""}`;
          walk(c.children ?? [], depth + 1);
        }
      };
      walk(p.elements, 1);
    }
    const draw = () => {
      box.empty();
      new Setting(box)
        .setName("Actions")
        .setDesc("What tapping, holding… this element does on the phone (not in the live view here).")
        .addButton((b) =>
          b.setIcon("plus").setTooltip("Add an action").onClick(() => {
            const used = new Set((e.actions ?? []).map((a) => a.trigger));
            const trigger = (Object.keys(TRIGGERS) as TriggerKind[]).find((t) => !used.has(t)) ?? "tap";
            const id = Math.random().toString(36).slice(2, 10);
            (e.actions ??= []).push({ id, trigger, effect: "toggle" });
            this.openActions.add(id);
            this.changed("tree");
            draw();
          }),
        );
      for (const a of e.actions ?? []) this.drawAction(box, e, a, targets, draw);
    };
    draw();
  }

  /** Action cards that are unfolded (by action id); the others show one line. */
  private openActions = new Set<string>();

  private drawAction(box: HTMLElement, e: LayoutElement, a: ElementAction, targets: Record<string, string>, redraw: () => void) {
    const open = this.openActions.has(a.id);
    const card = box.createDiv({ cls: "phle-action" + (open ? " is-open" : "") });
    const effect = a.effect ?? "none";
    // The folded line: trigger → what it does; a click unfolds it.
    const head = card.createDiv({ cls: "phle-action-head" });
    setIcon(head.createSpan({ cls: "phle-action-fold" }), open ? "chevron-down" : "chevron-right");
    head.createSpan({ cls: "phle-action-sum", text: actionSummary(a, targets) });
    const del = head.createSpan({ cls: "phle-action-del clickable-icon", attr: { "aria-label": "Remove this action" } });
    setIcon(del, "trash");
    del.onclick = (ev) => {
      ev.stopPropagation();
      e.actions = (e.actions ?? []).filter((x) => x !== a);
      if (!e.actions.length) e.actions = undefined;
      this.openActions.delete(a.id);
      this.changed("tree");
      redraw();
    };
    head.onclick = () => {
      if (open) this.openActions.delete(a.id);
      else this.openActions.add(a.id);
      redraw();
    };
    if (!open) return;
    new Setting(card).setName("When").addDropdown((d) =>
      d
        .addOptions(TRIGGERS)
        .setValue(a.trigger)
        .onChange((v) => {
          a.trigger = v as TriggerKind;
          this.changed("none");
          redraw();
        }),
    );
    if (a.trigger === "drag") this.drawDropOn(card, a, targets);
    new Setting(card).setName(a.trigger === "drag" ? "When dropped" : "Does").addDropdown((d) =>
      d
        .addOptions(EFFECTS)
        .setValue(effect)
        .onChange((v) => {
          a.effect = v as EffectKind;
          this.changed("none");
          redraw();
        }),
    );
    if (effect === "show" || effect === "hide" || effect === "toggle" || effect === "scroll") {
      const opts = { ...targets };
      if (a.target && !opts[a.target]) opts[a.target] = "(removed)";
      new Setting(card)
        .setName("Which")
        .setDesc("In a list, an element of the same entry is the one used.")
        .addDropdown((d) =>
          d
            .addOptions(opts)
            .setValue(a.target ?? "")
            .onChange((v) => {
              a.target = v || undefined;
              this.changed("none");
            }),
        );
    }
    if (effect === "link") this.text(card, "Link", "A note, an item… as [[link]]; may hold {expressions} (e.g. {item.ref}).", () => a.link, (v) => (a.link = v.trim() || undefined), "[[Note]]");
    if (effect === "action") {
      const names = Object.fromEntries([["", "Choose…"], ...this.o.actions.map((n) => [n, n])]);
      if (a.action && !names[a.action]) names[a.action] = a.action;
      new Setting(card).setName("Action").addDropdown((d) =>
        d
          .addOptions(names)
          .setValue(a.action ?? "")
          .onChange((v) => {
            a.action = v || undefined;
            this.changed("none");
          }),
      );
      if (this.o.developer) this.text(card, "Arguments", "An expression giving the action's arguments (item is the list entry).", () => a.args, (v) => (a.args = v.trim() || undefined), "{ key: item.key }");
    }
    if (effect === "part") {
      if (a.trigger === "drag")
        new Setting(card).setName("Function of").addDropdown((d) =>
          d
            .addOptions({ self: "This element's part", target: "The part it is dropped on" })
            .setValue(a.fnOf ?? "self")
            .onChange((v) => {
              a.fnOf = v === "target" ? "target" : undefined;
              this.changed("none");
            }),
        );
      this.text(card, "Function", "A name of what the part's setup script returns (ctx.part), e.g. select.", () => a.fn, (v) => (a.fn = v.trim() || undefined), "select");
      if (this.o.developer) this.text(card, "Arguments", "An expression; an array gives several arguments (item is the list entry, parent the outer one).", () => a.args, (v) => (a.args = v.trim() || undefined), "[parent, item]");
    }
    if (this.o.developer)
      this.code(card, "Script (optional)", "Runs after it, with the element's ctx plus ctx.event, ctx.trigger and ctx.targets (the shown or hidden nodes).", () => a.script, (v) => (a.script = v.trim() ? v : undefined), 4);
    else if (a.script?.trim()) card.createDiv({ cls: "phle-hint", text: "This action has a script: turn on Developer mode (Settings) to see it." });
  }

  /** A drag action's drop places (chips, × removes one) and its condition. */
  private drawDropOn(card: HTMLElement, a: ElementAction, targets: Record<string, string>) {
    const set = new Setting(card).setName("Drop on").setDesc("The elements and parts it can be dropped on.");
    const chips = set.controlEl.createDiv({ cls: "phle-drop-chips" });
    for (const id of a.dropOn ?? []) {
      const chip = chips.createSpan({ cls: "phle-drop-chip", text: (targets[id] ?? "(removed)").replace(/^\u00a0+/, "") });
      const x = chip.createSpan({ cls: "phle-drop-x", attr: { "aria-label": "Remove" } });
      setIcon(x, "x");
      x.onclick = () => {
        a.dropOn = (a.dropOn ?? []).filter((t) => t !== id);
        if (!a.dropOn.length) a.dropOn = undefined;
        this.changed("none");
        chip.remove();
      };
    }
    set.addDropdown((d) => {
      d.addOption("", "Add…");
      for (const [id, name] of Object.entries(targets)) if (id && !a.dropOn?.includes(id)) d.addOption(id, name);
      d.onChange((v) => {
        if (!v) return;
        a.dropOn = [...(a.dropOn ?? []), v];
        this.changed("none");
        card.empty();
        card.remove();
        this.drawInspector();
      });
    });
    this.text(
      card,
      "Only when",
      "Optional: dropped only where this is true. target is the entry it is dropped on, targetPart that part's functions (e.g. targetPart.accepts(target, { from: \"bag\", item })).",
      () => a.when,
      (v) => (a.when = v.trim() || undefined),
    );
  }

  /** Which column tab is open, per table. */
  private openCol = new Map<string, number>();

  /**
   * A table's columns as tabs: click one to change it (header, the name it reads, its format), drag
   * them to reorder, + adds one. Then the header row: shown or not, and its format.
   */
  private drawColumns(el: HTMLElement, e: LayoutElement) {
    if (!e.cols) {
      // Tables made before columns: their comma separated headers become columns.
      e.cols = tableColumns(e);
      delete e.headers;
    }
    const cols = e.cols;
    const box = el.createDiv({ cls: "phle-cols" });
    let dragFrom: number | null = null;
    const draw = () => {
      box.empty();
      let open = Math.min(this.openCol.get(e.id) ?? 0, Math.max(0, cols.length - 1));
      new Setting(box).setName("Columns").setDesc(cols.length ? "Click a column to change it, drag to reorder, + to add one." : "None: a list of values shows in one row; rows of a list show all their names. + adds a column.");
      const strip = box.createDiv({ cls: "phle-col-tabs" });
      const tabs: HTMLElement[] = [];
      cols.forEach((c, i) => {
        const tab = strip.createEl("button", { cls: "phle-col-tab" + (i === open ? " is-active" : ""), text: c.name || `Column ${i + 1}`, attr: { draggable: "true" } });
        tabs.push(tab);
        tab.onclick = () => {
          this.openCol.set(e.id, i);
          draw();
        };
        tab.ondragstart = (ev) => {
          ev.stopPropagation();
          dragFrom = i;
          ev.dataTransfer?.setData("text/plain", c.name);
        };
        tab.ondragend = () => (dragFrom = null);
        const after = (ev: DragEvent) => {
          const r = tab.getBoundingClientRect();
          return ev.clientX > r.left + r.width / 2;
        };
        tab.ondragover = (ev) => {
          if (dragFrom === null) return;
          ev.preventDefault();
          ev.stopPropagation();
          tab.toggleClass("drop-before", !after(ev));
          tab.toggleClass("drop-after", after(ev));
        };
        tab.ondragleave = () => tab.removeClass("drop-before", "drop-after");
        tab.ondrop = (ev) => {
          if (dragFrom === null) return;
          ev.preventDefault();
          ev.stopPropagation();
          const from = dragFrom;
          dragFrom = null;
          let to = i + (after(ev) ? 1 : 0);
          const [moved] = cols.splice(from, 1);
          if (from < to) to--;
          cols.splice(to, 0, moved);
          this.openCol.set(e.id, to);
          this.changed("tree");
          draw();
        };
      });
      const add = strip.createEl("button", { cls: "phle-col-add", attr: { "aria-label": "Add a column" } });
      setIcon(add, "plus");
      add.onclick = () => {
        cols.push({ name: `Column ${cols.length + 1}` });
        this.openCol.set(e.id, cols.length - 1);
        this.changed("tree");
        draw();
      };
      const c = cols[open];
      if (!c) return;
      const panel = box.createDiv({ cls: "phle-col-panel" });
      new Setting(panel).setName("Header").addText((t) =>
        t.setValue(c.name).onChange((v) => {
          c.name = v;
          tabs[open]?.setText(v || `Column ${open + 1}`);
          this.changed("tree");
        }),
      );
      this.text(panel, "Reads", "The name in each row, for rows of a list (empty: the header). A list of values goes by position.", () => c.key, (v) => (c.key = v.trim() || undefined), c.name);
      this.formatBar(panel, c, "Format");
      new Setting(panel).addButton((b) =>
        b
          .setWarning()
          .setButtonText("Delete this column")
          .onClick(() => {
            cols.splice(open, 1);
            open = Math.max(0, open - 1);
            this.openCol.set(e.id, open);
            this.changed("tree");
            draw();
          }),
      );
    };
    draw();
    this.toggle(el, "Header row", "Shows the columns' headers above the rows.", () => !e.hideHeader, (v) => (e.hideHeader = v ? undefined : true));
    const header = {
      get format() {
        return e.headerFormat;
      },
      set format(v: TextFormat | undefined) {
        e.headerFormat = v;
      },
    };
    this.formatBar(el, header, "Header format");
  }

  /** Bold, italic, underline, strikethrough, size, color and alignment (of a text, field, button, table column or header). */
  private formatBar(el: HTMLElement, holder: { format?: TextFormat }, name = "Format") {
    const setting = new Setting(el).setName(name).setClass("phle-format-setting");
    const bar = setting.controlEl.createDiv({ cls: "phle-format" });
    const f = (): TextFormat => (holder.format ??= {});
    const tidy = () => {
      const x = holder.format;
      if (x) for (const k of Object.keys(x) as (keyof TextFormat)[]) if (!x[k]) delete x[k];
      if (x && !Object.keys(x).length) holder.format = undefined;
      this.changed("tree");
      draw();
    };
    const draw = () => {
      bar.empty();
      const flag = (k: "bold" | "italic" | "underline" | "strike", icon: string, tip: string) => {
        const b = bar.createEl("button", { cls: "phle-format-btn" + (holder.format?.[k] ? " is-active" : ""), attr: { "aria-label": tip } });
        setIcon(b, icon);
        b.onclick = () => {
          f()[k] = !holder.format?.[k];
          tidy();
        };
      };
      flag("bold", "bold", "Bold");
      flag("italic", "italic", "Italic");
      flag("underline", "underline", "Underline");
      flag("strike", "strikethrough", "Strikethrough");
      for (const [a, icon] of [["left", "align-left"], ["center", "align-center"], ["right", "align-right"]] as const) {
        const b = bar.createEl("button", { cls: "phle-format-btn" + (holder.format?.align === a ? " is-active" : ""), attr: { "aria-label": `Align ${a}` } });
        setIcon(b, icon);
        b.onclick = () => {
          f().align = holder.format?.align === a ? undefined : a;
          tidy();
        };
      }
      const size = bar.createEl("select", { cls: "dropdown phle-format-size", attr: { "aria-label": "Font size" } });
      const sizes: [string, string][] = [["", "Size"], ["0.75em", "Tiny"], ["0.85em", "Small"], ["1.15em", "Large"], ["1.4em", "Larger"], ["1.8em", "Huge"], ["2.4em", "Giant"]];
      const cur = holder.format?.size ?? "";
      if (cur && !sizes.some(([v]) => v === cur)) sizes.push([cur, cur]);
      for (const [v, n] of sizes) size.createEl("option", { value: v, text: n });
      size.value = cur;
      size.onchange = () => {
        f().size = size.value || undefined;
        tidy();
      };
      const color = bar.createEl("input", { cls: "phle-format-color", attr: { type: "color", "aria-label": "Color" } });
      color.value = /^#[0-9a-f]{6}$/i.test(holder.format?.color ?? "") ? holder.format!.color! : "#000000";
      if (!holder.format?.color) color.addClass("is-unset");
      color.onchange = () => {
        f().color = color.value;
        tidy();
      };
      const clear = bar.createEl("button", { cls: "phle-format-btn", attr: { "aria-label": "Clear the format" } });
      setIcon(clear, "eraser");
      clear.onclick = () => {
        holder.format = undefined;
        tidy();
      };
    };
    draw();
  }

  /**
   * Always visible, or toggleable by the DM: then a switch of the DM view (Session), and phones get
   * it only while it is on. A part's switch can also have the DM pick notes (open merchants, stashes…).
   */
  private visibility(el: HTMLElement, owner: { dmSwitch?: DmSwitch }, isPart: boolean) {
    const box = el.createDiv({ cls: "phle-visibility" });
    const draw = () => {
      box.empty();
      const sw = owner.dmSwitch;
      new Setting(box)
        .setName("Visibility")
        .setDesc(sw ? "A switch in the DM view (Session): phones get this only while it is on. Scripts read it as hub.values[key]." : "Shown whenever its Show when allows.")
        .addDropdown((d) =>
          d
            .addOptions({ always: "Always visible", dm: "Toggleable by the DM" })
            .setValue(sw ? "dm" : "always")
            .onChange((v) => {
              owner.dmSwitch = v === "dm" ? { key: newSwitchKey(this.parts, (owner as { name?: string; label?: string }).name ?? (owner as { label?: string }).label) } : undefined;
              this.changed("tree");
              draw();
            }),
        );
      if (!sw) return;
      this.text(box, "Switch key", "What scripts read: hub.values[key]. Parts and elements with the same key share one switch.", () => sw.key, (v) => (sw.key = v.trim()));
      this.text(box, "Label in the DM view", "Empty: the name of this.", () => sw.label, (v) => (sw.label = v.trim() || undefined));
      this.text(box, "Description", "", () => sw.desc, (v) => (sw.desc = v.trim() || undefined));
      this.buttons(box, "Buttons", () => sw.buttons, (b) => (sw.buttons = b));
      new Setting(box)
        .setName("DM also picks notes")
        .setDesc("Under the switch, the DM picks notes (e.g. the open merchants). Scripts read the list of paths as hub.values[notes key].")
        .addToggle((t) =>
          t.setValue(!!sw.notes).onChange((v) => {
            sw.notes = v ? { key: `${sw.key}Notes`, label: "Open notes" } : undefined;
            this.changed("tree");
            draw();
          }),
        );
      const n = sw.notes;
      if (!n) return;
      this.text(box, "Notes key", "hub.values[key] is the list of picked note paths.", () => n.key, (v) => (n.key = v.trim()));
      this.text(box, "Notes label", "", () => n.label, (v) => (n.label = v.trim() || undefined));
      this.text(box, "Notes with a block", "Only notes holding a code block of this language (empty: any note).", () => n.block, (v) => (n.block = v.trim() || undefined), "merchant");
      this.text(box, "In folder", "Only notes of this folder (empty: the whole vault).", () => n.folder, (v) => (n.folder = v.trim() || undefined));
      this.buttons(box, "Buttons on each note", () => n.buttons, (b) => (n.buttons = b));
    };
    draw();
  }

  /** Buttons next to a switch, each running an action as the DM: one per line, icon | tooltip | action | args as JSON. */
  private buttons(el: HTMLElement, name: string, get: () => SwitchButton[] | undefined, set: (b: SwitchButton[] | undefined) => void) {
    new Setting(el)
      .setName(name)
      .setDesc("Each runs an action as the DM. One per line: icon | tooltip | action | args as JSON (optional), e.g. refresh-cw | Restock | restock. On a note, the action also gets { note }.")
      .addTextArea((x) => {
        x.setValue((get() ?? []).map((b) => [b.icon, b.tip, b.action, b.args ? JSON.stringify(b.args) : ""].join(" | ").replace(/ \| $/, "")).join("\n")).onChange((v) => {
          const out: SwitchButton[] = [];
          let bad = false;
          for (const line of v.split("\n").map((l) => l.trim()).filter(Boolean)) {
            const [icon, tip, action, ...rest] = line.split("|").map((p) => p.trim());
            let args: Record<string, unknown> | undefined;
            try {
              args = rest.join("|").trim() ? (JSON.parse(rest.join("|")) as Record<string, unknown>) : undefined;
            } catch {
              bad = true;
            }
            if (action) out.push({ icon: icon ?? "", tip: tip ?? action, action, ...(args ? { args } : {}) });
          }
          x.inputEl.toggleClass("player-hub-invalid", bad);
          set(out.length ? out : undefined);
          this.changed("none");
        });
        x.inputEl.rows = 2;
      });
  }

  private number(el: HTMLElement, name: string, desc: string, get: () => number | undefined, set: (v: number | undefined) => void) {
    new Setting(el)
      .setName(name)
      .setDesc(desc)
      .addText((x) => {
        x.inputEl.type = "number";
        x.setValue(get() ? String(get()) : "").onChange((v) => {
          const n = parseInt(v, 10);
          set(n > 0 ? n : undefined);
          this.changed("none");
        });
      });
  }
}

/** Sensible first values of a new element. */
function defaults(type: ElementType): Partial<LayoutElement> {
  switch (type) {
    case "group":
      return { style: "card" };
    case "text":
      return { label: "Text" };
    case "button":
      return { label: "Button", script: "ctx.tap(() => ctx.toast(\"Tapped\"));" };
    case "field":
      return { label: "Label", display: "inline" };
    case "list":
      return { empty: "Empty" };
    case "script":
      return { script: "const { h } = ctx;\nctx.el.append(h(\"div\", { class: \"ph-card\", text: \"Hello\" }));" };
    case "collapse":
      return { label: "More" };
    default:
      return {};
  }
}

function kindIcon(kind: string): string {
  return kind === "table" ? "table" : kind === "image" ? "image" : kind === "heading" ? "heading" : kind === "traits" ? "list" : "text-cursor-input";
}

function sourceText(p: LayoutPart): string {
  if (p.source === "block") return `Block · ${p.block || "statblock"}${p.statblock ? ` · ${p.statblock}` : ""}`;
  if (p.source === "action") return p.action ? `Action · ${p.action}` : "Action (none chosen)";
  return "";
}

/** What a tree row says of an element. */
/** One line for a folded action: "Tap → Show / hide: Text: Details". */
function actionSummary(a: ElementAction, targets: Record<string, string>): string {
  const name = (id?: string) => (id ? (targets[id] ?? "(removed)").replace(/^\u00a0+/, "") : "…");
  const effect = a.effect ?? "none";
  let what: string = EFFECTS[effect];
  if (effect === "show" || effect === "hide" || effect === "toggle" || effect === "scroll") what += `: ${name(a.target)}`;
  else if (effect === "link") what = `Link ${a.link ?? "…"}`;
  else if (effect === "action") what = `Action ${a.action ?? "…"}`;
  else if (effect === "part") what = `${a.fnOf === "target" ? "Its" : "Part's"} ${a.fn ?? "…"}()`;
  const drop = a.trigger === "drag" ? ` onto ${(a.dropOn ?? []).map(name).join(", ") || "…"}` : "";
  return `${TRIGGERS[a.trigger] ?? a.trigger}${drop} → ${what}${a.script?.trim() ? " + script" : ""}`;
}

function summary(e: LayoutElement): string {
  const bits: string[] = [];
  if (e.label) bits.push(e.type === "text" ? `"${e.label}"` : e.label);
  if (e.path) bits.push(e.type === "list" ? `each of ${e.path}` : e.path);
  if (e.piece) {
    const [k, n] = e.piece.split(":");
    bits.push(`${PIECE_KINDS[k as PieceKind]?.name ?? k} ${n}`);
  }
  if (e.style) bits.push(`[${e.style}]`);
  return bits.join(" · ");
}

/** Whether the element `id` is inside `e`. */
function isInside(e: LayoutElement, id: string): boolean {
  return [...allElements(e.children ?? [])].some((x) => x.id === id);
}

/** The layouts of the Fantasy Statblocks plugin (from the running plugin, or its saved data). */
export async function fantasyLayouts(app: App): Promise<FsLayout[]> {
  // Lists or objects keyed by id, depending on the plugin's version.
  type FsList = FsLayout[] | Record<string, FsLayout>;
  type FsData = { layouts?: FsList; defaultLayouts?: FsList };
  const list = (v: FsList | undefined): FsLayout[] => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []);
  const plugin = (app as unknown as { plugins?: { plugins?: Record<string, { settings?: FsData; data?: FsData }> } }).plugins?.plugins?.["obsidian-5e-statblocks"];
  let data: FsData | undefined = plugin?.settings ?? plugin?.data;
  if (!data) {
    try {
      data = JSON.parse(await app.vault.adapter.read(`${app.vault.configDir}/plugins/obsidian-5e-statblocks/data.json`)) as FsData;
    } catch {
      data = {};
    }
  }
  const seen = new Set<string>();
  return [...list(data.layouts), ...list(data.defaultLayouts)].filter((l) => l?.name && Array.isArray(l.blocks) && !seen.has(l.name) && !!seen.add(l.name));
}

/** A switch key not yet used in this layout, from a name ("Open shops" → openShops). */
function newSwitchKey(parts: LayoutPart[], name?: string): string {
  const base =
    (name ?? "")
      .replace(/\{[^}]*\}/g, "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : ""))
      .replace(/^[^a-z]+/, "") || "switch";
  const used = new Set(layoutSwitches([{ parts }]).map((x) => x.key));
  let key = base;
  for (let i = 2; used.has(key); i++) key = `${base}${i}`;
  return key;
}
