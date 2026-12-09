import type { Currency, Ruleset } from "./ruleset";

/** A purse is a count of coins per currency id. */
export type Coins = Record<string, number>;

function findCurrency(rules: Ruleset, id: string): Currency | undefined {
  const lower = id.toLowerCase();
  return rules.currencies.find((c) => c.id.toLowerCase() === lower);
}

function base(rules: Ruleset): Currency {
  return rules.currencies[0];
}

/**
 * Parses "2 po 15 pa 30 pc", "2po", "15" (base unit) or a number into coins.
 * Throws on unknown currency ids.
 */
export function parseCoins(rules: Ruleset, input: unknown): Coins {
  const coins: Coins = {};
  if (input === undefined || input === null || input === "") return coins;
  if (typeof input === "number") {
    coins[base(rules).id] = input;
    return coins;
  }
  if (typeof input === "object") {
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      const c = findCurrency(rules, k);
      if (!c) throw new Error(`Unknown currency "${k}"`);
      coins[c.id] = (coins[c.id] ?? 0) + Number(v);
    }
    return coins;
  }
  const s = String(input).trim();
  const re = /(-?\d+(?:[.,]\d+)?)\s*([\p{L}]*)/gu;
  let m: RegExpExecArray | null;
  let matched = false;
  while ((m = re.exec(s))) {
    if (!m[0]) {
      re.lastIndex++;
      continue;
    }
    matched = true;
    const n = parseFloat(m[1].replace(",", "."));
    const c = m[2] ? findCurrency(rules, m[2]) : base(rules);
    if (!c) throw new Error(`Unknown currency "${m[2]}" in "${s}"`);
    coins[c.id] = (coins[c.id] ?? 0) + n;
  }
  if (!matched) throw new Error(`Cannot read amount "${s}"`);
  return coins;
}

/** Total value in base units. */
export function coinsValue(rules: Ruleset, coins: Coins): number {
  let total = 0;
  for (const [id, n] of Object.entries(coins)) {
    const c = findCurrency(rules, id);
    if (c) total += c.value * n;
  }
  return Math.round(total * 1000) / 1000;
}

export function parseAmount(rules: Ruleset, input: unknown): number {
  return coinsValue(rules, parseCoins(rules, input));
}

/** Breaks a base-unit amount into the fewest displayable coins. */
export function makeChange(rules: Ruleset, value: number): Coins {
  const out: Coins = {};
  let rest = Math.round(value);
  const usable = rules.currencies.filter((c) => c.display || c === base(rules));
  for (let i = usable.length - 1; i >= 0; i--) {
    const c = usable[i];
    const n = Math.floor(rest / c.value);
    if (n > 0) {
      out[c.id] = n;
      rest -= n * c.value;
    }
  }
  return out;
}

export function formatCoins(rules: Ruleset, coins: Coins): string {
  const parts: string[] = [];
  for (let i = rules.currencies.length - 1; i >= 0; i--) {
    const c = rules.currencies[i];
    const n = coins[c.id];
    if (n) parts.push(`${n} ${c.id}`);
  }
  return parts.length ? parts.join(" ") : `0 ${base(rules).id}`;
}

export function formatAmount(rules: Ruleset, value: number): string {
  return formatCoins(rules, makeChange(rules, value));
}

export function coinCount(coins: Coins): number {
  return Object.values(coins).reduce((a, b) => a + b, 0);
}

/** Adds (or with a negative delta, pays) an amount. Paying makes change from the whole purse. */
export function adjustPurse(rules: Ruleset, purse: Coins, delta: number): Coins {
  const total = coinsValue(rules, purse) + delta;
  if (total < -1e-9) throw new InsufficientFunds(rules, coinsValue(rules, purse), -delta);
  if (delta >= 0) {
    // Keep existing coins as they are; add the gain as fresh change.
    const add = makeChange(rules, delta);
    const out = { ...purse };
    for (const [k, v] of Object.entries(add)) out[k] = (out[k] ?? 0) + v;
    return out;
  }
  return makeChange(rules, total);
}

export class InsufficientFunds extends Error {
  constructor(rules: Ruleset, have: number, need: number) {
    super(`Not enough money: ${formatAmount(rules, need)} needed, ${formatAmount(rules, have)} available.`);
  }
}

/**
 * A purse as text. A bank holds an amount, not coins: it is shown as change
 * ("3548371 pc" -> "354 po 83 pa 71 pc"). Other purses list the coins they hold.
 */
export function formatPurse(rules: Ruleset, coins: Coins, asChange: boolean): string {
  return asChange ? formatAmount(rules, coinsValue(rules, coins)) : formatCoins(rules, coins);
}
