/**
 * The visual editor of a tab's layout: its parts (each with a data source) and their elements,
 * arranged by drag and drop. Fields of a Fantasy Statblocks layout can be placed as elements.
 */
import { Modal, Notice, Setting, setIcon, type App } from "obsidian";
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
  type ElementType,
  type LayoutElement,
  type LayoutPart,
  type TabLayout,
} from "../layout/model";
import { fieldElement, fsFields, fsToElements, type FsLayout } from "../layout/fantasy";
import { PART_EXAMPLES, examplePart } from "../kit/layouts";
import { layoutSwitches } from "../layout/switches";
import type { SwitchButton } from "../scripts/api";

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
  /** What is being dragged: an element of the tree, or something new from the palette. */
  private dragging: { id: string } | { make: () => LayoutElement } | null = null;

  constructor(app: App, private o: LayoutEditorOptions) {
    super(app);
  }

  async onOpen() {
    this.modalEl.addClass("player-hub-layout-editor");
    this.titleEl.setText(`Layout: ${this.o.title}`);
    const main = this.contentEl.createDiv({ cls: "phle-main" });
    this.paletteEl = main.createDiv({ cls: "phle-palette" });
    this.treeEl = main.createDiv({ cls: "phle-tree" });
    this.inspectorEl = main.createDiv({ cls: "phle-inspector" });
    if (this.o.layout.parts[0]) this.sel = { part: this.o.layout.parts[0], el: null };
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
    this.contentEl.empty();
    this.o.onDone?.();
  }

  private get parts() {
    return this.o.layout.parts;
  }

  private changed(redraw: "tree" | "all" | "none" = "tree") {
    this.o.onChange();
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
    if (i < 0) return false;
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
    this.parts.splice(0, this.parts.length, ...prev);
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
    const fs = part?.source === "statblock" && part.statblock ? this.fsLayouts.find((l) => l.name === part.statblock) : undefined;
    if (part?.source === "statblock") {
      el.createDiv({ cls: "phle-head", text: "Statblock fields" });
      if (!fs) el.createDiv({ cls: "phle-hint", text: "Choose this part's Fantasy Statblocks layout (on the right) to list its fields." });
      else {
        el.createDiv({ cls: "phle-hint", text: `From "${fs.name}". Each is placed as the element that suits it.` });
        const list = el.createDiv({ cls: "phle-chips" });
        for (const f of fsFields(fs)) this.chip(list, kindIcon(f.kind), f.label, `${f.key} (${f.kind})`, () => fieldElement(f));
      }
    }
  }

  private chip(parent: HTMLElement, icon: string, text: string, tip: string, make: () => LayoutElement): HTMLElement {
    const chip = parent.createDiv({ cls: "phle-chip", attr: { draggable: "true", "aria-label": tip } });
    setIcon(chip.createSpan({ cls: "phle-chip-icon" }), icon);
    chip.createSpan({ text });
    chip.onclick = () => this.add(make());
    chip.ondragstart = (e) => {
      this.dragging = { make };
      e.dataTransfer?.setData("text/plain", text);
    };
    chip.ondragend = () => (this.dragging = null);
    return chip;
  }

  /** Adds an element where the selection says: into a selected container, after a selected element, or at the end of the part. */
  private add(e: LayoutElement) {
    let part = this.sel?.part;
    if (!part) {
      part = this.parts[this.parts.length - 1];
      if (!part) {
        part = newPart("Part 1");
        this.parts.push(part);
      }
    }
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

  /**
   * Pastes a copy: an element goes where Add puts one (into a selected container, after a selected
   * element; after the element it was copied from); a part goes after the selected part.
   */
  private paste(): boolean {
    if (!copied) return false;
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

  private drawTree() {
    const el = this.treeEl;
    el.empty();
    if (!this.parts.length) el.createDiv({ cls: "phle-hint", text: "No parts: the tab shows its text as in the vault. Add a part below." });
    this.parts.forEach((part, i) => {
      const box = el.createDiv({ cls: "phle-part" + (this.sel?.part === part && !this.sel.el ? " is-selected" : "") });
      const head = box.createDiv({ cls: "phle-part-head" });
      setIcon(head.createSpan({ cls: "phle-row-icon" }), part.source === "statblock" ? "scroll-text" : part.source === "action" ? "zap" : "square");
      head.createSpan({ cls: "phle-part-name", text: part.name || "(unnamed part)" });
      head.createSpan({ cls: "phle-row-desc", text: sourceText(part) });
      if (part.dmSwitch?.key) setIcon(head.createSpan({ cls: "phle-row-marks", attr: { "aria-label": `Toggled by the DM (${part.dmSwitch.key})` } }), "toggle-right");
      const btns = head.createSpan({ cls: "phle-row-btns" });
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
      const list = box.createDiv({ cls: "phle-elements" });
      for (const e of part.elements) this.drawRow(list, part, e, 0);
      // Dropped below the last element: last in the part.
      const end = box.createDiv({ cls: "phle-end", text: part.elements.length ? "" : "Empty: add elements from the left." });
      this.dropZone(end, (moved) => part.elements.push(moved), part);
    });
    this.drawAddPart(el);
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
    this.sel = { part: part ?? this.parts.find((p) => [...allElements(p.elements)].includes(moved))!, el: moved };
    this.changed("all");
  }

  private drawAddPart(el: HTMLElement) {
    new Setting(el).setName("Add a part").addDropdown((d) => {
      d.addOption("", "Choose…");
      d.addOption("empty", "Empty part");
      d.addOption("statblock", "Statblock part (Fantasy Statblocks fields)");
      for (const [id, ex] of Object.entries(PART_EXAMPLES)) d.addOption(`example:${id}`, `Example: ${ex.name}`);
      this.o.others.forEach((other, i) => other.layout.parts.forEach((p, j) => d.addOption(`copy:${i}:${j}`, `Copy of ${p.name || "(unnamed)"} (${other.label})`)));
      d.onChange((v) => {
        if (!v) return;
        let part: LayoutPart | null = null;
        if (v === "empty") part = newPart(`Part ${this.parts.length + 1}`);
        else if (v === "statblock") part = newPart("Statblock", { source: "statblock", statblock: this.fsLayouts[0]?.name });
        else if (v.startsWith("example:")) part = examplePart(v.slice(8));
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
          .onClick(() => {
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
            this.parts[i] = ex;
            this.sel = { part: ex, el: null };
            this.changed("all");
          }),
      )
      .addExtraButton((b) =>
        b
          .setIcon("trash")
          .setTooltip("Delete this part")
          .onClick(() => this.deletePart(part)),
      );

    new Setting(el)
      .setName("Data")
      .setDesc("What its elements read.")
      .addDropdown((d) =>
        d
          .addOptions({ none: "Nothing", statblock: "The statblock in the tab", action: "An action's result" })
          .setValue(part.source ?? "none")
          .onChange((v) => {
            part.source = v as LayoutPart["source"];
            if (part.source === "statblock" && !part.statblock) part.statblock = this.fsLayouts[0]?.name;
            this.changed("all");
          }),
      );
    if (part.source === "statblock") {
      new Setting(el)
        .setName("Fantasy Statblocks layout")
        .setDesc(this.fsLayouts.length ? "Its fields are listed on the left, to place where you want." : "No Fantasy Statblocks layouts found (is that plugin on?).")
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
      el.createDiv({ cls: "phle-hint", text: "Fields marked editable are written back into the note's statblock when a player changes them." });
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
      )
      .addDropdown((d) => {
        // Change the type, keeping what applies.
        for (const [t, i] of Object.entries(ELEMENT_TYPES)) if (t !== "script" || this.o.developer || e.type === "script") d.addOption(t, i.name);
        d.setValue(e.type).onChange((v) => {
          e.type = v as ElementType;
          if (ELEMENT_TYPES[e.type].container) e.children ??= [];
          else if (e.children && !e.children.length) delete e.children;
          this.changed("all");
        });
      });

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
        part.source === "statblock" ? "Players can change it from the phone; it is written into the note's statblock." : "Only fields of a statblock part (and named by a plain path) can be changed.",
        () => !!e.editable,
        (v) => (e.editable = v || undefined),
      );
    }
    if (t === "table") {
      this.text(el, "Headers", "Comma separated.", () => e.headers, (v) => (e.headers = v || undefined), "Force, Dextérité");
      this.text(el, "When empty", "", () => e.fallback, (v) => (e.fallback = v || undefined), "—");
    }
    if (t === "bar") this.text(el, "Maximum", EXPR_HELP, () => e.max, (v) => (e.max = v.trim() || undefined), "me.max");
    if (t === "grid") this.number(el, "Columns", "None: as many as fit.", () => e.columns, (v) => (e.columns = v));
    if (t === "collapse") this.toggle(el, "Open at first", "", () => !!e.open, (v) => (e.open = v || undefined));
    if (t === "note") this.toggle(el, "Hide statblocks", "When they are drawn by elements of this layout.", () => !!e.hideStatblocks, (v) => (e.hideStatblocks = v || undefined));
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

  /** Bold, italic, underline, strikethrough, size, color and alignment of a text, field or button. */
  private formatBar(el: HTMLElement, e: LayoutElement) {
    const setting = new Setting(el).setName("Format").setClass("phle-format-setting");
    const bar = setting.controlEl.createDiv({ cls: "phle-format" });
    const f = (): TextFormat => (e.format ??= {});
    const tidy = () => {
      const x = e.format;
      if (x) for (const k of Object.keys(x) as (keyof TextFormat)[]) if (!x[k]) delete x[k];
      if (x && !Object.keys(x).length) delete e.format;
      this.changed("tree");
      draw();
    };
    const draw = () => {
      bar.empty();
      const flag = (k: "bold" | "italic" | "underline" | "strike", icon: string, tip: string) => {
        const b = bar.createEl("button", { cls: "phle-format-btn" + (e.format?.[k] ? " is-active" : ""), attr: { "aria-label": tip } });
        setIcon(b, icon);
        b.onclick = () => {
          f()[k] = !e.format?.[k];
          tidy();
        };
      };
      flag("bold", "bold", "Bold");
      flag("italic", "italic", "Italic");
      flag("underline", "underline", "Underline");
      flag("strike", "strikethrough", "Strikethrough");
      for (const [a, icon] of [["left", "align-left"], ["center", "align-center"], ["right", "align-right"]] as const) {
        const b = bar.createEl("button", { cls: "phle-format-btn" + (e.format?.align === a ? " is-active" : ""), attr: { "aria-label": `Align ${a}` } });
        setIcon(b, icon);
        b.onclick = () => {
          f().align = e.format?.align === a ? undefined : a;
          tidy();
        };
      }
      const size = bar.createEl("select", { cls: "dropdown phle-format-size", attr: { "aria-label": "Font size" } });
      const sizes: [string, string][] = [["", "Size"], ["0.75em", "Tiny"], ["0.85em", "Small"], ["1.15em", "Large"], ["1.4em", "Larger"], ["1.8em", "Huge"], ["2.4em", "Giant"]];
      const cur = e.format?.size ?? "";
      if (cur && !sizes.some(([v]) => v === cur)) sizes.push([cur, cur]);
      for (const [v, n] of sizes) size.createEl("option", { value: v, text: n });
      size.value = cur;
      size.onchange = () => {
        f().size = size.value || undefined;
        tidy();
      };
      const color = bar.createEl("input", { cls: "phle-format-color", attr: { type: "color", "aria-label": "Color" } });
      color.value = /^#[0-9a-f]{6}$/i.test(e.format?.color ?? "") ? e.format!.color! : "#000000";
      if (!e.format?.color) color.addClass("is-unset");
      color.onchange = () => {
        f().color = color.value;
        tidy();
      };
      const clear = bar.createEl("button", { cls: "phle-format-btn", attr: { "aria-label": "Clear the format" } });
      setIcon(clear, "eraser");
      clear.onclick = () => {
        delete e.format;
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
      if (!isPart) return;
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
  if (p.source === "statblock") return p.statblock ? `Statblock · ${p.statblock}` : "Statblock";
  if (p.source === "action") return p.action ? `Action · ${p.action}` : "Action (none chosen)";
  return "";
}

/** What a tree row says of an element. */
function summary(e: LayoutElement): string {
  const bits: string[] = [];
  if (e.label) bits.push(e.type === "text" ? `"${e.label}"` : e.label);
  if (e.path) bits.push(e.type === "list" ? `each of ${e.path}` : e.path);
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
