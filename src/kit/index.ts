/**
 * The kit: example scripts shipped with the plugin (an inventory with money, capacity, equipment,
 * a bank, stashes, merchants and loot tables). Nothing in the plugin depends on them: they are copied
 * into the settings, where the DM changes, replaces or deletes them.
 */
import type { ScriptDef, SwitchDef } from "../scripts/api";
import { configScript } from "./configScript";

import RULESET from "./lib/ruleset.ts?script";
import EXPR from "./lib/expr.ts?script";
import MONEY from "./lib/money.ts?script";
import ITEMS from "./lib/items.ts?script";
import BLOCKS from "./lib/blocks.ts?script";
import CATALOG from "./lib/catalog.ts?script";
import CATEGORIES from "./lib/categories.ts?script";
import EQUIPMENT from "./lib/equipment.ts?script";
import FORMULA from "./lib/formula.ts?script";
import SHEET from "./lib/sheet.ts?script";
import TRADE from "./lib/trade.ts?script";
import BANK from "./lib/bank.ts?script";
import LOOT from "./lib/loot.ts?script";
import GAME from "./lib/game.ts?script";
import EQUIP from "./lib/equip.ts?script";
import SHOPS from "./lib/shops.ts?script";
import VIEWS from "./lib/views.ts?script";
import ACCESS from "./lib/access.ts?script";
import UI from "./lib/ui.ts?script";

import A_INVENTORY from "./actions/inventory.ts?script";
import A_ITEM_NOTE from "./actions/item-note.ts?script";
import A_MOVE from "./actions/move.ts?script";
import A_PAY from "./actions/pay.ts?script";
import A_EQUIP from "./actions/equip.ts?script";
import A_BUY from "./actions/buy.ts?script";
import A_SELL from "./actions/sell.ts?script";
import A_HAGGLE from "./actions/haggle.ts?script";
import A_GRANT from "./actions/grant.ts?script";
import A_RESTOCK from "./actions/restock.ts?script";
import A_SHEET from "./actions/sheet.ts?script";

import B_CONTAINER from "./blocks/container.ts?script";
import B_MERCHANT from "./blocks/merchant.ts?script";
import B_LOOT from "./blocks/loot.ts?script";

import TEXT_PART from "./parts/text.js?raw";
import EQUIPMENT_PART from "./parts/equipment.js?raw";
import BAG_PART from "./parts/bag.js?raw";
import PLACES_PART from "./parts/places.js?raw";

/** A starter: its id is also the `origin` of the scripts made from it. */
export type Starter = Required<Pick<ScriptDef, "id" | "name" | "desc" | "code">>;

const s = (id: string, name: string, desc: string, code: string): Starter => ({ id, name, desc, code });

export const LIB_STARTERS: Starter[] = [
  s("config", "config", "Your game: rules (currencies, capacity, stats, trade, bank, loot), the object folder, headings, equipment slots and types, inventory tabs.", configScript()),
  s("game", "game", "Shared helpers: the rules, the item catalog, the session switches, reading and writing inventory, bank and stash blocks.", GAME),
  s("views", "views", "What the phone's inventory parts show (the \"inventory\" action).", VIEWS),
  s("access", "access", "What a player may change, and helpers the actions share.", ACCESS),
  s("equip", "equip", "Equipment types of items, line values, and character sheet fields from equipped items.", EQUIP),
  s("shops", "shops", "Merchants' stock and purse during the session, haggle results.", SHOPS),
  s("ui", "ui", "Small helpers for block views.", UI),
  s("ruleset", "ruleset", "Checks the rules of the config and fills in their defaults.", RULESET),
  s("expr", "expr", "Dice and arithmetic expressions (\"2d6 + 3\", stats as variables).", EXPR),
  s("money", "money", "Coins: parsing \"2 gp 5 sp\", values, change, purses.", MONEY),
  s("items", "items", "Inventory lines: keys, names, capacity, adding and removing.", ITEMS),
  s("blocks", "blocks", "The YAML of inventory, bank and stash blocks.", BLOCKS),
  s("catalog", "catalog", "The item catalog: markdown tables and item notes of the object folder.", CATALOG),
  s("categories", "categories", "Inventory tabs by item category.", CATEGORIES),
  s("equipment", "equipment", "Equipment slots: what fits where, equipping and unequipping.", EQUIPMENT),
  s("formula", "formula", "Formulas of equipment types and sheet fields (sum, max, tags, stats…).", FORMULA),
  s("sheet", "sheet", "Writing fields into a sheet block's YAML, keeping the rest.", SHEET),
  s("trade", "trade", "Merchant blocks, stock rolls, buy and sell prices.", TRADE),
  s("bank", "bank", "The bank's withdrawal fee.", BANK),
  s("loot", "loot", "Loot tables and rolls.", LOOT),
];

