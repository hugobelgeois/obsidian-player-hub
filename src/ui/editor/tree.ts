/** The middle column's Elements list: parts and their elements, moved by drag and drop. */
import { Setting, setIcon } from "obsidian";
import { ELEMENT_TYPES, allElements, clonePart, findParent, newPart, TRIGGERS, type LayoutElement, type LayoutPart } from "../../layout/model";
import { PART_EXAMPLES, examplePart } from "../../kit/layouts";
import { globalElementName } from "../../layout/globals";
import type { LayoutEditor } from "../LayoutEditor";
import { sourceText, summary, isInside, insideTest } from "./helpers";
import { drawInspector } from "./inspector";
import { drawLive, stopLive } from "./live";
import { drawPalette, bindDropped, bind } from "./palette";
import { canLink, editorLinks, linkCarried, linkDropped, linkHandle } from "./links";

/** The middle column: the list of elements, or the live view. */
export function drawTree(ed: LayoutEditor) {
  drawModeBar(ed);
  if (ed.mode === "live") drawLive(ed);
  else drawList(ed);
}

function drawModeBar(ed: LayoutEditor) {
  const bar = ed.modeEl;
  bar.empty();
  const seg = bar.createDiv({ cls: "phle-seg" });
  for (const [m, icon, text] of [["tree", "list-tree", "Elements"], ["live", "smartphone", "Live"]] as const) {
    const b = seg.createEl("button", { cls: ed.mode === m ? "is-active" : "" });
    setIcon(b.createSpan(), icon);
    b.createSpan({ text });
    b.onclick = () => {
      if (ed.mode === m) return;
      ed.mode = m;
      stopLive(ed);
      ed.liveKey = "";
      ed.treeEl.empty();
      drawTree(ed);
    };
  }
  if (ed.mode !== "live" || !ed.o.preview) return;
  const notes = ed.o.preview.notes;
  if (notes.length) {
    const sel = bar.createEl("select", { cls: "dropdown phle-live-note", attr: { "aria-label": "Note drawn" } });
    for (const n of notes) sel.createEl("option", { value: n.path, text: n.title });
    sel.value = ed.liveNote;
    sel.onchange = () => {
      ed.liveNote = sel.value;
      drawLive(ed);
      drawPalette(ed);
    };
  }
  const reload = bar.createEl("button", { cls: "phle-format-btn", attr: { "aria-label": "Read the note and the actions again" } });
  setIcon(reload, "refresh-cw");
  reload.onclick = () => {
    ed.liveData.clear();
    ed.partData.clear();
    ed.contexts.clear();
    ed.blockData.clear();
    ed.vaultLangs = null;
    ed.liveKey = "";
    drawLive(ed);
    drawPalette(ed);
  };
}

/** What every row of one drawing of the list asks: worked out once, not per row. */
interface RowView {
  selected: Set<LayoutElement>;
  /** Whether the selected element is inside this one. */
  holdsSel: (e: LayoutElement) => boolean;
  /** Ids linked by actions (both ways), those of the selected element, and the rows (and part titles) drawn per id. */
  links: Map<string, Set<string>>;
  selLinks: Set<string>;
  rows: Map<string, HTMLElement[]>;
}

/** Hovering a row lights up the rows linked to it by actions. */
function hoverLinks(view: RowView, row: HTMLElement, id: string) {
  const lit = () => [...(view.links.get(id) ?? [])].flatMap((x) => view.rows.get(x) ?? []);
  row.addEventListener("mouseenter", () => lit().forEach((r) => r.addClass("is-hover-linked")));
  row.addEventListener("mouseleave", () => lit().forEach((r) => r.removeClass("is-hover-linked")));
}

function addRow(view: RowView, id: string, row: HTMLElement) {
  (view.rows.get(id) ?? view.rows.set(id, []).get(id)!).push(row);
  if (view.selLinks.has(id)) row.addClass("is-linked");
}

