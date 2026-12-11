/**
 * What the drawn parts share on the page (module-level, across parts): drawn elements and parts by
 * id (what actions aim at), drop places of drag actions, and what actions showed or hid.
 */
import type { BaseCtx } from "./render";
import { addTo, removeFrom, setLatest } from "../../maps";

/**
 * Elements and parts drawn on the page, by id: what actions show, hide or scroll to. An element
 * drawn once per list entry is found by its entry first (`item`), so a tap acts on its own entry.
 */
export interface Drawn {
  node: HTMLElement;
  item: unknown;
  parent?: unknown;
  value?: unknown;
  /** What its part's setup returned. */
  api?: unknown;
  /** Its part's ui (drop targets are registered with it, so they go with the part). */
  ui?: BaseCtx["ui"];
  /** Already a drop target of drag actions. */
  target?: boolean;
  /**
   * Where it is drawn: its part's use, then each global element around it (with its place). An
   * action aims first at the targets drawn closest to it (the same use of a global element).
   */
  inst: string[];
}
export const drawn = new Map<string, Set<Drawn>>();
/** Ids that drag actions on screen can be dropped on (with how many actions want each). */
export const wantDrop = new Map<string, number>();
export type DropHandler = { accept: (d: unknown) => unknown; drop: (d: unknown) => void };
/** A node's drop handlers: drag actions and ctx.drop share one drop target. */
const dropLists = new WeakMap<object, DropHandler[]>();
/** What a drag action carries: its item, and how it is dropped on a layout id. */
export interface ActionDrag {
  item: unknown;
  phDrag: { canDrop(id: string, t: Drawn): boolean; drop(id: string, t: Drawn): void };
}
const isActionDrag = (d: unknown): d is ActionDrag => !!d && typeof d === "object" && "phDrag" in d;

export function addDrop(rec: Drawn, hd: DropHandler): () => void {
  let list = dropLists.get(rec.node);
  if (!list) {
    const l: DropHandler[] = [];
    dropLists.set(rec.node, (list = l));
    rec.ui?.dropTarget(rec.node, { accept: (d) => l.some((x) => !!x.accept(d)), drop: (d) => l.find((x) => !!x.accept(d))?.drop(d) });
  }
  list.push(hd);
  const l = list;
  return () => {
    const i = l.indexOf(hd);
    if (i >= 0) l.splice(i, 1);
  };
}

/** Makes a drawn element or part a place where drag actions naming its id can drop. */
export function dropHere(id: string, rec: Drawn) {
  if (rec.target || !rec.ui) return;
  rec.target = true;
  addDrop(rec, { accept: (d) => isActionDrag(d) && d.phDrag.canDrop(id, rec), drop: (d) => isActionDrag(d) && d.phDrag.drop(id, rec) });
}
/** Shown or hidden by an action, by note + id (+ list entry): kept when the page is drawn again. */
export const hiddenBy = new Map<string, boolean>();
/** How many of those are kept (the oldest go first). */
const HIDDEN_KEPT = 1000;

/** Remembers what an action showed or hid. */
export function setHiddenBy(key: string, on: boolean) {
  setLatest(hiddenBy, key, on, HIDDEN_KEPT);
}

/** Records a drawn element or part (in drawing order); returns what forgets it (a set: no scan, however long the list). */
export function addDrawn(id: string, d: Drawn): () => void {
  addTo(drawn, id, d);
  return () => removeFrom(drawn, id, d);
}

export function setHidden(node: HTMLElement, on: boolean) {
  const words = String(node.className || "").split(/\s+/).filter((w) => w && w !== "ph-hidden");
  if (on) words.push("ph-hidden");
  node.className = words.join(" ");
}
export const isHidden = (node: HTMLElement | undefined) => !!node && String(node.className || "").split(/\s+/).includes("ph-hidden");

/** For tests: forget what actions hid or showed. */
export function resetActionState() {
  hiddenBy.clear();
}
