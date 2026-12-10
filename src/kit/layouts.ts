/**
 * Example parts of the visual layouts: the tab's text, and the inventory (equipment slots, bag,
 * bank, stashes, shops) drawn by elements with small scripts. Their setup scripts are in parts/.
 */
import type { ElementType, LayoutElement, LayoutPart, TabLayout } from "../layout/model";
import { clonePart, ELEMENT_TYPES } from "../layout/model";

import BAG_SETUP from "./parts/bag.setup.js?raw";
import BAG_CSS from "./parts/bag.css?raw";
import EQUIPMENT_SETUP from "./parts/equipment.setup.js?raw";
import EQUIPMENT_CSS from "./parts/equipment.css?raw";
import PLACES_SETUP from "./parts/places.setup.js?raw";
import PLACES_CSS from "./parts/places.css?raw";

/** Elements with ids fixed by their part (the phone remembers open tabs by id). */
function maker(prefix: string) {
  let n = 0;
  return (type: ElementType, o: Partial<LayoutElement> = {}, children?: LayoutElement[]): LayoutElement => {
    const e: LayoutElement = { id: `${prefix}${++n}`, type, ...o };
    if (ELEMENT_TYPES[type].container) e.children = children ?? [];
    return e;
  };
}

function textPart(): LayoutPart {
  const el = maker("text-");
  return { id: "text", name: "Text", source: "none", origin: "text", elements: [el("note")] };
}

/** One line of an item list (bag, bank, shop): quantity, icon and name, tags, value. */
function itemLine(el: ReturnType<typeof maker>, script: string, extra: LayoutElement[] = []): LayoutElement {
  return el("row", { style: "ph-itembtn", script }, [
    el("text", { label: "{item.qty}×", style: "ph-qty" }),
    el("row", { style: "ph-name" }, [el("icon", { path: "item.icon", style: "ph-type-icon" }), el("text", { label: "{item.name}" })]),
    el("text", { label: "Equipped", style: "tag eq", when: "item.equipped && !item.inSlots.length" }),
    el("text", { label: "{item.rarity}", style: "tag", when: "item.rarity" }),
    el("text", { label: "{item.summary}", style: "ph-summary", when: "item.summary" }),
    ...extra,
  ]);
}

function bagPart(): LayoutPart {
  const el = maker("bag-");
  return {
    id: "bag",
    name: "Bag",
    origin: "bag",
    source: "action",
    action: "inventory",
    ownOnly: true,
    setup: BAG_SETUP,
    css: BAG_CSS,
    elements: [
      el("group", { script: "// Items dropped on the bag (from a slot, the bank, a stash or a shop).\nctx.drop({ accept: ctx.part.accepts, drop: ctx.part.dropped });" }, [
        el("group", { label: "Bag", style: "card" }, [
          el("row", { when: "money" }, [
            el("group", {}, [el("text", { label: "Purse", style: "muted" }), el("text", { label: "{me.purse}", style: "big bold" })]),
            el("button", { label: "Coins…", style: "end", script: "ctx.tap(() => ctx.part.coins());" }),
          ]),
          el("text", { label: "{me.used}{me.usedAll !== me.used ? ' (' + me.usedAll + ')' : ''} / {me.max} {unit}", style: "muted", when: "me.max !== null" }),
          el("bar", { path: "me.used", max: "me.max", when: "me.max !== null" }),
        ]),
        el(
          "list",
          {
            style: "card",
            path: "me.items",
            filter: "!(equipment && item.inSlots.length)",
            tabsBy: "item.tab",
            tabOrder: "categoryTabs",
            tabAll: true,
            tabInfo: "part.tabCap(tab)",
            empty: "Empty",
            layout: "lines",
          },
          [itemLine(el, "// Tap: the item's sheet. Hold: drag it to a slot, the bank, a shop…\nctx.tap(() => ctx.part.select(ctx.item));\nctx.drag({ from: \"bag\", item: ctx.item }, ctx.item.name);")],
        ),
      ]),
    ],
  };
}