export function drawList(ed: LayoutEditor) {
  const el = ed.treeEl;
  el.empty();
  const sel = ed.sel?.el;
  const links = editorLinks(ed);
  const selId = sel?.id ?? (ed.sel && !ed.sel.el ? ed.sel.part.id : undefined);
  const view: RowView = { selected: new Set(ed.selected()), holdsSel: sel ? insideTest(sel.id) : () => false, links, selLinks: (selId && links.get(selId)) || new Set(), rows: new Map() };
  if (!ed.parts.length) el.createDiv({ cls: "phle-hint", text: "No parts: the tab shows its text as in the vault. Add a part below." });
  ed.parts.forEach((part, i) => {
    // Folded unless opened, or holding the selected element.
    const open = ed.openParts.has(part.id) || (ed.sel?.part === part && !!ed.sel.el);
    const box = el.createDiv({ cls: "phle-part" + (ed.sel?.part === part && !ed.sel.el ? " is-selected" : "") + (open ? "" : " is-folded") });
    const head = box.createDiv({ cls: "phle-part-head" });
    addRow(view, part.id, head);
    hoverLinks(view, head, part.id);
    const fold = head.createSpan({ cls: "phle-part-fold", attr: { "aria-label": open ? "Fold" : "Unfold" } });
    setIcon(fold, open ? "chevron-down" : "chevron-right");
    fold.onclick = (ev) => {
      ev.stopPropagation();
      if (open) {
        ed.openParts.delete(part.id);
        if (ed.sel?.part === part && ed.sel.el) ed.sel = { part, el: null };
      } else ed.openParts.add(part.id);
      drawTree(ed);
      drawInspector(ed);
    };
    setIcon(head.createSpan({ cls: "phle-row-icon" }), part.source === "block" ? "scroll-text" : part.source === "action" ? "zap" : "square");
    head.createSpan({ cls: "phle-part-name", text: part.name || "(unnamed part)" });
    head.createSpan({ cls: "phle-row-desc", text: sourceText(part) });
    if (part.dmSwitch?.key) setIcon(head.createSpan({ cls: "phle-row-marks", attr: { "aria-label": `Toggled by the DM (${part.dmSwitch.key})` } }), "toggle-right");
    const btns = head.createSpan({ cls: "phle-row-btns" });
    iconBtn(btns, "arrow-up", "Move up", i === 0, () => {
      [ed.parts[i - 1], ed.parts[i]] = [ed.parts[i], ed.parts[i - 1]];
      ed.changed();
    });
    iconBtn(btns, "arrow-down", "Move down", i === ed.parts.length - 1, () => {
      [ed.parts[i + 1], ed.parts[i]] = [ed.parts[i], ed.parts[i + 1]];
      ed.changed();
    });
    head.onclick = () => ed.select({ part, el: null });
    // Dropped on a part's title: first in the part.
    dropZone(ed, head, (moved) => part.elements.unshift(moved), part);
    if (!open) {
      head.createSpan({ cls: "phle-part-count", text: `${part.elements.length} element${part.elements.length === 1 ? "" : "s"}` });
      return;
    }
    const list = box.createDiv({ cls: "phle-elements" });
    for (const e of part.elements) drawRow(ed, view, list, part, e, 0, part.elements);
    // Dropped below the last element: last in the part.
    const end = box.createDiv({ cls: "phle-end", text: part.elements.length ? "" : "Empty: add elements from the left." });
    dropZone(ed, end, (moved) => part.elements.push(moved), part);
  });
  if (!ed.o.globalOnly) drawAddPart(ed, el);
}

