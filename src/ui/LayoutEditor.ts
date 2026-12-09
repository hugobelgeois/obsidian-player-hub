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
  type ElementType,
  type LayoutElement,
  type LayoutPart,
  type TabLayout,
} from "../layout/model";
import { fieldElement, fsFields, fsToElements, type FsLayout } from "../layout/fantasy";
import { PART_EXAMPLES, examplePart } from "../kit/layouts";

export interface LayoutEditorOptions {
  /** Shown in the title: the page and the tab. */
  title: string;
  layout: TabLayout;
  /** Layouts of the other tabs, to copy parts from. */
  others: { label: string; layout: TabLayout }[];
  /** Names of the actions (Settings → Scripts → Actions), for action sources. */
  actions: string[];
  /** Called after every change (the caller saves). */
  onChange: () => void;
  /** Called when the editor closes. */
  onDone?: () => void;
}

type Selection = { part: LayoutPart; el: LayoutElement | null } | null;

/** Help shown under the script fields. */
const ELEMENT_SCRIPT_HELP =
  "Runs once the element is drawn. ctx.el (the element), ctx.value (its value), ctx.item / ctx.parent / ctx.index (in a list), ctx.data (the part's data), ctx.part (what the setup returned), ctx.tap(fn), ctx.drag(data, label), ctx.drop({ accept, drop }), ctx.set(value) (statblock fields), ctx.h, ctx.ui, ctx.get / ctx.call (actions), ctx.toast, ctx.roll, ctx.store.";
const SETUP_HELP =
  "Runs before the elements: what it returns is ctx.part for their scripts, and `part` in their expressions (helpers, sheets, actions). ctx.data is the part's data.";
const EXPR_HELP = "JavaScript: a statblock field (hp, stats[0]), a name of the action's result (me.purse), item.… in a list, data for all of it.";

export class LayoutEditor extends Modal {
  private sel: Selection = null;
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

  onClose() {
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
    this.drawAll();
  }

  // ---------- palette ----------

  private drawPalette() {
    const el = this.paletteEl;
    el.empty();
    el.createDiv({ cls: "phle-head", text: "Elements" });
    el.createDiv({ cls: "phle-hint", text: "Click to add to the selection, or drag into the tree." });
    const grid = el.createDiv({ cls: "phle-chips" });
    for (const [type, info] of Object.entries(ELEMENT_TYPES) as [ElementType, (typeof ELEMENT_TYPES)[ElementType]][]) {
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
    const row = parent.createDiv({ cls: "phle-row" + (this.sel?.el === e ? " is-selected" : ""), attr: { draggable: "true" } });
    row.style.paddingLeft = `${8 + depth * 18}px`;
    setIcon(row.createSpan({ cls: "phle-row-icon" }), info.icon);
    row.createSpan({ cls: "phle-row-type", text: info.name });
    row.createSpan({ cls: "phle-row-desc", text: summary(e) });
    const marks = row.createSpan({ cls: "phle-row-marks" });
    if (e.when?.trim()) setIcon(marks.createSpan({ attr: { "aria-label": `Shown when ${e.when}` } }), "eye");
    if (e.editable) setIcon(marks.createSpan({ attr: { "aria-label": "Editable" } }), "pencil");
    if (e.script?.trim() || e.file) setIcon(marks.createSpan({ attr: { "aria-label": "Has a script" } }), "code");
    row.onclick = (ev) => {
      ev.stopPropagation();
      this.select({ part, el: e });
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
          .onClick(() => {
            this.parts.splice(i, 1);
            this.sel = this.parts[0] ? { part: this.parts[0], el: null } : null;
            this.changed("all");
          }),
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
      this.text(el, "Arguments", "JSON, e.g. {\"page\": 2}. Empty: none.", () => part.args, (v) => (part.args = v.trim() || undefined), "{}");
    }
    this.toggle(el, "Only on the player's own note", "Hidden on notes of other characters.", () => !!part.ownOnly, (v) => (part.ownOnly = v || undefined));
    this.text(el, "Show when", `Shown only when this is true. ${EXPR_HELP}`, () => part.when, (v) => (part.when = v.trim() || undefined));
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
          p.list.splice(p.index, 1);
          this.sel = { part, el: null };
          this.changed("all");
        }),
      )
      .addDropdown((d) => {
        // Change the type, keeping what applies.
        for (const [t, i] of Object.entries(ELEMENT_TYPES)) d.addOption(t, i.name);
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
    if (t === "script") this.text(el, "Vault file", "Optional: a .js file run instead of the script below.", () => e.file, (v) => (e.file = v.trim() || undefined), "Scripts/part.js");

    this.text(el, "Show when", `Shown only when this is true. ${EXPR_HELP}`, () => e.when, (v) => (e.when = v.trim() || undefined), "item.equipped");
    this.text(
      el,
      "Style",
      "card, title, muted, big, bold, accent, small, right, center, tag, end, wide, h1, h2, h3, or classes of the part's CSS. May hold {expressions}.",
      () => e.style,
      (v) => (e.style = v.trim() || undefined),
      "card",
    );
    this.code(el, t === "script" ? "Script" : "Script (optional)", ELEMENT_SCRIPT_HELP, () => e.script, (v) => (e.script = v.trim() ? v : undefined), t === "script" ? 14 : 6);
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
