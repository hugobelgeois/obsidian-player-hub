/**
 * Global elements (Settings → Parts): shared by several parts and tabs. A part holding one holds
 * the very same object as `settings.globalElements` (its `global` is set), so editing it anywhere
 * edits it everywhere. Saved settings repeat it in each place; `linkGlobalElements` makes them one
 * object again. (Parts are never global: older global parts became global elements, see migrate.ts.)
 */
import { ELEMENT_TYPES, type LayoutElement, type LayoutPart, type TabLayout } from "./model";

/** A global part, as older settings (and the kit's code block parts) have them. */
export type OldGlobalPart = LayoutPart & { global?: string; vaultBlocks?: string };

/**
 * An older global part as one global element: a group holding its elements (named as the part).
 * One drawing code blocks in notes reads the block drawn (its data source: those languages, read
 * through its action when it had one). Its setup and CSS stay with the parts of tabs that held it.
 */
export function partAsElement(p: OldGlobalPart, id: string): LayoutElement {
  const e: LayoutElement = { id, type: "group", children: p.elements, global: id, globalName: p.name || "Part" };
  if (p.vaultBlocks?.trim()) {
    e.vaultBlocks = p.vaultBlocks;
    e.source = { lang: p.vaultBlocks, ...(p.source === "action" && p.action ? { view: p.action } : {}) };
    if (p.when?.trim()) e.when = p.when;
  }
  return e;
}

/** Puts `src`'s content into `target` (a global element keeps its object, id, link and these keys). */
function setContent<T extends { id: string; global?: string }>(target: T, src: T, keep: (keyof T)[] = []) {
  const kept: Partial<T> = {};
  for (const k of ["id", "global", ...keep] as (keyof T)[]) kept[k] = target[k];
  for (const k of Object.keys(target)) delete (target as Record<string, unknown>)[k];
  Object.assign(target, structuredClone(src), kept);
  for (const k of Object.keys(kept) as (keyof T)[]) if (kept[k] === undefined) delete target[k];
}

/** The name a global element is listed with. */
export function globalElementName(e: LayoutElement): string {
  return e.globalName || e.label || ELEMENT_TYPES[e.type].name;
}

/** Makes an element global (with what is inside it): it joins `globals` and stays where it is, linked. */
export function makeGlobalElement(e: LayoutElement, globals: LayoutElement[]) {
  e.global = e.id;
  e.globalName ??= globalElementName(e);
  if (!globals.includes(e)) globals.push(e);
}

/**
 * Every global element in these lists (and inside them) replaced by the global one; unknown ones
 * become local. `adopt`: the global one takes the content found (Ctrl+Z puts it back as it was).
 * An element inside itself (through global elements) stays as a local copy without its content.
 */
export function linkGlobalElements(lists: LayoutElement[][], globals: LayoutElement[], adopt = false) {
  const byId = new Map<string, LayoutElement>();
  for (const g of globals) if (g.global && !byId.has(g.global)) byId.set(g.global, g);
  // `path`: the global elements around (added going in, taken out coming back).
  const walk = (list: LayoutElement[], path: Set<string>) =>
    list.forEach((e, i) => {
      if (e.global) {
        if (path.has(e.global)) {
          console.warn(`Player Hub: the global element "${globalElementName(e)}" is inside itself; this copy is left empty.`);
          const c: LayoutElement = { ...e, children: e.children ? [] : undefined };
          delete c.global;
          list[i] = c;
          return;
        }
        const g = byId.get(e.global);
        if (!g) {
          list[i] = e = localElement(e, globals);
        } else if (g !== e) {
          if (adopt) setContent(g, e, ["globalName", "vaultBlocks"]);
          list[i] = e = g;
        }
      }
      if (!e.children) return;
      const id = e.global;
      if (id) path.add(id);
      walk(e.children, path);
      if (id) path.delete(id);
    });
  for (const l of lists) walk(l, new Set());
}

/** A copy that is no longer linked to its global element (same ids); global elements inside it stay linked. */
export function localElement(e: LayoutElement, globals: LayoutElement[]): LayoutElement {
  const c = structuredClone(e);
  delete c.global;
  delete c.globalName;
  if (c.children) linkGlobalElements([c.children], globals);
  return c;
}

/** Replaces every use of a global element in these lists by a local copy (it is no longer global). */
export function unlinkElement(lists: LayoutElement[][], g: LayoutElement, globals: LayoutElement[]) {
  const others = globals.filter((x) => x !== g);
  const seen = new Set<LayoutElement[]>();
  const walk = (list: LayoutElement[]) => {
    if (seen.has(list)) return;
    seen.add(list);
    list.forEach((e, i) => {
      if (e === g) list[i] = localElement(g, others);
      else if (e.children) walk(e.children);
    });
  };
  for (const l of lists) walk(l);
}

/** Whether these lists hold the element (the object itself), at any depth. */
export function holdsElement(lists: LayoutElement[][], g: LayoutElement): boolean {
  const seen = new Set<LayoutElement>();
  const walk = (list: LayoutElement[]): boolean =>
    list.some((e) => {
      if (e === g) return true;
      if (seen.has(e)) return false;
      seen.add(e);
      return !!e.children && walk(e.children);
    });
  return lists.some(walk);
}

/** Whether an element is inside itself (a global element put, through others, in its own content). */
export function hasLoop(lists: LayoutElement[][]): boolean {
  const path = new Set<LayoutElement>();
  const walk = (list: LayoutElement[]): boolean =>
    list.some((e) => {
      if (path.has(e)) return true;
      if (!e.children) return false;
      path.add(e);
      const loop = walk(e.children);
      path.delete(e);
      return loop;
    });
  return lists.some(walk);
}

/** The element lists of these layouts (each list once). */
export function elementLists(layouts: TabLayout[]): LayoutElement[][] {
  const out = new Set<LayoutElement[]>();
  for (const l of layouts) for (const p of l.parts) out.add(p.elements);
  return [...out];
}