function equipmentPart(): LayoutPart {
  const el = maker("equipment-");
  return {
    id: "equipment",
    name: "Equipment",
    origin: "equipment",
    source: "action",
    action: "inventory",
    ownOnly: true,
    when: "equipment",
    setup: EQUIPMENT_SETUP,
    css: EQUIPMENT_CSS,
    elements: [
      el("list", { label: "Equipment", style: "card", path: "equipment", layout: "grid", empty: "" }, [
        el(
          "group",
          {
            style: "ph-slot{item.item !== null ? ' filled' : ''}{item.shared ? ' shared' : ''}",
            script: "// Items from the bag or another slot that fit here.\nconst slot = ctx.item;\nctx.drop({ accept: (src) => ctx.part.accepts(slot, src), drop: (src) => ctx.part.dropped(slot, src) });",
          },
          [
            el("text", { label: "{item.name}", style: "ph-slot-name" }),
            el("list", { path: "part.inSlot(item)", layout: "stack", empty: "Empty" }, [
              el(
                "group",
                {
                  style: "ph-slot-item",
                  script: "// Tap: the item's sheet. Hold: drag it to another slot or to the bag.\nctx.tap(() => ctx.part.select(ctx.item, ctx.parent.id));\nctx.drag({ from: \"slot\", item: ctx.item, slot: ctx.parent.id }, ctx.item.name);",
                },
                [
                  el("row", { style: "ph-slot-label" }, [el("icon", { path: "item.icon", style: "ph-type-icon" }), el("text", { label: "{item.name}" })]),
                  el("text", { label: "{item.summary}", style: "ph-summary", when: "item.summary" }),
                ],
              ),
            ]),
          ],
        ),
      ]),
    ],
  };
}

type PlaceKind = "bank" | "stash" | "shop";

/**
 * A bank, the open stashes or the open shops: one part each, shown while the DM has it on (its
 * switch, in the DM view). The three share their setup script (places.setup.js), each listing its kind.
 */
