/**
 * What the phone's inventory parts show (the "inventory" action returns it): the player's
 * inventory, equipment slots, and what the DM opened (bank, stashes, shops), ready to draw.
 */
import { EQUIPMENT } from "./config";
import { capacityOf, catalog, categoryTabs, hasMoney, hasSlots, isMissing, itemSheetPath, open, openMerchants, openStashes, readContainer, rules, stashAllows } from "./game";
import { lines, typeResolver } from "./equip";
import { haggled, shop } from "./shops";
import { categoryTab, OTHER_TAB } from "./categories";
import { entryKey, entryName, linesCapacity, unitCapacity, usedCapacity, type StackEntry } from "./items";
import { coinsValue, formatAmount, formatPurse } from "./money";
import { buyPrice, sellPrice } from "./trade";
import { slotContents, slotList, type EquipType } from "./equipment";
import type { BlockKind, ContainerBlock } from "./blocks";
import type { Catalog } from "./catalog";

/** A container: a character's inventory or bank, or a stash note. */
export interface Loc {
  kind: BlockKind;
  path: string;
}

export interface ItemView {
  /** Slots this item can be equipped in (empty: none). */
  slots: string[];
  /** The slots it is equipped in (one unit in each). */
  inSlots: string[];
  index: number;
  key: string;
  name: string;
  qty: number;
  equipped: boolean;
  rarity?: string;
  category?: string;
  /** Capacity used per unit. */
  unitCap: number;
  /** Catalog price per unit, formatted. */
  value?: string;
  hasNote: boolean;
  /** The item's link (for the item sheet's note). */
  ref?: string;
  details: Record<string, string>;
  /** Equipment type icon (SVG markup). */
  icon?: string;
  /** Value shown at the end of the line, from the equipment type's summary formula. */
  summary?: string;
  /** Its link leads to no item (its note or its block is gone, or was renamed). */
  missing: boolean;
  /** Inventory tab it is listed under. */
  tab: string;
}

export interface ContainerView {
  loc: Loc;
  title: string;
  purse: string;
  purseValue: number;
  used: number;
  /** Used, counting equipped items too (differs from `used` when equipped items are free). */
  usedAll: number;
  /** Capacity of each category tab's items. */
  tabCap: Record<string, { used: number; all: number }>;
  max: number | null;
  items: ItemView[];
}

export interface ShopView {
  path: string;
  name: string;
  purse: string | null;
  stock: (ItemView & { price: string | null; priceValue: number | null })[];
  /** Sell price per unit for each of my inventory lines (by index), null when not bought. */
  sell: (string | null)[];
  haggle: { allowed: boolean; result: boolean | null; dc?: number };
}

/** An equipment slot and the inventory line in it. */
export interface SlotView {
  id: string;
  name: string;
  /** Index of the equipped line in my inventory. */
  item: number | null;
  /** The item also takes other slots (e.g. two-handed): shown in each. */
  shared: boolean;
}

export interface InventoryPayload {
  me: ContainerView;
  bank: ContainerView | null;
  bankFee: number;
  stashes: ContainerView[];
  shops: ShopView[];
  others: { path: string; name: string }[];
  unit: string;
  capacityMode: string;
  currencies: string[];
  /** Equipment slots, when they are set up. */
  equipment: SlotView[] | null;
  /** Inventory tab names, in order ("Other" last); empty = no tabs. */
  categoryTabs: string[];
  /** The game uses money (purses, coins, prices). */
  money: boolean;
}

export function itemView(cat: Catalog, e: StackEntry, index: number, typeOf?: (e: StackEntry) => EquipType | undefined): ItemView {
  const r = rules();
  const info = cat.lookup(entryKey(e));
  const details: Record<string, string> = { ...(info?.details ?? {}) };
  delete details["Catalog"];
  for (const [k, v] of Object.entries(e)) {
    if (["ref", "name", "qty", "equipped", "slot"].includes(k) || v === undefined || v === null || typeof v === "object") continue;
    details[k[0].toUpperCase() + k.slice(1)] = String(v);
  }
  if (info?.size) details["Size"] ??= info.size;
  const type = typeOf?.(e);
  const category = (e.category as string) ?? info?.category;
  return {
    slots: type ? type.slots : [],
    inSlots: e.equipped ? slotList(e) : [],
    index,
    key: entryKey(e),
    name: entryName(e, info),
    qty: e.qty,
    equipped: !!e.equipped,
    rarity: (e.rarity as string) ?? info?.rarity,
    category,
    tab: categoryTab(categoryTabs(), category),
    unitCap: unitCapacity(r, e, info),
    value: info?.price !== undefined && hasMoney() ? formatAmount(r, info.price) : undefined,
    hasNote: !!itemSheetPath(cat, e),
    missing: isMissing(cat, e),
    ref: e.ref,
    details,
  };
}

