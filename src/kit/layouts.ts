/**
 * Example parts of the visual layouts: the tab's text, and the inventory (equipment slots, bag,
 * bank, stashes, shops) drawn by elements. Taps and drags are actions calling the parts' functions
 * (their setup scripts, in parts/); drags name the elements they drop on (DROP). The item lines' look is in
 * the global CSS (KIT_GLOBAL_CSS), shared by all these parts.
 */
import type { ElementAction, ElementType, LayoutElement, LayoutPart, TabLayout } from "../layout/model";
import { clonePart, ELEMENT_TYPES } from "../layout/model";

import BAG_SETUP from "./parts/bag.setup.js?raw";
import EQUIPMENT_SETUP from "./parts/equipment.setup.js?raw";
import EQUIPMENT_CSS from "./parts/equipment.css?raw";
import PLACES_SETUP from "./parts/places.setup.js?raw";
import GLOBAL_CSS from "./parts/global.css?raw";

/** The global CSS of a new install: the look of the example parts' item lines. */
export const KIT_GLOBAL_CSS = GLOBAL_CSS;

/** A tap that calls the part's function `fn` (args: an expression; an array gives several). */
const tapCalls = (id: string, fn: string, args?: string): ElementAction[] => [{ id, trigger: "tap", effect: "part", fn, ...(args ? { args } : {}) }];

/** Where items are dropped (ids of the example parts' elements). */
export const DROP = { bag: "bag-drop", slot: "equipment-slot", places: ["bank-place", "stashes-place", "shops-place"] };

export type ItemFrom = "bag" | "slot" | "place";

/**
 * The drag actions of an item line: from the bag or a slot, onto a slot, the bank, a stash or a
 * shop when that part `accepts` it (its `dropped` runs); from a slot or a place, onto the bag.
 * `to`: the ids of those drop places; `id(n)`: the actions' ids.
 */
