import { evaluate, parsePercent, type Rng } from "./expr";
import { entryKey, type ItemInfo, type ItemLookup, type StackEntry } from "./items";
import { parseAmount } from "./money";
import type { Ruleset } from "./ruleset";

export interface MerchantStockLine extends StackEntry {
  /** Price override for this merchant. */
  price?: string;
}

export interface Merchant {
  name: string;
  buyback: number;
  tax: number;
  /** category -> market state name (looked up in rules.trade.market). */
  market: Record<string, string>;
  /** Base-unit purse, or null for unlimited. */
  purse: number | null;
  /** Only buys these categories (empty = everything). */
  buys: string[];
  /** rarity -> how much of its lines a stock roll keeps: 0 (none) to 1 (all, also for a rarity left out). */
  rarity: Record<string, number>;
  stock: MerchantStockLine[];
  /** Raw qty strings were already rolled into numbers. */
  rolled: boolean;
}

/** A rarity's ratio, from 0 to 1 (a percentage works too). */
export function parseRatio(v: unknown): number {
  return Math.min(1, Math.max(0, parsePercent(v, 1)));
}

export function parseMerchant(raw: unknown, rules: Ruleset, fallbackName: string): Merchant {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const market: Record<string, string> = {};
  for (const [k, v] of Object.entries((r.market as object) ?? {})) market[k] = String(v);
  const rarity: Record<string, number> = {};
  for (const [k, v] of Object.entries((r.rarity as object) ?? {})) rarity[k] = parseRatio(v);
  const stock = (Array.isArray(r.stock) ? r.stock : []).map((s) => {
    const o = { ...(s as Record<string, unknown>) };
    return o as MerchantStockLine;
  });
  return {
    name: String(r.name ?? fallbackName),
    buyback: parsePercent(r.buyback, rules.trade.buyback),
    tax: parsePercent(r.tax, rules.trade.tax),
    market,
    purse: r.purse === undefined || r.purse === null || r.purse === "" ? null : parseAmount(rules, r.purse),
    buys: Array.isArray(r.buys) ? r.buys.map(String) : r.buys ? [String(r.buys)] : [],
    rarity,
    stock,
    rolled: stock.every((s) => typeof s.qty === "number"),
  };
}

/** A line's rarity: its own, else its catalog item's. */
export function rarityOf(line: StackEntry, lookup: ItemLookup): string | undefined {
  const own = line.rarity as string | undefined;
  return own ? String(own) : lookup(entryKey(line))?.rarity;
}

export function rarityRatio(m: Merchant, rarity: string | undefined): number {
  const key = rarity?.trim().toLowerCase();
  if (!key) return 1;
  return Object.entries(m.rarity).find(([k]) => k.trim().toLowerCase() === key)?.[1] ?? 1;
}

/**
 * Keeps each line's share of its quantity for its rarity (the merchant's `rarity`). What is left of
 * a unit is its chance to be there: 2 × 0.3 is one 60% of the time. Lines left with none go.
 */
export function thinStock<T extends StackEntry>(m: Merchant, lines: T[], lookup: ItemLookup, rng: Rng): T[] {
  return lines.flatMap((line) => {
    const ratio = rarityRatio(m, rarityOf(line, lookup));
    if (ratio === 1) return [line];
    // (rounded first: 10 × 0.3 is 3, not 3.0000000000000004)
    const share = Math.round(line.qty * ratio * 1e6) / 1e6;
    const whole = Math.floor(share);
    const qty = whole + (share > whole && rng() < share - whole ? 1 : 0);
    return qty > 0 ? [{ ...line, qty }] : [];
  });
}

/**
 * Rolls dice quantities ("2d4") in the stock, then keeps the share of each rarity (`lookup` finds
 * the lines' items). Returns a new merchant with numeric qty.
 */
export function rollStock(m: Merchant, rng: Rng, lookup: ItemLookup = () => undefined): Merchant {
  return {
    ...m,
    rolled: true,
    stock: thinStock(
      m,
      m.stock.map((s) => ({ ...s, qty: Math.max(0, Math.round(evaluate(s.qty as unknown as string, { rng }))) })),
      lookup,
      rng,
    ),
  };
}

export function marketMultiplier(rules: Ruleset, m: Merchant, category?: string): number {
  if (!category) return 1;
  const state = Object.entries(m.market).find(([k]) => k.toLowerCase() === category.toLowerCase())?.[1];
  if (!state) return 1;
  const mult = Object.entries(rules.trade.market).find(([k]) => k.toLowerCase() === state.toLowerCase())?.[1];
  return mult ?? 1;
}

function basePrice(rules: Ruleset, line: StackEntry, info?: ItemInfo): number | undefined {
  if (line.price !== undefined && line.price !== "") return parseAmount(rules, line.price);
  return info?.price;
}

/** Price a player pays for one unit. */
export function buyPrice(rules: Ruleset, m: Merchant, line: MerchantStockLine, lookup: ItemLookup): number | undefined {
  const info = lookup(entryKey(line));
  const p = basePrice(rules, line, info);
  if (p === undefined) return undefined;
  const cat = (line.category as string | undefined) ?? info?.category;
  return Math.round(p * marketMultiplier(rules, m, cat));
}

/** Money a player receives for one unit (buyback rate, market state, then sales tax). */
export function sellPrice(rules: Ruleset, m: Merchant, line: StackEntry, lookup: ItemLookup, haggled = false): number | undefined {
  const info = lookup(entryKey(line));
  const cat = (line.category as string | undefined) ?? info?.category;
  if (m.buys.length && !m.buys.some((b) => b.toLowerCase() === (cat ?? "").toLowerCase())) return undefined;
  const p = basePrice(rules, line, info);
  if (p === undefined) return undefined;
  let rate = m.buyback;
  if (haggled && rules.trade.haggle) rate = Math.min(1, rate + rules.trade.haggle.bonus);
  return Math.floor(p * rate * marketMultiplier(rules, m, cat) * (1 - m.tax));
}
