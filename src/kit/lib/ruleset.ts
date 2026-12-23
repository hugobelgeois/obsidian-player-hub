import { evaluate, parsePercent } from "./expr";

export interface Currency {
  id: string;
  /** Value in the base (smallest) unit. */
  value: number;
  /** Used when breaking an amount into coins. Defaults to true. */
  display: boolean;
}

export type CapacityMode = "none" | "slots" | "weight";

export interface PageConfig {
  type: string;
  title: string;
  /** Headings to look for, first match wins. "" = content before the first heading. */
  headings: string[];
}

export type CapacityRound = "none" | "up" | "down" | "nearest";

export interface Ruleset {
  currencies: Currency[];
  capacity: {
    mode: CapacityMode;
    base: number;
    /** Size name -> capacity used per unit. */
    sizes: Record<string, number>;
    defaultSize: string;
    /** Coins per capacity unit (0 = coins are free). */
    coinsPerSlot: number;
    equippedFree: boolean;
    unit: string;
    /** Rounding of each line's (or each category's) capacity: none, up, down or nearest. */
    round: CapacityRound;
    /** Lines of the same category are added up before rounding. */
    stackByCategory: boolean;
  };
  stats: {
    source: "statblock" | "frontmatter";
    /** Code-block language holding the stats when source = statblock. */
    block: string;
    field: string;
    names: string[];
    /** Formula using `x` = the stat's value, `base` = its first number, `bonus` = the rest ("16+2": 18, 16, 2). */
    modifier: string;
    /** Other names of the stats in texts (alias -> stat name), e.g. { Force: Strength }. */
    aliases: Record<string, string>;
    /** "Strength(...)" in an equipment text counts as max(0, modifier × this). */
    qualifiedFactor: number;
    /**
     * A sheet field holding a bonus per stat (a list, or "0, 2, 0" in the order of names), e.g. written by an
     * equipment mapping. When set, the stat's own field is all base, and the modifier gets this as `bonus`.
     */
    bonusField: string;
  };
  trade: {
    buyback: number;
    tax: number;
    market: Record<string, number>;
    haggle?: { roll: string; dc: number; bonus: number };
  };
  bank: {
    withdrawFee: number;
  };
  loot: {
    defaultStat?: string;
    die: string;
    /** Loot roll total from which extra draws start. */
    baseline: number;
    /** +1 draw per this many points above baseline (0 = never). */
    extraDrawEvery: number;
  };
  pages: PageConfig[];
}

export const DEFAULT_RULESET: Ruleset = {
  currencies: [{ id: "gp", value: 1, display: true }],
  capacity: {
    mode: "none",
    base: 0,
    sizes: {},
    defaultSize: "",
    coinsPerSlot: 0,
    equippedFree: true,
    unit: "slots",
    round: "none",
    stackByCategory: false,
  },
  stats: { source: "frontmatter", block: "statblock", field: "", names: [], modifier: "floor((x - 10) / 2)", aliases: {}, qualifiedFactor: 1, bonusField: "" },
  trade: { buyback: 0.5, tax: 0, market: { Normal: 1 } },
  bank: { withdrawFee: 0 },
  loot: { die: "1d20", baseline: 10, extraDrawEvery: 0 },
  pages: [
    { type: "character", title: "Character", headings: [""] },
    { type: "inventory", title: "Inventory", headings: ["Inventory"] },
    { type: "bank", title: "Bank", headings: ["Bank"] },
  ],
};

export class RulesetError extends Error {}

function num(v: unknown, fallback: number, what: string): number {
  if (v === undefined || v === null || v === "") return fallback;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(",", "."));
  if (isNaN(n)) throw new RulesetError(`${what} must be a number (got "${String(v)}")`);
  return n;
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function strList(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  return (Array.isArray(v) ? v : [v]).map((x) => (x === null ? "" : String(x)));
}