/** Capacity of each category tab's items. */
export function tabCapacity(cat: Catalog, items: StackEntry[]): Record<string, { used: number; all: number }> {
  const tabs = categoryTabs();
  const r = rules();
  if (!tabs.length || r.capacity.mode === "none") return {};
  const by = new Map<string, StackEntry[]>();
  for (const e of items) {
    const t = categoryTab(tabs, (e.category as string | undefined) ?? cat.lookup(entryKey(e))?.category);
    by.set(t, [...(by.get(t) ?? []), e]);
  }
  return Object.fromEntries([...by].map(([t, es]) => [t, linesCapacity(r, es, cat.lookup)]));
}

export function containerView(cat: Catalog, loc: Loc, c: ContainerBlock, typeOf?: (e: StackEntry) => EquipType | undefined): ContainerView {
  const r = rules();
  return {
    loc,
    title: loc.kind === "stash" ? (c.name ?? hub.name(loc.path)) : loc.kind === "bank" ? "Bank" : "Inventory",
    purse: hasMoney() ? formatPurse(r, c.purse, c.kind === "bank") : "",
    purseValue: coinsValue(r, c.purse),
    used: usedCapacity(r, c, cat.lookup),
    usedAll: usedCapacity(r, c, cat.lookup, true),
    tabCap: tabCapacity(cat, c.items),
    max: capacityOf(c, cat),
    items: c.items.map((e, i) => itemView(cat, e, i, typeOf)),
  };
}

/** Adds the equipment type icon and value of each line (values use this character's stats). */
export async function decorate(views: ItemView[], entries: StackEntry[], me: string): Promise<void> {
  const ls = await lines(entries, me);
  views.forEach((v, i) => {
    const l = ls[i];
    if (v.missing) v.summary = "Not found";
    if (!l) return;
    if (l.type?.icon) v.icon = hub.icon(l.type.icon, 16) ?? undefined;
    if (l.summary) v.summary = l.summary;
  });
}

/** Everything the inventory parts of `me` show. */
export async function inventory(me: string): Promise<InventoryPayload> {
  const r = rules();
  const cat = await catalog();
  const inv = await readContainer(me, "inventory");
  const typeOf = hasSlots() ? await typeResolver(inv.items) : undefined;
  let equipment: SlotView[] | null = null;
  if (typeOf) {
    const inSlot = slotContents(inv.items, EQUIPMENT.slots, typeOf);
    equipment = EQUIPMENT.slots.map((sl) => {
      const i = inSlot.get(sl.id);
      return { id: sl.id, name: sl.name, item: i ?? null, shared: i !== undefined && !!typeOf(inv.items[i])?.all && slotList(inv.items[i])[0] !== sl.id };
    });
  }
  const tabs = categoryTabs();
  const out: InventoryPayload = {
    equipment,
    me: containerView(cat, { kind: "inventory", path: me }, inv, typeOf),
    bank: null,
    bankFee: r.bank.withdrawFee,
    stashes: [],
    shops: [],
    others: hub.active().filter((c) => c.path !== me),
    unit: r.capacity.unit,
    capacityMode: r.capacity.mode,
    currencies: r.currencies.filter((c) => c.display).map((c) => c.id).reverse(),
    money: hasMoney(),
    categoryTabs: tabs.length ? [...new Set([...tabs.map((t) => t.name.trim()), OTHER_TAB])] : [],
  };
  await decorate(out.me.items, inv.items, me);
  if (open("bank")) {
    const bank = await readContainer(me, "bank");
    out.bank = containerView(cat, { kind: "bank", path: me }, bank);
    await decorate(out.bank.items, bank.items, me);
  }
  for (const path of openStashes()) {
    try {
      const st = await readContainer(path, "stash");
      if (!stashAllows(st, me)) continue;
      const v = containerView(cat, { kind: "stash", path }, st);
      await decorate(v.items, st.items, me);
      out.stashes.push(v);
    } catch {
      /* stash note gone */
    }
  }
  const hag = haggled();
  for (const path of openMerchants()) {
    try {
      const m = await shop(path);
      const stock = m.stock.map((line, i) => {
        const p = buyPrice(r, m, line, cat.lookup);
        return { ...itemView(cat, line, i), price: p === undefined ? null : formatAmount(r, p), priceValue: p ?? null };
      });
      await decorate(stock, m.stock, me);
      const key = `${me}|${path}`;
      const result = key in hag ? hag[key] : null;
      out.shops.push({
        path,
        name: m.name,
        purse: m.purse === null ? null : formatAmount(r, m.purse),
        stock,
        sell: inv.items.map((e) => {
          const p = sellPrice(r, m, e, cat.lookup, !!result);
          return p === undefined ? null : formatAmount(r, p);
        }),
        haggle: { allowed: !!r.trade.haggle && open("haggle"), result, dc: r.trade.haggle?.dc },
      });
    } catch {
      /* merchant note gone */
    }
  }
  return out;
}
