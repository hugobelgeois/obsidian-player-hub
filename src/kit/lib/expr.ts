/**
 * Tiny, safe arithmetic evaluator with dice.
 * Supports: numbers, + - * /, parentheses, unary minus, dice (`2d6`, `d20`),
 * variables (resolved from `vars`, case-insensitive), and floor/ceil/round/min/max/abs.
 */

export type Rng = () => number;

export const defaultRng: Rng = Math.random;

/** Deterministic RNG (mulberry32) for tests and reproducible rolls. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function rollDie(sides: number, rng: Rng): number {
  return 1 + Math.floor(rng() * sides);
}

type Token =
  | { t: "num"; v: number }
  | { t: "dice"; n: number; s: number }
  | { t: "id"; v: string }
  | { t: "op"; v: string };

const FUNCS: Record<string, (...a: number[]) => number> = {
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
};

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const dice = /^(\d*)d(\d+)/i.exec(src.slice(i));
    if (dice && !/[\p{L}_]/u.test(src[i + dice[0].length] ?? "")) {
      out.push({ t: "dice", n: dice[1] ? parseInt(dice[1], 10) : 1, s: parseInt(dice[2], 10) });
      i += dice[0].length;
      continue;
    }
    const num = /^\d+(?:[.,]\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ t: "num", v: parseFloat(num[0].replace(",", ".")) });
      i += num[0].length;
      continue;
    }
    const id = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(i));
    if (id) {
      out.push({ t: "id", v: id[0] });
      i += id[0].length;
      continue;
    }
    if ("+-*/(),".includes(c)) {
      out.push({ t: "op", v: c });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${c}" in "${src}"`);
  }
  return out;
}

export interface EvalOptions {
  vars?: Record<string, number>;
  rng?: Rng;
}

export function evaluate(src: string | number, opts: EvalOptions = {}): number {
  if (typeof src === "number") return src;
  const rng = opts.rng ?? defaultRng;
  const vars = new Map<string, number>();
  for (const [k, v] of Object.entries(opts.vars ?? {})) vars.set(k.toLowerCase(), v);
  const toks = tokenize(String(src));
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => {
    const tk = toks[p];
    return tk && tk.t === "op" && tk.v === v;
  };
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`Expected "${v}" in "${src}"`);
    p++;
  };

  const expr = (): number => {
    let v = term();
    while (isOp("+") || isOp("-")) {
      const op = (toks[p++] as { v: string }).v;
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    return v;
  };
  const term = (): number => {
    let v = factor();
    while (isOp("*") || isOp("/")) {
      const op = (toks[p++] as { v: string }).v;
      const r = factor();
      v = op === "*" ? v * r : v / r;
    }
    return v;
  };
  const factor = (): number => {
    if (isOp("-")) {
      p++;
      return -factor();
    }
    if (isOp("+")) {
      p++;
      return factor();
    }
    if (isOp("(")) {
      p++;
      const v = expr();
      expect(")");
      return v;
    }
    const tk = peek();
    if (!tk) throw new Error(`Unexpected end of "${src}"`);
    p++;
    if (tk.t === "num") return tk.v;
    if (tk.t === "dice") {
      let sum = 0;
      for (let k = 0; k < tk.n; k++) sum += rollDie(tk.s, rng);
      return sum;
    }
    if (tk.t === "id") {
      const name = tk.v.toLowerCase();
      if (isOp("(") && FUNCS[name]) {
        p++;
        const args: number[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (isOp(",")) {
            p++;
            args.push(expr());
          }
        }
        expect(")");
        return FUNCS[name](...args);
      }
      if (vars.has(name)) return vars.get(name)!;
      throw new Error(`Unknown name "${tk.v}" in "${src}"`);
    }
    throw new Error(`Unexpected "${tk.v}" in "${src}"`);
  };

  const v = expr();
  if (p < toks.length) throw new Error(`Unexpected trailing input in "${src}"`);
  return v;
}

/** "50%" -> 0.5, "0.5" -> 0.5, 50 -> 0.5 when > 1. */
export function parsePercent(v: unknown, fallback: number): number {
  if (v === undefined || v === null || v === "") return fallback;
  if (typeof v === "number") return v > 1 ? v / 100 : v;
  const s = String(v).trim();
  const n = parseFloat(s.replace(",", "."));
  if (isNaN(n)) return fallback;
  return s.endsWith("%") || n > 1 ? n / 100 : n;
}
