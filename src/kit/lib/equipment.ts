/** Equipment slots: which item goes where, swapping what is already there. Pure: unit tested. */
import { addItem, entryKey, type StackEntry } from "./items";
import { normHeading } from "../../vault/markdown";

export interface SlotDef {
  id: string;
  name: string;
}

/** An equipment type, matched on the item's type field (e.g. category "2H"). */
export interface EquipType {
  match: string;
  /** Slot ids it can go in. */
  slots: string[];
  /** Takes all its slots at once (e.g. a two-handed weapon). */
  all: boolean;
  /** Icon shown next to the item's name on the phone (an Obsidian icon id). */
  icon?: string;
  /** Formula for the value shown at the end of the item's line (e.g. its armor or damage). */
  summary?: string;
}

/** A character sheet field computed from the equipped items (see the "formula" library). */
export interface SheetMapping {
  /** Field of the character's sheet block. */
  target: string;
  formula: string;
  /** Only items of these equipment types (empty = every equipped item). */
  types: string[];
  /** Also computed when none of them is equipped (sum() gives 0…); else the field is removed then. */
  always?: boolean;
}

export interface EquipmentConfig {
  /** Item field giving its equipment type (matched against the types). */
  typeField: string;
  /** Code block language of an item note's data (its frontmatter is read too). */
  itemBlock: string;
  /** Code block language of the character sheet the mappings write to. */
  sheetBlock: string;
  slots: SlotDef[];
  types: EquipType[];
  mappings: SheetMapping[];
}

export class SlotError extends Error {}

export function typeFor(types: EquipType[], value: unknown): EquipType | undefined {
  if (value === undefined || value === null || String(value).trim() === "") return undefined;
  const want = normHeading(String(value));
  return types.find((t) => normHeading(t.match) === want);
}

/**
 * The slots written on a line: `slot: main`, or `slot: "main,off"` when a stack has one unit in
 * each slot (e.g. two daggers, one per hand).
 */
export function slotList(e: StackEntry): string[] {
  if (typeof e.slot !== "string") return [];
  return e.slot
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function setSlots(e: StackEntry, slots: string[]) {
  e.slot = slots.join(",");
}

/** The slots an equipped line takes. */
export function slotsTaken(e: StackEntry, type: EquipType | undefined): string[] {
  if (!e.equipped) return [];
  const list = slotList(e);
  if (!list.length) return [];
  return type?.all ? type.slots : list;
}

/** The slot an item goes to when equipped without choosing: a free one, else the first. */
export function autoSlot(items: StackEntry[], type: EquipType, typeOf: (e: StackEntry) => EquipType | undefined): string | undefined {
  const used = new Set(items.flatMap((e) => slotsTaken(e, typeOf(e))));
  if (type.all) return type.slots[0];
  return type.slots.find((s) => !used.has(s)) ?? type.slots[0];
}

/**
 * Equips one unit of `items[index]` in `slot`. An equipped line moves from `from` (default: its
 * only slot); a bag line gives one unit, joining an equipped line of the same item when there is
 * one (`slot: "main,off"`). Whatever used the slots it needs goes back to the bag.
 */
export function equipInSlot(
  items: StackEntry[],
  index: number,
  slot: string,
  typeOf: (e: StackEntry) => EquipType | undefined,
  from?: string,
): StackEntry[] {
  if (!items[index]) throw new SlotError("Item not found.");
  const type = typeOf(items[index]);
  if (!type) throw new SlotError("This item can't be equipped in a slot.");
  if (!type.slots.includes(slot)) throw new SlotError("This item doesn't go in that slot.");
  const list = items.map((e) => ({ ...e }));
  const line = list[index];
  const key = entryKey(line);
  const mine = line.equipped ? slotList(line) : [];
  // Already there.
  if (line.equipped && (type.all ? mine.length > 0 : mine.includes(slot))) return items;
  // The equipped line of this item that receives the unit.
  const twin = line.equipped ? line : type.all ? undefined : list.find((e) => e !== line && e.equipped && entryKey(e) === key && slotList(e).length);
  if (twin && twin !== line && slotList(twin).includes(slot)) return items;

  // Free the slots it needs: other lines go back to the bag (one unit per freed slot).
  const needs = new Set(type.all ? type.slots : [slot]);
  const back: StackEntry[] = [];
  for (const e of list) {
    if (e === twin) continue;
    const taken = slotsTaken(e, typeOf(e));
    const hit = taken.filter((s) => needs.has(s));
    if (!hit.length) continue;
    const own = slotList(e);
    if (typeOf(e)?.all || hit.length >= own.length) {
      back.push({ ...e });
      e.qty = 0;
    } else {
      setSlots(e, own.filter((s) => !needs.has(s)));
      const n = Math.min(hit.length, e.qty);
      e.qty -= n;
      back.push({ ...e, qty: n });
    }
  }

  if (line.equipped) {
    // Move one unit of the line to the new slot.
    if (type.all) setSlots(line, [slot]);
    else {
      const leaving = from && mine.includes(from) ? from : mine.length === 1 ? mine[0] : undefined;
      if (leaving) setSlots(line, [...mine.filter((s) => s !== leaving), slot]);
      else {
        // No slot left: a unit from the line's stack that was not in a slot (qty > slots).
        if (line.qty <= mine.length) throw new SlotError("Choose which one to move.");
        setSlots(line, [...mine, slot]);
      }
    }
  } else {
    line.qty -= 1;
    if (twin) {
      twin.qty += 1;
      setSlots(twin, [...slotList(twin), slot]);
    } else {
      const placed: StackEntry = { ...line, qty: 1, equipped: true, slot };
      // Keep the equipped line where it was (or after its stack) so lists don't jump around.
      list.splice(index + (line.qty > 0 ? 1 : 0), 0, placed);
    }
  }
  let c = { purse: {}, items: list.filter((e) => e.qty > 0) };
  for (const e of back) c = addItem(c, { ...e, equipped: false }, e.qty);
  return c.items;
}

/**
 * Puts an equipped line back in the bag; with `from`, only the unit in that slot (the line keeps
 * its other slots).
 */
export function unequip(items: StackEntry[], index: number, from?: string): StackEntry[] {
  const line = items[index];
  if (!line) throw new SlotError("Item not found.");
  const own = slotList(line);
  if (from && own.length > 1 && own.includes(from) && line.qty > 1) {
    const list = items.map((e) => ({ ...e }));
    const kept = list[index];
    kept.qty -= 1;
    setSlots(kept, own.filter((s) => s !== from));
    return addItem({ purse: {}, items: list }, { ...line, qty: 1, equipped: false }, 1).items;
  }
  const rest = items.filter((_, i) => i !== index).map((e) => ({ ...e }));
  return addItem({ purse: {}, items: rest }, { ...line, equipped: false }, line.qty).items;
}

/** What each slot holds: the index of the equipped line, if any. */
export function slotContents(items: StackEntry[], slots: SlotDef[], typeOf: (e: StackEntry) => EquipType | undefined): Map<string, number> {
  const out = new Map<string, number>();
  items.forEach((e, i) => {
    for (const s of slotsTaken(e, typeOf(e))) if (slots.some((d) => d.id === s) && !out.has(s)) out.set(s, i);
  });
  return out;
}

export { entryKey };
