import type { Ruleset } from "./ruleset";
import { coinCount, type Coins } from "./money";

/** What the catalog knows about an item. */
export interface ItemInfo {
  key: string;
  name: string;
  /** Price in base currency units. */
  price?: number;
  rarity?: string;
  size?: string;
  category?: string;
  /** Explicit capacity used per unit (overrides size). */
  capacity?: number;
  weight?: number;
  /** Extra capacity this item gives when carried (bags, mounts...). */
  holds?: number;
  /** Path of the item's own note, when it has one. */
  notePath?: string;
  /** Name of its data block in that note (a note can hold several item blocks). */
  block?: string;
  /** Other catalog columns / frontmatter, shown as details. */
  details: Record<string, string>;
}

/** One line of an inventory block. Unknown keys are kept as-is. */
export interface StackEntry {
  ref?: string;
  name?: string;
  qty: number;
  equipped?: boolean;
  [extra: string]: unknown;
}

export type ItemLookup = (key: string) => ItemInfo | undefined;

/**
 * "[[Folder/Long sword|Sword]]" -> "Long sword". "[[Weapons#Long sword]]" -> "Long sword": the part
 * after "#" names one item of a note that holds several.
 */
export function linkTarget(ref: string): string {
  let s = ref.trim();
  const m = /^!?\[\[([^\]|#]+)(?:#([^\]|^]+))?(?:\|[^\]]*)?\]\]$/.exec(s);
  if (m?.[2]?.trim()) return m[2].trim();
  if (m) s = m[1];
  s = s.split("/").pop() ?? s;
  return s.replace(/\.md$/i, "").trim();
}

export function normalizeKey(s: string): string {
  return s.trim().toLowerCase();
}

/** A link to one item of a note: "[[note#item]]". */
const ITEM_LINK = /^!?\[\[([^\]|#]+)#([^\]|^]+)(?:\|[^\]]*)?\]\]$/;

/** The item a link names in its note ("[[Weapons#Bow]]" -> "Bow"), "" when it names none. */
export function linkedItem(ref: string | undefined): string {
  return ITEM_LINK.exec(ref?.trim() ?? "")?.[2].trim() ?? "";
}

/** An item's name as a link can hold it: "Ring [rare]" -> "Ring rare". */
export function linkName(name: string): string {
  return name.replace(/[[\]|#^]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * The catalog key of a line. "[[Folder/Arek#Cape]]" -> "folder/arek#cape": the item named Cape in
 * that note (names can repeat across notes, and notes across folders). Other links and names -> the
 * item's name.
 */
export function entryKey(e: StackEntry): string {
  if (e.ref) {
    const m = ITEM_LINK.exec(e.ref.trim());
    if (m && m[2].trim()) return normalizeKey(`${m[1].trim().replace(/\.md$/i, "")}#${m[2].trim()}`);
    return normalizeKey(linkTarget(e.ref));
  }
  return normalizeKey(e.name ?? "");
}

/** Key of the item `name` in the note `note` (a path or a file name). */
export function blockKey(note: string, name: string): string {
  const base = (note.split("/").pop() ?? note).replace(/\.md$/i, "");
  return normalizeKey(`${base}#${linkName(name)}`);
}

export function entryName(e: StackEntry, info?: ItemInfo): string {
  if (e.name) return e.name;
  if (info) return info.name;
  if (e.ref) {
    const alias = /\|([^\]]+)\]\]$/.exec(e.ref);
    return alias ? alias[1] : linkTarget(e.ref);
  }
  return "?";
}

function numField(v: unknown): number | undefined {
  if (v === undefined || v === null || v === "") return undefined;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(",", "."));
  return isNaN(n) ? undefined : n;
}

/** Capacity used by ONE unit of this entry. */
export function unitCapacity(rules: Ruleset, e: StackEntry, info?: ItemInfo): number {
  const cap = rules.capacity;
  if (cap.mode === "none") return 0;
  if (cap.mode === "weight") return numField(e.weight) ?? info?.weight ?? 0;
  const explicit = numField(e.capacity) ?? info?.capacity;
  if (explicit !== undefined) return explicit;
  const size = (e.size as string | undefined) ?? info?.size ?? cap.defaultSize;
  const bySize = Object.entries(cap.sizes).find(([k]) => normalizeKey(k) === normalizeKey(size ?? ""));
  return bySize ? bySize[1] : 1;
}

export function entryHolds(e: StackEntry, info?: ItemInfo): number {
  return numField(e.holds) ?? info?.holds ?? 0;
}

/** A purse plus items, with an optional capacity limit. */
export interface Container {
  purse: Coins;
  items: StackEntry[];
}

/** Capacity used. `withEquipped`: also count equipped items when the ruleset makes them free. */
export function usedCapacity(rules: Ruleset, c: Container, lookup: ItemLookup, withEquipped = false): number {
  if (rules.capacity.mode === "none") return 0;
  // Each line, or each category when stacked, is rounded on its own.
  const groups = new Map<string, number>();
  c.items.forEach((e, i) => {
    if (e.equipped && rules.capacity.equippedFree && !withEquipped) return;
    const info = lookup(entryKey(e));
    const cat = String((e.category as string | undefined) ?? info?.category ?? "").trim().toLowerCase();
    const key = rules.capacity.stackByCategory ? `c:${cat}` : `l:${i}`;
    groups.set(key, (groups.get(key) ?? 0) + unitCapacity(rules, e, info) * e.qty);
  });
  let used = 0;
  for (const v of groups.values()) used += roundCapacity(rules.capacity.round, v);
  if (rules.capacity.mode === "slots" && rules.capacity.coinsPerSlot > 0) {
    used += Math.ceil(coinCount(c.purse) / rules.capacity.coinsPerSlot - 1e-9);
  }
  return Math.round(used * 100) / 100;
}

/** Capacity of some of a container's lines (no coins), as counted and with equipped items. */
export function linesCapacity(rules: Ruleset, items: StackEntry[], lookup: ItemLookup): { used: number; all: number } {
  const c = { purse: {}, items };
  return { used: usedCapacity(rules, c, lookup), all: usedCapacity(rules, c, lookup, true) };
}

export function roundCapacity(mode: Ruleset["capacity"]["round"], v: number): number {
  const x = Math.round(v * 1e6) / 1e6; // 0.1 + 0.2 must not round up to 1
  return mode === "up" ? Math.ceil(x) : mode === "down" ? Math.floor(x) : mode === "nearest" ? Math.round(x) : v;
}

/** Character capacity: explicit override, else ruleset base + what carried containers hold. */
export function characterCapacity(rules: Ruleset, c: Container, lookup: ItemLookup, override?: number): number | null {
  if (rules.capacity.mode === "none") return null;
  if (override !== undefined) return override;
  let max = rules.capacity.base;
  for (const e of c.items) max += entryHolds(e, lookup(entryKey(e))) * e.qty;
  return max;
}

export class CapacityExceeded extends Error {}

export function assertCapacity(rules: Ruleset, c: Container, lookup: ItemLookup, max: number | null, label: string) {
  if (max === null) return;
  const used = usedCapacity(rules, c, lookup);
  if (used > max + 1e-9)
    throw new CapacityExceeded(`${label} is full: ${used} / ${max} ${rules.capacity.unit}.`);
}

/** Adds qty of an entry, stacking with an identical unequipped line. Returns a new container. */
export function addItem<C extends Container>(c: C, entry: StackEntry, qty = entry.qty): C {
  if (qty <= 0) return c;
  const key = entryKey(entry);
  const items = c.items.map((e) => ({ ...e }));
  const same = items.find((e) => !e.equipped && !entry.equipped && entryKey(e) === key && sameExtras(e, entry));
  if (same) same.qty += qty;
  else {
    const fresh: StackEntry = { ...entry, qty };
    delete fresh.equipped;
    if (entry.equipped) fresh.equipped = true;
    else delete fresh.slot;
    items.push(fresh);
  }
  return { ...c, items };
}

function sameExtras(a: StackEntry, b: StackEntry): boolean {
  const skip = new Set(["qty", "equipped", "slot", "ref", "name"]);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)].filter((k) => !skip.has(k)));
  for (const k of keys) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
  return true;
}

export class MissingItem extends Error {}

/**
 * Removes qty units of the item at `index` (or, when index is undefined, of the first
 * unequipped lines matching `key`). Returns the new container and the removed entry template.
 */
export function removeItem<C extends Container>(
  c: C,
  sel: { index?: number; key?: string },
  qty: number,
): { container: C; removed: StackEntry } {
  if (!(qty > 0)) throw new MissingItem("Quantity must be positive.");
  const items = c.items.map((e) => ({ ...e }));
  let idx = sel.index;
  if (idx === undefined) {
    const key = normalizeKey(sel.key ?? "");
    idx = items.findIndex((e) => !e.equipped && entryKey(e) === key);
    if (idx < 0) idx = items.findIndex((e) => entryKey(e) === key);
  }
  const line = idx !== undefined && idx >= 0 ? items[idx] : undefined;
  if (!line) throw new MissingItem("Item not found.");
  if (sel.key !== undefined && entryKey(line) !== normalizeKey(sel.key))
    throw new MissingItem("The inventory changed, please retry.");
  if (line.qty < qty) throw new MissingItem(`Only ${line.qty} × ${entryName(line)} available.`);
  line.qty -= qty;
  // A stack with one unit per slot ("main,off") keeps as many slots as units.
  if (line.equipped && typeof line.slot === "string") {
    const slots = line.slot.split(",").map((s) => s.trim()).filter(Boolean);
    if (slots.length > line.qty) line.slot = slots.slice(0, line.qty).join(",");
  }
  const removed: StackEntry = { ...line, qty };
  delete removed.equipped;
  delete removed.slot;
  if (line.qty === 0) items.splice(idx!, 1);
  return { container: { ...c, items }, removed };
}
