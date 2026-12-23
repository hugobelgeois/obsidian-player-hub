/**
 * The kit: example scripts shipped with the plugin (an inventory with money, capacity, equipment,
 * a bank, stashes, merchants and loot tables). Nothing in the plugin depends on them: they are copied
 * into the settings, where the DM changes, replaces or deletes them.
 */
import type { ScriptDef } from "../scripts/api";
import { configScript } from "./configScript";
import { kitMenus, menuOfferId } from "./menus";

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
import BLOCK_LINES from "./lib/block-lines.ts?script";
import VIEWS from "./lib/views.ts?script";
import ACCESS from "./lib/access.ts?script";
import UI from "./lib/ui.ts?script";

import A_INVENTORY from "./actions/inventory.ts?script";
import A_ITEM_NOTE from "./actions/item-note.ts?script";
import A_ITEMS_IMPORT from "./actions/items-import.ts?script";
import A_ITEM_REMOVE from "./actions/item-remove.ts?script";
import A_LINK from "./actions/link.ts?script";
import A_MOVE from "./actions/move.ts?script";
import A_PAY from "./actions/pay.ts?script";
import A_EQUIP from "./actions/equip.ts?script";
import A_BUY from "./actions/buy.ts?script";
import A_SELL from "./actions/sell.ts?script";
import A_HAGGLE from "./actions/haggle.ts?script";
import A_GRANT from "./actions/grant.ts?script";
import A_RESTOCK from "./actions/restock.ts?script";
import A_SHEET from "./actions/sheet.ts?script";

import A_CONTAINER_VIEW from "./actions/container-view.ts?script";
import A_MERCHANT_VIEW from "./actions/merchant-view.ts?script";
import A_LOOT_VIEW from "./actions/loot-view.ts?script";
import A_SHOP_OPEN from "./actions/shop-open.ts?script";
import A_SHOP_RARITY from "./actions/shop-rarity.ts?script";
import A_LOOT_ROLL from "./actions/loot-roll.ts?script";
import A_PLACE_VIEW from "./actions/place-view.ts?script";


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
  s("block-lines", "block-lines", "Changing the item lines of an inventory, bank, stash or merchant block of a note.", BLOCK_LINES),
  s("ui", "ui", "Running an action as the DM from Obsidian, with its message as a notice.", UI),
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
  s("link", "link", "What a tapped [[link]] shows on the phone: an item opens as its sheet.", A_LINK),
  s("move", "move", "Moves items between inventory, bank, stashes and other players.", A_MOVE),
  s("pay", "pay", "Moves money between containers (bank fee included).", A_PAY),
  s("equip", "equip", "Equips or unequips an item.", A_EQUIP),
  s("buy", "buy", "Buys from an open merchant.", A_BUY),
  s("sell", "sell", "Sells to an open merchant.", A_SELL),
  s("haggle", "haggle", "Haggles with a merchant once (the DM resets the results).", A_HAGGLE),
  s("grant", "grant", "The DM gives loot to a character.", A_GRANT),
  s("restock", "restock", "The DM rolls a merchant's stock again.", A_RESTOCK),
  s("sheet", "sheet", "Keeps the sheet fields computed from equipped items up to date.", A_SHEET),
  s("container-view", "container-view", "What the inventory, bank and stash block part shows in notes.", A_CONTAINER_VIEW),
  s("merchant-view", "merchant-view", "What the merchant block part shows in notes.", A_MERCHANT_VIEW),
  s("loot-view", "loot-view", "What the loot table block part shows in notes.", A_LOOT_VIEW),
  s("shop-open", "shop-open", "The DM opens or closes a merchant (the merchant block's button).", A_SHOP_OPEN),
  s("shop-rarity", "shop-rarity", "The DM sets how much of each rarity a merchant stocks (0 to 1).", A_SHOP_RARITY),
  s("loot-roll", "loot-roll", "The DM rolls a loot table for the active players, then distributes (the loot block's button).", A_LOOT_ROLL),
  s("items-import", "items-import", "The DM adds a note's items (its named statblocks) to an inventory, bank, stash or merchant block (the block's button).", A_ITEMS_IMPORT),
  s("item-remove", "item-remove", "The DM removes a line of an inventory, bank, stash or merchant block (the line's ✕).", A_ITEM_REMOVE),
  s("place-view", "place-view", "A bank, stash or merchant block as the player's open place (read through by elements of the Bank, stashes and shops part).", A_PLACE_VIEW),
];

