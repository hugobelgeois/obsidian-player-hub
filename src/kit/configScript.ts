import type { CategoryTab } from "./lib/categories";
import type { EquipmentConfig } from "./lib/equipment";
import * as defaults from "./lib/config";

/** The values of the "config" library. */
export interface ConfigValues {
  RULES: Record<string, unknown>;
  OBJECT_FOLDER: string;
  HEADINGS: Record<string, string[]>;
  EQUIPMENT: EquipmentConfig;
  CATEGORY_TABS: CategoryTab[];
}

export const DEFAULT_CONFIG: ConfigValues = {
  RULES: defaults.RULES,
  OBJECT_FOLDER: defaults.OBJECT_FOLDER,
  HEADINGS: defaults.HEADINGS,
  EQUIPMENT: defaults.EQUIPMENT,
  CATEGORY_TABS: defaults.CATEGORY_TABS,
};

const js = (v: unknown) => JSON.stringify(v, null, 2);

/**
 * The code of the "config" library with these values (the same as src/kit/lib/config.ts, which
 * holds the defaults). Used for new installs and to carry the settings of older versions over.
 */
export function configScript(v: Partial<ConfigValues> = {}): string {
  const c = { ...DEFAULT_CONFIG, ...v };
  return `/**
 * Your game: its rules and where its data lives. The other scripts read these values: change them here.
 */

/**
 * Currencies, capacity, stats, trade, bank and loot. Every field and its default value is in the
 * "ruleset" library (parseRuleset). Leave a section out to use its defaults; without currencies,
 * the inventory shows no money.
 */
const RULES = ${js(c.RULES)};

/** Folder of the item catalog: notes with markdown tables of items, and item notes. */
const OBJECT_FOLDER = ${js(c.OBJECT_FOLDER)};

/** Titles the inventory and bank blocks are written under in a character note (first found wins). */
const HEADINGS = ${js(c.HEADINGS)};

/**
 * Equipment: slots, item types (matched on the item's \`typeField\`) and character sheet fields
 * computed from what is equipped. No slots or types: items are simply equipped or not.
 */
const EQUIPMENT = ${js(c.EQUIPMENT)};

/** Tabs sorting the inventory lists by item category, e.g. { name: "Weapons", categories: "Sword, Bow" }. */
const CATEGORY_TABS = ${js(c.CATEGORY_TABS)};

Object.assign(exports, { RULES, OBJECT_FOLDER, HEADINGS, EQUIPMENT, CATEGORY_TABS });
`;
}