export const ACTION_STARTERS: Starter[] = [
  s("inventory", "inventory", "Everything the inventory parts show: ctx.get(\"inventory\").", A_INVENTORY),
  s("item-note", "item-note", "An item's note, for the phone's item sheet.", A_ITEM_NOTE),
  s("move", "move", "Moves items between inventory, bank, stashes and other players.", A_MOVE),
  s("pay", "pay", "Moves money between containers (bank fee included).", A_PAY),
  s("equip", "equip", "Equips or unequips an item.", A_EQUIP),
  s("buy", "buy", "Buys from an open merchant.", A_BUY),
  s("sell", "sell", "Sells to an open merchant.", A_SELL),
  s("haggle", "haggle", "Haggles with a merchant once (the DM resets the results).", A_HAGGLE),
  s("grant", "grant", "The DM gives loot to a character.", A_GRANT),
  s("restock", "restock", "The DM rolls a merchant's stock again.", A_RESTOCK),
  s("sheet", "sheet", "Keeps the sheet fields computed from equipped items up to date.", A_SHEET),
];

export const BLOCK_STARTERS: Starter[] = [
  s("container", "inventory, bank, stash", "Inventory, bank and stash blocks: purse, capacity and items.", B_CONTAINER),
  s("merchant", "merchant", "Merchant blocks: stock and prices; opens and restocks the shop.", B_MERCHANT),
  s("loot", "loot", "Loot tables: chances, and rolling for the active players.", B_LOOT),
];

/** Phone part starters (see PartHost.svelte for `ctx`). */
export const PART_STARTERS: Starter[] = [
  s("text", "Text", "The tab's text, as in the vault (its buttons and checkboxes work on the player's own note).", TEXT_PART),
  s("equipment", "Equipment slots", "The equipped items, by slot.", EQUIPMENT_PART),
  s("bag", "Bag", "The player's inventory: purse, capacity and items.", BAG_PART),
  s("places", "Bank, stashes and shops", "What the DM opened, one at a time.", PLACES_PART),
];

/** The session switches the kit's scripts read (DM view → Session). */
export const DEFAULT_SWITCHES: SwitchDef[] = [
  { key: "town", label: "Town", kind: "toggle", desc: "Players can trade with the open merchants." },
  {
    key: "merchants",
    label: "Open merchants",
    kind: "notes",
    block: "merchant",
    parent: "town",
    buttons: [{ icon: "refresh-cw", tip: "Restock", action: "restock" }],
  },
  {
    key: "haggle",
    label: "Haggling",
    kind: "toggle",
    parent: "town",
    desc: "Players may roll once per merchant for a better buyback rate.",
    buttons: [{ icon: "rotate-ccw", tip: "Reset haggle results", action: "haggle", args: { reset: true } }],
  },
  { key: "bank", label: "Bank", kind: "toggle", parent: "town", desc: "Players can deposit and withdraw at their bank." },
  { key: "stash", label: "Stashes", kind: "toggle", desc: "Players can use the open stashes they have access to." },
  { key: "stashes", label: "Open stashes", kind: "notes", block: "stash", parent: "stash" },
];

const toDef = (st: Starter): ScriptDef => ({ id: st.id, name: st.name, desc: st.desc, code: st.code, origin: st.id });

/** The kit as settings: every script, as on a new install. */
export function kitScripts(): { libs: ScriptDef[]; actions: ScriptDef[]; blocks: ScriptDef[] } {
  return { libs: LIB_STARTERS.map(toDef), actions: ACTION_STARTERS.map(toDef), blocks: BLOCK_STARTERS.map(toDef) };
}