/** Block views (scripts drawing code blocks in notes): the kit has none any more; global elements draw its blocks (kit/layouts.ts, kitBlockElements). */
export const BLOCK_STARTERS: Starter[] = [];

const toDef = (st: Starter): ScriptDef => ({ id: st.id, name: st.name, desc: st.desc, code: st.code, origin: st.id });

/** Ids of every script of the kit, and of its menus (`menu:<id>`). */
export function kitIds(): string[] {
  return [...[...LIB_STARTERS, ...ACTION_STARTERS, ...BLOCK_STARTERS].map((s) => s.id), ...kitMenus().map((m) => menuOfferId(m.id))];
}

/** The kit as settings: every script, as on a new install. */
export function kitScripts(): { libs: ScriptDef[]; actions: ScriptDef[]; blocks: ScriptDef[] } {
  return { libs: LIB_STARTERS.map(toDef), actions: ACTION_STARTERS.map(toDef), blocks: BLOCK_STARTERS.map(toDef) };
}

/** A short fingerprint of a script's text. */
export function textHash(text: string): string {
  const s = text.replace(/\r/g, "");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

/** The kit's scripts by kind and id: a library and an action may have the same id (equip, sheet). The config is left out: it is the DM's. */
function shipped(): Map<string, string> {
  const of = (kind: string, list: Starter[]) => list.filter((s) => s.id !== "config").map((s): [string, string] => [`${kind}/${s.id}`, s.code]);
  return new Map([...of("libs", LIB_STARTERS), ...of("actions", ACTION_STARTERS)]);
}

/** The fingerprint of each kit script as shipped now, by "kind/id". */
export function kitHashes(): Record<string, string> {
  return Object.fromEntries([...shipped()].map(([key, code]) => [key, textHash(code)]));
}

/** Kit scripts replaced since, in settings saved before `kitCode`: their fingerprints as shipped then. */
const SHIPPED_BEFORE: Record<string, string[]> = { "actions/item-note": ["d215b3ad"] };

/**
 * Brings the saved kit scripts the DM never changed to this version (in place). `saved`: the
 * fingerprints of the kit they were saved with (settings `kitCode`). Changed ones stay as they are,
 * and so do those needing a library that was changed or deleted: it may lack what they use.
 */
export function updateKitScripts(scripts: { libs: ScriptDef[]; actions: ScriptDef[] }, saved: Record<string, string> = {}): void {
  const kit = shipped();
  /** The kit's code for a script nobody changed (undefined: changed, or not of the kit). */
  const kitCode = (kind: "libs" | "actions", d: ScriptDef): string | undefined => {
    const key = `${kind}/${d.origin}`;
    const code = kit.get(key);
    if (code === undefined || d.file) return undefined;
    const h = textHash(d.code);
    return h === textHash(code) || h === saved[key] || SHIPPED_BEFORE[key]?.includes(h) ? code : undefined;
  };
  const libOk = new Map<string, boolean>(["config", "obsidian", "markdown", "yaml"].map((n) => [n, true]));
  const needsOk = (code: string): boolean => [...code.matchAll(/require\("([^"]+)"\)/g)].every((m) => isOk(m[1]));
  const isOk = (name: string): boolean => {
    const known = libOk.get(name);
    if (known !== undefined) return known;
    libOk.set(name, true);
    const d = scripts.libs.find((x) => x.name === name);
    const code = d && kitCode("libs", d);
    const ok = code !== undefined && needsOk(code);
    libOk.set(name, ok);
    return ok;
  };
  const updates: [ScriptDef, string][] = [];
  for (const kind of ["libs", "actions"] as const)
    for (const d of scripts[kind]) {
      const code = kitCode(kind, d);
      if (code !== undefined && code !== d.code && needsOk(code)) updates.push([d, code]);
    }
  for (const [d, code] of updates) d.code = code;
}