/** `holder`: the list holding it (an element used twice is moved from where it was grabbed). */
function drawRow(ed: LayoutEditor, view: RowView, parent: HTMLElement, part: LayoutPart, e: LayoutElement, depth: number, holder: LayoutElement[]) {
  const info = ELEMENT_TYPES[e.type];
  const row = parent.createDiv({ cls: "phle-row" + (view.selected.has(e) ? " is-selected" : ""), attr: { draggable: "true" } });
  row.style.paddingLeft = `${8 + depth * 18}px`;
  addRow(view, e.id, row);
  hoverLinks(view, row, e.id);
  setIcon(row.createSpan({ cls: "phle-row-icon" }), info.icon);
  row.createSpan({ cls: "phle-row-type", text: info.name });
  row.createSpan({ cls: "phle-row-desc", text: summary(e) });
  const marks = row.createSpan({ cls: "phle-row-marks" });
  if (e.global && e !== ed.o.globalElement) {
    const link = marks.createSpan({ cls: "phle-linked", attr: { "aria-label": `Global element "${globalElementName(e)}": editing it changes it everywhere. Click to unlink (a copy of its own here).` } });
    setIcon(link, "link");
    link.onclick = (ev) => {
      ev.stopPropagation();
      ed.unlinkElement(part, e);
    };
  }
  if (e.dmSwitch?.key) setIcon(marks.createSpan({ attr: { "aria-label": `Toggled by the DM (${e.dmSwitch.key})` } }), "toggle-right");
  if (e.when?.trim()) setIcon(marks.createSpan({ attr: { "aria-label": `Shown when ${e.when}` } }), "eye");
  if (e.startHidden) setIcon(marks.createSpan({ attr: { "aria-label": "Hidden until an action shows it" } }), "eye-off");
  if (e.actions?.length) linkHandle(ed, marks, e);
  // The menus its actions open: a click edits one.
  for (const id of new Set((e.actions ?? []).filter((a) => a.effect === "menu" && a.menu).map((a) => a.menu!))) {
    const m = ed.o.menus?.find((x) => x.id === id);
    const icon = marks.createSpan({ cls: "phle-menu-mark" + (m ? "" : " is-gone"), attr: { "aria-label": m ? `Opens the menu "${m.name}"${m !== ed.o.menu && ed.o.openMenu ? ": click to edit it" : ""}` : "Opens a menu that no longer exists" } });
    setIcon(icon, "app-window");
    if (m && m !== ed.o.menu && ed.o.openMenu)
      icon.onclick = (ev) => {
        ev.stopPropagation();
        ed.o.openMenu!(m);
      };
  }
  if (e.editable) setIcon(marks.createSpan({ attr: { "aria-label": "Editable" } }), "pencil");
  if (e.script?.trim() || e.file) setIcon(marks.createSpan({ attr: { "aria-label": "Has a script" } }), "code");
  row.onclick = (ev) => {
    ev.stopPropagation();
    ed.clickRow(ev, part, e);
  };
  // Shift+click would select the text of the rows.
  row.onmousedown = (ev) => {
    if (ev.shiftKey) ev.preventDefault();
  };
  row.ondragstart = (ev) => {
    ev.stopPropagation();
    ed.dragging = { id: e.id, from: holder };
    ev.dataTransfer?.setData("text/plain", e.id);
  };
  row.ondragend = () => (ed.dragging = null);
  // Drop: on the top quarter before it, the bottom quarter after it, the middle inside (containers).
  const zone = (ev: DragEvent) => dropZoneOf(row, ev, info.container);
  row.ondragover = (ev) => {
    // An element's ⚡: this one would trigger its action.
    if (linkCarried(ed)) {
      if (!canLink(ed, part, e)) return;
      ev.preventDefault();
      ev.stopPropagation();
      row.addClass("drop-link");
      return;
    }
    if (!ed.dragging || ("id" in ed.dragging && (ed.dragging.id === e.id || isInside(e, ed.dragging.id)))) return;
    ev.preventDefault();
    ev.stopPropagation();
    row.removeClass("drop-before", "drop-after", "drop-inside");
    row.addClass(`drop-${zone(ev)}`);
  };
  row.ondragleave = () => row.removeClass("drop-before", "drop-after", "drop-inside", "drop-link");
  row.ondrop = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    row.removeClass("drop-before", "drop-after", "drop-inside", "drop-link");
    if (linkCarried(ed)) return linkDropped(ed, part, e, ev);
    if (bindDropped(ed, part, e)) return;
    dropBeside(ed, part, e, zone(ev));
  };
  // Every element holding others folds; a linked global element is folded unless opened. Holding the selection: open.
  const fold = createSpan({ cls: "phle-part-fold" });
  row.prepend(fold);
  if (e.children?.length) {
    const linked = !!e.global && e !== ed.o.globalElement;
    const sel = ed.sel?.el;
    const open = (!!sel && sel !== e && view.holdsSel(e)) || (linked ? ed.openEls.has(e.id) : !ed.closedEls.has(e.id));
    fold.setAttr("aria-label", open ? "Fold" : "Unfold");
    setIcon(fold, open ? "chevron-down" : "chevron-right");
    fold.onclick = (ev) => {
      ev.stopPropagation();
      const set = linked ? ed.openEls : ed.closedEls;
      if (set.has(e.id)) set.delete(e.id);
      else set.add(e.id);
      drawTree(ed);
    };
    if (!open) {
      const n = [...allElements(e.children ?? [])].length;
      marks.createSpan({ cls: "phle-part-count", text: `${n} element${n === 1 ? "" : "s"}` });
      return;
    }
  }
  for (const c of e.children ?? []) drawRow(ed, view, parent, part, c, depth + 1, e.children!);
}