export function itemDrags(from: ItemFrom, id: (n: string) => string, to: { bag: string[]; slots: string[]; places: string[] } = { bag: [DROP.bag], slots: [DROP.slot], places: DROP.places }): ElementAction[] {
  if (from === "place") return [{ id: id("to-bag"), trigger: "drag", dropOn: to.bag, effect: "part", fn: "toBag", args: "[parent, item]" }];
  const src = from === "bag" ? '{ from: "bag", item }' : '{ from: "slot", item, slot: parent.id }';
  const out: ElementAction[] = [
    { id: id("drag"), trigger: "drag", dropOn: [...to.slots, ...to.places], when: `targetPart.accepts(target, ${src})`, effect: "part", fnOf: "target", fn: "dropped", args: `[target, ${src}]` },
  ];
  // Out of a slot, onto the bag: unequipped.
  if (from === "slot") out.push({ id: id("to-bag"), trigger: "drag", dropOn: to.bag, effect: "part", fnOf: "target", fn: "dropped", args: src });
  return out;
}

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
function itemLine(el: ReturnType<typeof maker>, o: Partial<LayoutElement>, extra: LayoutElement[] = []): LayoutElement {
  return el("row", { style: "ph-itembtn", ...o }, [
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
    elements: [
      // Where items are dropped on the bag (their drag actions name it).
      el("group", { id: DROP.bag }, [
        el("group", { label: "Bag", style: "card" }, [
          el("row", { when: "money" }, [
            el("group", {}, [el("text", { label: "Purse", style: "muted" }), el("text", { label: "{me.purse}", style: "big bold" })]),
            el("button", { label: "Coins…", style: "end", actions: tapCalls("bag-coins", "coins") }),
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
          [
            itemLine(el, { actions: [...tapCalls("bag-select", "select", "item"), ...itemDrags("bag", (n) => `bag-${n}`)] }),
          ],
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
          // A slot: items from the bag or another slot that fit are dropped here (their drag actions).
          { id: DROP.slot, style: "ph-slot{item.item !== null ? ' filled' : ''}{item.shared ? ' shared' : ''}" },
          [
            el("text", { label: "{item.name}", style: "ph-slot-name" }),
            el("list", { path: "part.inSlot(item)", layout: "stack", empty: "Empty" }, [
              el(
                "group",
                {
                  style: "ph-slot-item",
                  actions: [
                    ...tapCalls("equipment-select", "select", "[item, parent.id]"),
                    ...itemDrags("slot", (n) => `equipment-${n}`),
                  ],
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

/** The DM switches of the places' tabs: the bank; the stashes and the shops, each with its notes. */
export const PLACE_SWITCHES: Record<PlaceKind, NonNullable<LayoutElement["dmSwitch"]>> = {
  bank: { key: "bank", label: "Bank", desc: "Players can deposit and withdraw at their bank." },
  stash: { key: "stash", label: "Stashes", desc: "Players can use the open stashes they have access to.", notes: { key: "stashes", label: "Open stashes", block: "stash" } },
  shop: {
    key: "town",
    label: "Town",
    desc: "Players can trade with the open merchants.",
    notes: { key: "merchants", label: "Open merchants", block: "merchant", buttons: [{ icon: "refresh-cw", tip: "Restock", action: "restock" }] },
  },
};

/**
 * One tab of the places part: the bank, the open stashes or the open shops. The DM turns it on
 * (its switch, in the DM view, picking the stashes or merchants); it shows while it has a place.
 */
function placeTab(el: ReturnType<typeof maker>, kind: PlaceKind): LayoutElement {
  const id = kind === "bank" ? "bank" : kind === "stash" ? "stashes" : "shops";
  const names: Record<PlaceKind, string> = { bank: "Bank", stash: "Stashes", shop: "Shops" };
  const of = `part.of('${kind}')`;
  return el("group", { label: names[kind], dmSwitch: structuredClone(PLACE_SWITCHES[kind]), when: `${of}.length` }, [
    el("list", { path: of, ...(kind === "bank" ? {} : { tabsBy: "item.label", tabAll: false }), layout: "stack", empty: "" }, [
      // From the bag or a slot: put here, or sold to this shop (their drag actions).
      el("group", { id: `${id}-place` }, [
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
                  el("button", { label: "Haggle (DC {item.shop.haggle.dc})", when: "item.shop.haggle.result === null", actions: tapCalls(`${id}-haggle`, "haggle", "item") }),
                  el("text", { label: "Haggle: {item.shop.haggle.result ? 'success, better sell prices' : 'failed'}", style: "muted", when: "item.shop.haggle.result !== null" }),
                ],
              ),
            ])
          : // A bank or a stash: its purse and capacity.
            el("group", { label: "{item.label}", style: "card" }, [
              el("row", { when: "money" }, [
                el("group", {}, [el("text", { label: "Purse", style: "muted" }), el("text", { label: "{item.stored.purse}", style: "big bold" })]),
                el("button", { label: kind === "bank" ? "Withdraw…" : "Take coins…", style: "end", actions: tapCalls(`${id}-coins`, "coins", "item") }),
              ]),
              el("text", { label: "{item.stored.used} / {item.stored.max} {unit}", style: "muted", when: "item.stored.max !== null" }),
              el("bar", { path: "item.stored.used", max: "item.stored.max", when: "item.stored.max !== null" }),
            ]),
        el("list", { style: "card", path: "part.items(item)", tabsBy: "item.tab", tabOrder: "categoryTabs", tabAll: true, empty: "Empty", layout: "lines" }, [
          itemLine(
            el,
            // Tap: buy it (a shop) or take it. Drag it to the bag: the same, with the quantity asked.
            { actions: [...tapCalls(`${id}-select`, "select", "[parent, item]"), ...itemDrags("place", (n) => `${id}-${n}`)] },
            kind === "shop" ? [el("text", { label: "{item.price}", style: "ph-price", when: "item.price" })] : [],
          ),
        ]),
        el("text", { label: "Hold an item to drag it between your bag, your equipment and {item.label}.", style: "muted small center" }),
      ]),
    ]),
  ]);
}

/**
 * The bank, the stashes and the shops: one part, one tab each (bar shown when more than one is
 * open). Each tab is turned on by the DM; the stashes and shops tabs with the notes the DM picks.
 * Their setup script is places.setup.js.
 */
function placesPart(): LayoutPart {
  const el = maker("places-");
  const kinds: PlaceKind[] = ["bank", "stash", "shop"];
  return {
    id: "places",
    name: "Bank, stashes and shops",
    origin: "places",
    source: "action",
    action: "inventory",
    ownOnly: true,
    when: kinds.map((k) => `part.of('${k}').length`).join(" || "),
    setup: PLACES_SETUP,
    elements: [el("tabs", {}, kinds.map((k) => placeTab(el, k)))],
  };
}

/** The example parts, by id: what "Add a part" offers and what "Reset" goes back to. */
export const PART_EXAMPLES: Record<string, { name: string; desc: string; make: () => LayoutPart }> = {
  text: { name: "Text", desc: "The tab's text, as in the vault.", make: textPart },
  equipment: { name: "Equipment", desc: "Equipped items, by slot (EQUIPMENT.slots of the config).", make: equipmentPart },
  bag: { name: "Bag", desc: "The player's inventory: purse, capacity and items.", make: bagPart },
  places: {
    name: "Bank, stashes and shops",
    desc: "One tab each, turned on by the DM (the stashes and merchants it opens); haggling has its own switch.",
    make: placesPart,
  },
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
  const ids = kind === "player" ? ["text"] : ["equipment", "bag", "places", "text"];
  return { parts: ids.map((id) => examplePart(id)!) };
}
