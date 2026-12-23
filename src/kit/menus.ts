/**
 * The kit's menus (Settings → Menus): the windows its actions open in Obsidian with `hub.menu`
 * (loot-roll, items-import, shop-rarity). Each action gives the variables named here; buttons call
 * the functions it gives ("Part function", which falls back to the menu's variables).
 */
import type { ElementAction, LayoutElement, MenuDef } from "../layout/model";

/** Ids of the kit's menus, as `kitOffered` records them (menus added once, like scripts). */
export const menuOfferId = (id: string) => `menu:${id}`;

let n = 0;
const id = (menu: string) => `${menu}-${++n}`;

const tap = (menu: string, fn: string, args?: string, closeMenu?: boolean): ElementAction => ({ id: id(menu), trigger: "tap", effect: "part", fn, ...(args ? { args } : {}), ...(closeMenu ? { closeMenu } : {}) });

function shopRarity(): MenuDef {
  const m = "shop-rarity";
  const el = (e: Omit<LayoutElement, "id">): LayoutElement => ({ id: id(m), ...e }) as LayoutElement;
  return {
    id: m,
    name: "Shop rarities",
    title: "Rarities: {shop}",
    vars: [
      { name: "shop", desc: "The merchant's name" },
      { name: "rows", desc: "Each rarity: { name, ratio, lines, info, i }" },
      { name: "stocked", desc: "Whether the shop's stock is rolled already" },
      { name: "input", desc: "What is typed: pct (a percent per rarity)" },
      { name: "save", desc: "Saves; save(true) restocks too" },
    ],
    elements: [
      el({ type: "text", label: "How much of each rarity the shop has when its stock is rolled: 100% = all that its note lists, 0% = none.", style: "muted" }),
      el({
        type: "list",
        path: "rows",
        layout: "stack",
        children: [
          el({
            type: "row",
            children: [
              el({ type: "input", label: "{name} (%)", key: "pct.{i}", inputKind: "number", min: "0", max: "100", step: "5" }),
              el({ type: "text", label: "{info}", style: "muted" }),
            ],
          }),
        ],
      }),
      el({
        type: "row",
        children: [
          el({ type: "button", label: "Save for the next restock", when: "stocked", actions: [tap(m, "save", "false", true)] }),
          el({ type: "button", label: "Save and restock", style: "cta", when: "stocked", actions: [tap(m, "save", "true", true)] }),
          el({ type: "button", label: "Save", style: "cta", when: "!stocked", actions: [tap(m, "save", "false", true)] }),
        ],
      }),
    ],
  };
}

function itemsImport(): MenuDef {
  const m = "items-import";
  const el = (e: Omit<LayoutElement, "id">): LayoutElement => ({ id: id(m), ...e }) as LayoutElement;
  return {
    id: m,
    name: "Import items",
    title: "Import items into {target}",
    vars: [
      { name: "target", desc: "The note whose block gets the items" },
      { name: "notes", desc: "The notes holding items: { path, name }" },
      { name: "input", desc: "What is picked: from (a note's path)" },
      { name: "pick", desc: "Imports the items of the note picked" },
    ],
    elements: [
      el({ type: "input", label: "Items of the note", key: "from", inputKind: "choice", choices: "notes" }),
      el({ type: "button", label: "Import", style: "cta", actions: [tap(m, "pick", undefined, true)] }),
    ],
  };
}

function lootRoll(): MenuDef {
  const m = "loot-roll";
  const el = (e: Omit<LayoutElement, "id">): LayoutElement => ({ id: id(m), ...e }) as LayoutElement;
  return {
    id: m,
    name: "Loot",
    title: "Loot: {source}",
    vars: [
      { name: "source", desc: "The loot table's note" },
      { name: "rows", desc: "One per active player: { i, name, line, drops: [{ i, j, kind, coins, qty, name, missing }] }" },
      { name: "input", desc: "What is typed (the rows' coins and quantities)" },
      { name: "reroll", desc: "Rolls one player's loot again: reroll(i)" },
      { name: "rerollAll", desc: "Rolls everyone's again" },
      { name: "remove", desc: "Takes a drop away: remove(i, j)" },
      { name: "distribute", desc: "Hands the loot out" },
    ],
    elements: [
      el({
        type: "list",
        path: "rows",
        layout: "stack",
        empty: "No active players.",
        children: [
          el({
            type: "group",
            style: "card",
            children: [
              el({
                type: "row",
                children: [
                  el({ type: "text", label: "{name}", style: "bold" }),
                  el({ type: "button", label: "Reroll", style: "compact", actions: [tap(m, "reroll", "i")] }),
                ],
              }),
              el({ type: "text", label: "{line}", style: "muted" }),
              el({
                type: "list",
                path: "drops",
                layout: "stack",
                empty: "Nothing.",
                children: [
                  el({
                    type: "row",
                    children: [
                      el({ type: "input", label: "Coins", key: "rows.{i}.drops.{j}.coins", inputKind: "text", when: "kind == 'coins'" }),
                      el({ type: "input", label: "{name}", key: "rows.{i}.drops.{j}.qty", inputKind: "number", min: "0", when: "kind == 'item'" }),
                      el({ type: "text", label: "not in catalog", style: "tag", when: "missing" }),
                      el({ type: "button", label: "✕", style: "compact", actions: [tap(m, "remove", "[i, j]")] }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
      el({
        type: "row",
        children: [
          el({ type: "button", label: "Reroll all", actions: [tap(m, "rerollAll")] }),
          el({ type: "button", label: "Distribute", style: "cta", actions: [tap(m, "distribute", undefined, true)] }),
        ],
      }),
    ],
  };
}

/** The kit's menus, new objects each time. */
export function kitMenus(): MenuDef[] {
  n = 0;
  return [lootRoll(), itemsImport(), shopRarity()];
}