/** A place to drop on (a part's title, the end of a part). */
export function dropZone(ed: LayoutEditor, el: HTMLElement, put: (e: LayoutElement) => void, part: LayoutPart) {
  el.ondragover = (ev) => {
    if (!ed.dragging || linkCarried(ed)) return;
    ev.preventDefault();
    el.addClass("drop-inside");
  };
  el.ondragleave = () => el.removeClass("drop-inside");
  el.ondrop = (ev) => {
    ev.preventDefault();
    el.removeClass("drop-inside");
    drop(ed, put, part);
  };
}

/** Puts what is dragged where `put` says: a new element, or one taken out of its place. */
export function drop(ed: LayoutEditor, put: (e: LayoutElement) => void, part: LayoutPart | undefined) {
  const d = ed.dragging;
  ed.dragging = null;
  if (!d || "link" in d) return;
  ed.remember();
  let moved: LayoutElement;
  if ("make" in d) moved = d.make();
  else {
    let found: LayoutElement | null = null;
    const i = d.from?.findIndex((x) => x.id === d.id) ?? -1;
    if (d.from && i >= 0) found = d.from.splice(i, 1)[0];
    else for (const p of ed.parts) {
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
  if (ed.looped()) {
    ed.undoLast();
    ed.redo.pop();
    return;
  }
  const into = part ?? ed.parts.find((p) => [...allElements(p.elements)].includes(moved))!;
  if ("make" in d) ed.useBlock(into, d.block);
  if ("make" in d && d.data !== undefined && !d.data.includes("[]") && !d.ctx?.startsWith("block:")) bind(into, moved, d.data, d.ctx ?? "");
  ed.sel = { part: into, el: moved };
  ed.changed("all");
}

function drawAddPart(ed: LayoutEditor, el: HTMLElement) {
  new Setting(el).setName("Add a part").addDropdown((d) => {
    d.addOption("", "Choose…");
    d.addOption("empty", "Empty part");
    d.addOption("block", "Code block part (a YAML block of the tab: statblock…)");
    for (const [id, ex] of Object.entries(PART_EXAMPLES)) d.addOption(`example:${id}`, `Example: ${ex.name}`);
    ed.o.others.forEach((other, i) => other.layout.parts.forEach((p, j) => d.addOption(`copy:${i}:${j}`, `Copy of ${p.name || "(unnamed)"} (${other.label})`)));
    d.onChange((v) => {
      if (!v) return;
      let part: LayoutPart | null = null;
      if (v === "empty") part = newPart(`Part ${ed.parts.length + 1}`);
      else if (v === "block") part = newPart("Block", { source: "block", block: "statblock" });
      else if (v.startsWith("example:")) part = examplePart(v.slice(8));
      else if (v.startsWith("copy:")) {
        const [, i, j] = v.split(":").map(Number);
        const src = ed.o.others[i]?.layout.parts[j];
        if (src) part = clonePart(src);
      }
      if (!part) return;
      ed.parts.push(part);
      ed.sel = { part, el: null };
      ed.changed("all");
    });
  });
}

function iconBtn(parent: HTMLElement, icon: string, tip: string, disabled: boolean, run: () => void) {
  const b = parent.createEl("button", { cls: "clickable-icon phle-btn", attr: { "aria-label": tip } });
  setIcon(b, icon);
  b.disabled = disabled;
  b.onclick = (ev) => {
    ev.stopPropagation();
    run();
  };
}

/** Where a drop on an element puts what is dropped. */
export type DropZone = "before" | "after" | "inside";

/** The zone of a drag over a node: the first and last quarters before and after it, the middle inside (containers); `across`: left and right. */
export function dropZoneOf(node: HTMLElement, ev: DragEvent, container: boolean, across = false): DropZone {
  const r = node.getBoundingClientRect();
  const f = across ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
  if (container && f > 0.25 && f < 0.75) return "inside";
  return f < 0.5 ? "before" : "after";
}

/** Drops what is dragged before, after or inside an element of a part. */
export function dropBeside(ed: LayoutEditor, part: LayoutPart, e: LayoutElement, z: DropZone) {
  drop(ed, (moved) => {
    if (z === "inside") (e.children ??= []).push(moved);
    else {
      const p = findParent(part.elements, e.id);
      if (p) p.list.splice(z === "before" ? p.index : p.index + 1, 0, moved);
    }
  }, part);
}
