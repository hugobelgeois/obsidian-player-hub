/**
 * Links between elements made by actions, in the editor: what triggers what ("Triggered by"), what an action
 * shows or hides, where a drag is dropped. Hovering or selecting an element lights up those linked to it;
 * an element's ⚡ dragged onto another element makes that one trigger its action.
 */
import { Menu, Notice, setIcon } from "obsidian";
import { ELEMENT_TYPES, TRIGGERS, allElements, triggeredElsewhere, type ElementAction, type LayoutElement, type LayoutPart } from "../../layout/model";
import type { LayoutEditor } from "../LayoutEditor";
import { actionSummary, summary } from "./helpers";

/** Element (or part) id → the ids linked to it by actions, both ways. One pass over the layout. */
export function actionLinks(parts: LayoutPart[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  const add = (a: string, b: string) => {
    if (a === b) return;
    (out.get(a) ?? out.set(a, new Set()).get(a)!).add(b);
    (out.get(b) ?? out.set(b, new Set()).get(b)!).add(a);
  };
  for (const p of parts)
    for (const e of allElements(p.elements))
      for (const a of e.actions ?? []) {
        for (const id of a.trigger === "drag" ? [] : (a.by ?? [])) add(e.id, id);
        if (a.target) add(e.id, a.target);
        for (const id of a.trigger === "drag" ? (a.dropOn ?? []) : []) add(e.id, id);
      }
  return out;
}

/** The ⚡ of an element with actions: held and dragged onto another element, that one triggers its action. */
export function linkHandle(ed: LayoutEditor, marks: HTMLElement, e: LayoutElement) {
  const acts = e.actions ?? [];
  const zap = marks.createSpan({
    cls: "phle-zap",
    attr: { draggable: "true", "aria-label": `Actions: ${acts.map((a) => TRIGGERS[a.trigger]).join(", ")}. Drag onto another element: it triggers this one's action.` },
  });
  setIcon(zap, "zap");
  zap.ondragstart = (ev) => {
    ev.stopPropagation();
    ed.dragging = { link: e.id };
    ev.dataTransfer?.setData("text/plain", e.id);
    activeDocument.body.addClass("phle-linking");
  };
  zap.ondragend = () => {
    ed.dragging = null;
    activeDocument.body.removeClass("phle-linking");
  };
}

/** The element whose ⚡ is being dragged, if that is what is dragged. */
export function linkCarried(ed: LayoutEditor): string | null {
  const d = ed.dragging;
  return d && "link" in d ? d.link : null;
}

/** Whether `y` (in `part`) can take the action of the element being linked: same part, not itself. */
export function canLink(ed: LayoutEditor, part: LayoutPart, y: LayoutElement): boolean {
  const x = linkCarried(ed);
  return !!x && x !== y.id && [...allElements(part.elements)].some((e) => e.id === x);
}

/** `y` dropped on: it triggers the action of the element being linked (asked which, when it has several). */
export function linkDropped(ed: LayoutEditor, part: LayoutPart, y: LayoutElement, ev: MouseEvent) {
  const xId = linkCarried(ed);
  ed.dragging = null;
  activeDocument.body.removeClass("phle-linking");
  if (!xId) return;
  const all = [...allElements(part.elements)];
  const x = all.find((e) => e.id === xId);
  if (!x) return void new Notice("Only an element of the same part can trigger it.");
  if (x === y) return;
  const acts = (x.actions ?? []).filter((a) => a.trigger !== "drag");
  if (!acts.length) return void new Notice("Its actions are drags: drop places are set in the action (Drop on).");
  const link = (list: ElementAction[]) => {
    ed.remember();
    for (const a of list) if (!a.by?.includes(y.id)) a.by = [...(a.by ?? []), y.id];
    for (const a of list) ed.openActions.add(a.id);
    ed.sel = { part, el: x };
    ed.changed("all");
    new Notice(`${name(y)} now triggers: ${list.map((a) => TRIGGERS[a.trigger]).join(", ")} of ${name(x)}.`);
  };
  if (acts.length === 1) return link(acts);
  const names = Object.fromEntries(all.map((e) => [e.id, name(e)]));
  const menuNames = Object.fromEntries((ed.o.menus ?? []).map((m) => [m.id, m.name]));
  const menu = new Menu();
  menu.addItem((i) => i.setTitle(`Which action of ${name(x)} does ${name(y)} trigger?`).setIsLabel(true));
  for (const a of acts) menu.addItem((i) => i.setTitle(actionSummary(a, names, menuNames) + (triggeredElsewhere(a) ? " (linked already)" : "")).onClick(() => link([a])));
  menu.addItem((i) => i.setTitle("All of them").onClick(() => link(acts)));
  menu.showAtMouseEvent(ev);
}

const name = (e: LayoutElement) => `${ELEMENT_TYPES[e.type]?.name ?? e.type}${summary(e) ? `: ${summary(e)}` : ""}`;

/** The links of the editor's layout, worked out again only once it changed (hovering the live view asks often). */
const known = new WeakMap<LayoutEditor, { version: number; parts: LayoutPart[]; links: Map<string, Set<string>> }>();
export function editorLinks(ed: LayoutEditor): Map<string, Set<string>> {
  const k = known.get(ed);
  if (k && k.version === ed.version && k.parts === ed.parts) return k.links;
  const links = actionLinks(ed.parts);
  known.set(ed, { version: ed.version, parts: ed.parts, links });
  return links;
}
