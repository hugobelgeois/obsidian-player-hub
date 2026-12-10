/**
 * Global parts (Settings → Parts): parts shared by several tabs. A tab holding one holds the very
 * same object as `settings.globalParts` (its `global` is set), so editing it anywhere edits it
 * everywhere. Saved settings repeat it in each tab; `linkGlobalParts` makes them one object again.
 */
import type { LayoutPart, TabLayout } from "./model";

/** The tab's parts with each global part replaced by the global one (unknown ones become local). */
export function linkGlobalParts(layouts: TabLayout[], globals: LayoutPart[]) {
  for (const l of layouts)
    l.parts.forEach((p, i) => {
      if (!p.global) return;
      const g = globals.find((x) => x.global === p.global);
      l.parts[i] = g ?? localCopy(p);
    });
}

/** A copy of a part that is no longer linked to its global part (same ids, so actions aiming at it still work). */
export function localCopy(p: LayoutPart): LayoutPart {
  const c = structuredClone(p);
  delete c.global;
  return c;
}

/** Puts `src`'s content into `target` (a global part keeps its object, id and link). */
export function setPartContent(target: LayoutPart, src: LayoutPart) {
  const { id, global } = target;
  for (const k of Object.keys(target)) delete (target as unknown as Record<string, unknown>)[k];
  Object.assign(target, structuredClone(src), { id, global });
  if (!global) delete target.global;
}

/** Makes a part global: it joins `globals` and stays in its tab, linked. */
export function makeGlobal(part: LayoutPart, globals: LayoutPart[]) {
  part.global = part.id;
  if (!globals.includes(part)) globals.push(part);
}

/** Where a global part is used: the tabs holding it. */
export function globalUses<T extends { layout?: TabLayout }>(rules: T[], part: LayoutPart): T[] {
  return rules.filter((r) => r.layout?.parts.some((p) => p.global === part.global));
}