/** Validates raw YAML data and fills in defaults. Throws RulesetError with a readable message. */
export function parseRuleset(raw: unknown): Ruleset {
  const r = obj(raw);
  const d = DEFAULT_RULESET;

  let currencies = d.currencies;
  if (r.currencies !== undefined) {
    if (!Array.isArray(r.currencies) || r.currencies.length === 0)
      throw new RulesetError("currencies must be a non-empty list");
    currencies = r.currencies.map((c, i) => {
      const o = obj(c);
      if (!o.id) throw new RulesetError(`currencies[${i}] needs an id`);
      return {
        id: String(o.id),
        value: num(o.value, NaN, `currencies[${i}].value`),
        display: o.display !== false,
      };
    });
    if (currencies.some((c) => !(c.value > 0))) throw new RulesetError("every currency needs a value > 0");
    currencies.sort((a, b) => a.value - b.value);
  }

  const cap = obj(r.capacity);
  const mode = (cap.mode ?? d.capacity.mode) as CapacityMode;
  if (!["none", "slots", "weight"].includes(mode))
    throw new RulesetError(`capacity.mode must be none, slots or weight (got "${String(mode)}")`);
  const round = String(cap.round ?? d.capacity.round) as CapacityRound;
  if (!["none", "up", "down", "nearest"].includes(round))
    throw new RulesetError(`capacity.round must be none, up, down or nearest (got "${round}")`);
  const sizes: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(cap.sizes))) sizes[k] = num(v, 1, `capacity.sizes.${k}`);

  const stats = obj(r.stats);
  const source = (stats.source ?? d.stats.source) as Ruleset["stats"]["source"];
  if (!["statblock", "frontmatter"].includes(source))
    throw new RulesetError(`stats.source must be statblock or frontmatter (got "${String(source)}")`);
  const modifier = String(stats.modifier ?? d.stats.modifier);
  try {
    evaluate(modifier, { vars: { x: 10, base: 10, bonus: 0 } });
  } catch (e) {
    throw new RulesetError(`stats.modifier: ${(e as Error).message}`);
  }

  const trade = obj(r.trade);
  const market: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(trade.market))) market[k] = num(v, 1, `trade.market.${k}`);
  if (Object.keys(market).length === 0) Object.assign(market, d.trade.market);
  const haggleRaw = obj(trade.haggle);
  const haggle = trade.haggle
    ? {
        roll: String(haggleRaw.roll ?? "1d20"),
        dc: num(haggleRaw.dc, 15, "trade.haggle.dc"),
        bonus: parsePercent(haggleRaw.bonus, 0.1),
      }
    : undefined;

  const bank = obj(r.bank);
  const loot = obj(r.loot);

  let pages = d.pages;
  if (r.pages !== undefined) {
    if (!Array.isArray(r.pages)) throw new RulesetError("pages must be a list");
    pages = r.pages.map((p, i) => {
      const o = obj(p);
      if (!o.type) throw new RulesetError(`pages[${i}] needs a type`);
      const headings = strList(o.headings ?? o.heading);
      const type = String(o.type);
      return {
        type,
        title: String(o.title ?? headings.find((h) => h) ?? type[0].toUpperCase() + type.slice(1)),
        headings: headings.length ? headings : [""],
      };
    });
  }

  return {
    currencies,
    capacity: {
      mode,
      base: num(cap.base, d.capacity.base, "capacity.base"),
      sizes,
      defaultSize: String(cap.defaultSize ?? Object.keys(sizes)[0] ?? ""),
      coinsPerSlot: num(cap.coinsPerSlot, d.capacity.coinsPerSlot, "capacity.coinsPerSlot"),
      equippedFree: cap.equippedFree !== undefined ? Boolean(cap.equippedFree) : d.capacity.equippedFree,
      unit: String(cap.unit ?? (mode === "weight" ? "kg" : "slots")),
      round,
      stackByCategory: cap.stackByCategory !== undefined ? Boolean(cap.stackByCategory) : d.capacity.stackByCategory,
    },
    stats: {
      source,
      block: String(stats.block ?? d.stats.block),
      field: String(stats.field ?? d.stats.field),
      names: strList(stats.names),
      modifier,
      aliases: Object.fromEntries(
        Object.entries(stats.aliases && typeof stats.aliases === "object" ? (stats.aliases as Record<string, unknown>) : {}).map(([k, v]) => [k, String(v)]),
      ),
      qualifiedFactor: num(stats.qualifiedFactor, 1, "stats.qualifiedFactor"),
      bonusField: String(stats.bonusField ?? "").trim(),
    },
    trade: {
      buyback: parsePercent(trade.buyback, d.trade.buyback),
      tax: parsePercent(trade.tax, d.trade.tax),
      market,
      haggle,
    },
    bank: {
      withdrawFee: parsePercent(bank.withdrawFee, d.bank.withdrawFee),
    },
    loot: {
      defaultStat: loot.defaultStat ? String(loot.defaultStat) : undefined,
      die: String(loot.die ?? d.loot.die),
      baseline: num(loot.baseline, d.loot.baseline, "loot.baseline"),
      extraDrawEvery: num(loot.extraDrawEvery, d.loot.extraDrawEvery, "loot.extraDrawEvery"),
    },
    pages,
  };
}

/** A stat as written on a sheet: a number, or a base plus bonuses ("16+2" → { value: 18, base: 16 }). */
export type StatValue = number | { value: number; base: number };

export const statTotal = (s: StatValue): number => (typeof s === "number" ? s : s.value);

/** "16+2" → { value: 18, base: 16 }, "13" or 13 → 13; nothing readable → NaN. */
export function readStat(v: unknown): StatValue {
  if (typeof v === "number") return v;
  const parts = String(v ?? "").match(/[+-]?\s*\d+(\.\d+)?/g);
  if (!parts) return NaN;
  const nums = parts.map((p) => parseFloat(p.replace(/\s/g, "")));
  const value = nums.reduce((a, b) => a + b, 0);
  return nums.length === 1 ? value : { value, base: nums[0] };
}

export function statModifier(rules: Ruleset, stat: StatValue): number {
  const x = statTotal(stat);
  const base = typeof stat === "number" ? stat : stat.base;
  return evaluate(rules.stats.modifier, { vars: { x, base, bonus: x - base } });
}
