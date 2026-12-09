/**
 * Your game: its rules and where its data lives. The other scripts read these values: change them
 * here. (This file is generated from your settings when they are converted; see configScript.ts.)
 */
import type { CategoryTab } from "./categories";
import type { EquipmentConfig } from "./equipment";

/**
 * Currencies, capacity, stats, trade, bank and loot. Every field and its default value is in the
 * "ruleset" library (parseRuleset). Leave a section out to use its defaults.
 */
export const RULES: Record<string, unknown> = {
  currencies: [{ id: "gp", value: 1 }],
  capacity: { mode: "none" },
  stats: { source: "frontmatter", names: [], modifier: "floor((x - 10) / 2)" },
  trade: { buyback: "50%", tax: "0%" },
  bank: { withdrawFee: "0%" },
  loot: { die: "1d20", baseline: 10, extraDrawEvery: 0 },
};

/** Folder of the item catalog: notes with markdown tables of items, and item notes. */
export const OBJECT_FOLDER = "Object";

/** Titles the inventory and bank blocks are written under in a character note (first found wins). */
export const HEADINGS: Record<string, string[]> = { inventory: ["Inventory"], bank: ["Bank"] };

/**
 * Equipment: slots, item types (matched on the item's `typeField`) and character sheet fields
 * computed from what is equipped. No slots or types: items are simply equipped or not.
 */
export const EQUIPMENT: EquipmentConfig = {
  typeField: "category",
  itemBlock: "statblock",
  sheetBlock: "statblock",
  slots: [],
  types: [],
  mappings: [],
};

/** Tabs sorting the inventory lists by item category, e.g. { name: "Weapons", categories: "Sword, Bow" }. */
export const CATEGORY_TABS: CategoryTab[] = [];
