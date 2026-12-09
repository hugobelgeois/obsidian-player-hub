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
  stock: MerchantStockLine[];
  /** Raw qty strings were already rolled into numbers. */
  rolled: boolean;
}

export function parseMerchant(raw: unknown, rules: Ruleset, fallbackName: string): Merchant {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const market: Record<string, string> = {};
  for (const [k, v] of Object.entries((r.market as object) ?? {})) market[k] = String(v);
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
    stock,
    rolled: stock.every((s) => typeof s.qty === "number"),
  };
}

/** Rolls dice quantities ("2d4") in the stock. Returns a new merchant with numeric qty. */
export function rollStock(m: Merchant, rng: Rng): Merchant {
  return {
    ...m,
    rolled: true,
    stock: m.stock.map((s) => ({ ...s, qty: Math.max(0, Math.round(evaluate(s.qty as unknown as string, { rng }))) })),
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
