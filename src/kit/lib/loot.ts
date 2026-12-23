import { evaluate, type Rng } from "./expr";
import { parseAmount } from "./money";
import { statModifier, statTotal, type Ruleset, type StatValue } from "./ruleset";
import type { StackEntry } from "./items";

export interface LootEntry {
  weight: number;
  ref?: string;
  name?: string;
  /** Dice or number; for coins an amount like "2d6 sp". */
  qty: string;
  /** Loot roll total needed for this entry to be possible. */
  threshold?: number;
  /** Extra fields copied onto the item line. */
  extra: Record<string, unknown>;
}

export interface LootTable {
  stat?: string;
  draws: string;
  entries: LootEntry[];
}

export interface LootDrop {
  /** An item line, or coins (base units). */
  item?: StackEntry;
  coins?: number;
  label: string;
}

export interface LootResult {
  stat?: string;
  statValue?: number;
  modifier: number;
  roll: number;
  total: number;
  draws: number;
  drops: LootDrop[];
}

export function parseLootTable(raw: unknown, rules: Ruleset): LootTable {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const entries = Array.isArray(r.entries) ? r.entries : [];
  if (!entries.length) throw new Error("A loot table needs at least one entry under `entries:`.");
  return {
    stat: r.stat !== undefined ? (r.stat ? String(r.stat) : undefined) : rules.loot.defaultStat,
    draws: String(r.draws ?? 1),
    entries: entries.map((e, i) => {
      const o = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
      if (!o.ref && !o.name) throw new Error(`Loot entry ${i + 1} needs a ref or a name.`);
      const { weight, ref, name, qty, threshold, ...extra } = o;
      return {
        weight: Number(weight ?? 1),
        ref: ref ? String(ref) : undefined,
        name: name ? String(name) : undefined,
        qty: String(qty ?? 1),
        threshold: threshold !== undefined ? Number(threshold) : undefined,
        extra,
      };
    }),
  };
}

const COIN_NAMES = new Set(["coins", "coin", "money", "gold"]);

function isCoinEntry(e: LootEntry, rules: Ruleset): boolean {
  if (e.ref) return false;
  if (COIN_NAMES.has((e.name ?? "").toLowerCase())) return true;
  // qty ending with a currency id, e.g. "2d6 sp"
  const m = /([\p{L}]+)\s*$/u.exec(e.qty);
  return !!m && rules.currencies.some((c) => c.id.toLowerCase() === m[1].toLowerCase()) && !/d\d*$/i.test(m[1]);
}

/** Evaluates "2d6 sp" -> base units, "1d2" -> number. */
function rollQty(e: LootEntry, rules: Ruleset, rng: Rng): { n: number; coins: boolean } {
  if (isCoinEntry(e, rules)) {
    const m = /^(.*?)\s*([\p{L}]+)?\s*$/u.exec(e.qty)!;
    const isCur = m[2] && rules.currencies.some((c) => c.id.toLowerCase() === m[2].toLowerCase());
    const n = Math.max(0, Math.round(evaluate(isCur ? m[1] : e.qty, { rng })));
    return { n: parseAmount(rules, isCur ? `${n} ${m[2]}` : n), coins: true };
  }
  return { n: Math.max(0, Math.round(evaluate(e.qty, { rng }))), coins: false };
}

function pick(entries: LootEntry[], rng: Rng): LootEntry | undefined {
  const total = entries.reduce((a, e) => a + Math.max(0, e.weight), 0);
  if (total <= 0) return undefined;
  let r = rng() * total;
  for (const e of entries) {
    r -= Math.max(0, e.weight);
    if (r < 0) return e;
  }
  return entries[entries.length - 1];
}

/**
 * Rolls a loot table for one character.
 * Loot roll = ruleset die + stat modifier. Each `extraDrawEvery` points above `baseline`
 * gives one more draw; entries with a threshold need roll >= threshold.
 */
export function rollLoot(
  table: LootTable,
  rules: Ruleset,
  stats: Record<string, StatValue>,
  rng: Rng,
): LootResult {
  const statKey = table.stat ? Object.keys(stats).find((k) => k.toLowerCase() === table.stat!.toLowerCase()) : undefined;
  const stat = statKey !== undefined ? stats[statKey] : undefined;
  const statValue = stat !== undefined ? statTotal(stat) : undefined;
  const modifier = stat !== undefined ? statModifier(rules, stat) : 0;
  const roll = evaluate(rules.loot.die, { rng });
  const total = roll + modifier;
  let draws = Math.max(0, Math.round(evaluate(table.draws, { rng })));
  if (rules.loot.extraDrawEvery > 0 && total > rules.loot.baseline)
    draws += Math.floor((total - rules.loot.baseline) / rules.loot.extraDrawEvery);
  const eligible = table.entries.filter((e) => e.threshold === undefined || total >= e.threshold);

  const drops: LootDrop[] = [];
  for (let i = 0; i < draws; i++) {
    const e = pick(eligible, rng);
    if (!e) break;
    const q = rollQty(e, rules, rng);
    if (q.n <= 0) continue;
    if (q.coins) drops.push({ coins: q.n, label: e.name ?? "Coins" });
    else {
      const item: StackEntry = { ...e.extra, qty: q.n };
      if (e.ref) item.ref = e.ref;
      if (e.name) item.name = e.name;
      drops.push({ item, label: e.name ?? e.ref ?? "?" });
    }
  }
  return { stat: table.stat, statValue, modifier, roll, total, draws, drops };
}