function placePart(kind: PlaceKind): LayoutPart {
  const id = kind === "bank" ? "bank" : kind === "stash" ? "stashes" : "shops";
  const el = maker(`${id}-`);
  const switches: Record<PlaceKind, LayoutPart["dmSwitch"]> = {
    bank: { key: "bank", label: "Bank", desc: "Players can deposit and withdraw at their bank." },
    stash: { key: "stash", label: "Stashes", desc: "Players can use the open stashes they have access to.", notes: { key: "stashes", label: "Open stashes", block: "stash" } },
    shop: {
      key: "town",
      label: "Town",
      desc: "Players can trade with the open merchants.",
      notes: { key: "merchants", label: "Open merchants", block: "merchant", buttons: [{ icon: "refresh-cw", tip: "Restock", action: "restock" }] },
    },
  };
  const names: Record<PlaceKind, string> = { bank: "Bank", stash: "Stashes", shop: "Shops" };
  const of = `part.of('${kind}')`;
  return {
    id,
    name: names[kind],
    origin: id,
    source: "action",
    action: "inventory",
    ownOnly: true,
    dmSwitch: switches[kind],
    when: `${of}.length`,
    setup: PLACES_SETUP,
    css: PLACES_CSS,
    elements: [
      el("list", { path: of, ...(kind === "bank" ? {} : { tabsBy: "item.label", tabAll: false }), layout: "stack", empty: "" }, [
        el("group", { script: "// From the bag or a slot: put it here, or sell it to this shop.\nconst place = ctx.item;\nctx.drop({ accept: (src) => ctx.part.accepts(place, src), drop: (src) => ctx.part.dropped(place, src) });" }, [
          kind === "shop"
            ? // A shop: both purses, haggling (its own switch, under Town).
              el("group", { label: "{item.shop.name}", style: "card" }, [
                el("row", { when: "money" }, [
                  el("group", {}, [el("text", { label: "Your purse", style: "muted" }), el("text", { label: "{me.purse}", style: "bold" })]),
                  el("group", { style: "end right", when: "item.shop.purse !== null" }, [el("text", { label: "Merchant's purse", style: "muted" }), el("text", { label: "{item.shop.purse}" })]),
                ]),
                el(
                  "row",
                  {
                    label: "Haggle",
                    when: "item.shop.haggle.allowed",
                    dmSwitch: {
                      key: "haggle",
                      label: "Haggling",
                      desc: "Players may roll once per merchant for a better buyback rate.",
                      buttons: [{ icon: "rotate-ccw", tip: "Reset haggle results", action: "haggle", args: { reset: true } }],
                    },
                  },
                  [
                    el("button", { label: "Haggle (DC {item.shop.haggle.dc})", when: "item.shop.haggle.result === null", script: "ctx.tap(() => ctx.part.haggle(ctx.item));" }),
                    el("text", { label: "Haggle: {item.shop.haggle.result ? 'success, better sell prices' : 'failed'}", style: "muted", when: "item.shop.haggle.result !== null" }),
                  ],
                ),
              ])
            : // A bank or a stash: its purse and capacity.
              el("group", { label: "{item.label}", style: "card" }, [
                el("row", { when: "money" }, [
                  el("group", {}, [el("text", { label: "Purse", style: "muted" }), el("text", { label: "{item.stored.purse}", style: "big bold" })]),
                  el("button", { label: kind === "bank" ? "Withdraw…" : "Take coins…", style: "end", script: "ctx.tap(() => ctx.part.coins(ctx.item));" }),
                ]),
                el("text", { label: "{item.stored.used} / {item.stored.max} {unit}", style: "muted", when: "item.stored.max !== null" }),
                el("bar", { path: "item.stored.used", max: "item.stored.max", when: "item.stored.max !== null" }),
              ]),
          el("list", { style: "card", path: "part.items(item)", tabsBy: "item.tab", tabOrder: "categoryTabs", tabAll: true, empty: "Empty", layout: "lines" }, [
            itemLine(
              el,
              kind === "shop"
                ? "// Tap: buy it. Hold: drag it to the bag or equipment.\nconst place = ctx.parent;\nctx.tap(() => ctx.part.select(place, ctx.item));\nctx.drag({ from: \"place\", item: ctx.item, toBag: () => ctx.part.toBag(place, ctx.item) }, ctx.item.name);"
                : "// Tap: take it. Hold: drag it to the bag or equipment.\nconst place = ctx.parent;\nctx.tap(() => ctx.part.select(place, ctx.item));\nctx.drag({ from: \"place\", item: ctx.item, toBag: () => ctx.part.toBag(place, ctx.item) }, ctx.item.name);",
              kind === "shop" ? [el("text", { label: "{item.price}", style: "ph-price", when: "item.price" })] : [],
            ),
          ]),
          el("text", { label: "Hold an item to drag it between your bag, your equipment and {item.label}.", style: "muted small center" }),
        ]),
      ]),
    ],
  };
}

/** The example parts, by id: what "Add a part" offers and what "Reset" goes back to. */
export const PART_EXAMPLES: Record<string, { name: string; desc: string; make: () => LayoutPart }> = {
  text: { name: "Text", desc: "The tab's text, as in the vault.", make: textPart },
  equipment: { name: "Equipment", desc: "Equipped items, by slot (EQUIPMENT.slots of the config).", make: equipmentPart },
  bag: { name: "Bag", desc: "The player's inventory: purse, capacity and items.", make: bagPart },
  bank: { name: "Bank", desc: "The player's bank, while the DM has it open.", make: () => placePart("bank") },
  stashes: { name: "Stashes", desc: "The stashes the DM opened, one tab each.", make: () => placePart("stash") },
  shops: { name: "Shops", desc: "The merchants the DM opened, one tab each; haggling has its own switch.", make: () => placePart("shop") },
};

/** A new copy of an example part (new ids, so a tab can hold copies of several). */
export function examplePart(id: string): LayoutPart | null {
  const ex = PART_EXAMPLES[id];
  if (!ex) return null;
  const p = ex.make();
  // Element ids stay as made: phones remember open tabs by them.
  return { ...p, id: clonePart(p).id };
}

/** The default layouts of the player page: the Player tab (its text) and the Inventory tab. */
export function defaultTabLayout(kind: "player" | "inventory"): TabLayout {
  const ids = kind === "player" ? ["text"] : ["equipment", "bag", "bank", "stashes", "shops", "text"];
  return { parts: ids.map((id) => examplePart(id)!) };
}
