/**
 * Formulas that turn the equipped items into values of the character sheet (Settings → Equipment).
 *
 *   names()                 equipped item names           links()   their [[links]]
 *   count()                 how many                       sum(x) max(x) min(x) first(x)
 *   list(x)                 one value per item             join(x, ", ")
 *   merge(field)            named lists (name/desc) merged by name, descriptions without duplicates
 *   tag("AC", f1, f2...)    per item: the sum of every "<expression> AC" written in those fields;
 *                           expressions may use stats ("+Dexterity AC" = its modifier)
 *   at(field, 1)            per item: the element at that position of a list field
 *   num(x)  signed(x)  round(x) floor(x) ceil(x) abs(x)
 *   "text {x} text"         text with values inserted
 * Inside sum/list/... a bare word is a field of the item (`name` is its name); outside, a field
 * of the character sheet. Arithmetic (+ - * /) works on numbers.
 */

export type Value = number | string | boolean | null | Value[] | { [k: string]: unknown };

export interface FormulaItem {
  name: string;
  /** "[[Note]]" when the item has a note. */
  link: string;
  fields: Record<string, unknown>;
}

export interface FormulaEnv {
  items: FormulaItem[];
  /** The character sheet's fields. */
  sheet: Record<string, unknown>;
  /** A stat's value in expressions ("Strength" → its modifier); `qualified` for "Strength(...)". */
  stat: (name: string, qualified: boolean) => number | null;
}

type Node =
  | { k: "num"; v: number }
  | { k: "str"; parts: (string | Node)[] }
  | { k: "id"; name: string }
  | { k: "call"; name: string; args: Node[] }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "neg"; a: Node };

export class FormulaError extends Error {}

// ---------- parsing ----------

function parse(src: string): Node {
  let i = 0;
  const ws = () => {
    while (i < src.length && /\s/.test(src[i])) i++;
  };
  const err = (msg: string): never => {
    throw new FormulaError(`${msg} at ${i + 1} in: ${src}`);
  };
  const expr = (): Node => {
    let a = term();
    for (;;) {
      ws();
      const c = src[i];
      if (c !== "+" && c !== "-") return a;
      i++;
      a = { k: "bin", op: c, a, b: term() };
    }
  };
  const term = (): Node => {
    let a = unary();
    for (;;) {
      ws();
      const c = src[i];
      if (c !== "*" && c !== "/") return a;
      i++;
      a = { k: "bin", op: c, a, b: unary() };
    }
  };
  const unary = (): Node => {
    ws();
    if (src[i] === "-") {
      i++;
      return { k: "neg", a: unary() };
    }
    if (src[i] === "+") {
      i++;
      return unary();
    }
    return primary();
  };
  const primary = (): Node => {
    ws();
    const c = src[i];
    if (c === undefined) return err("Unexpected end");
    if (c === "(") {
      i++;
      const n = expr();
      ws();
      if (src[i] !== ")") err('Expected ")"');
      i++;
      return n;
    }
    if (c === '"' || c === "'") return str(c);
    const num = /^\d+(?:\.\d+)?/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      return { k: "num", v: parseFloat(num[0]) };
    }
    const id = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(i));
    if (!id) return err(`Unexpected "${c}"`);
    i += id[0].length;
    ws();
    if (src[i] !== "(") return { k: "id", name: id[0] };
    i++;
    const args: Node[] = [];
    ws();
    if (src[i] === ")") i++;
    else
      for (;;) {
        args.push(expr());
        ws();
        if (src[i] === ",") {
          i++;
          continue;
        }
        if (src[i] === ")") {
          i++;
          break;
        }
        err('Expected "," or ")"');
      }
    return { k: "call", name: id[0].toLowerCase(), args };
  };
  /** A quoted text; `{expression}` inside is replaced by its value. */
  const str = (q: string): Node => {
    i++;
    const parts: (string | Node)[] = [];
    let lit = "";
    while (i < src.length && src[i] !== q) {
      if (src[i] === "\\" && i + 1 < src.length) {
        lit += src[i + 1];
        i += 2;
      } else if (src[i] === "{") {
        if (lit) parts.push(lit);
        lit = "";
        i++;
        parts.push(expr());
        ws();
        if (src[i] !== "}") err('Expected "}"');
        i++;
      } else lit += src[i++];
    }
    if (src[i] !== q) err("Unclosed text");
    i++;
    if (lit) parts.push(lit);
    return { k: "str", parts };
  };
  const n = expr();
  ws();
  if (i < src.length) err(`Unexpected "${src[i]}"`);
  return n;
}

// ---------- values ----------

/** The sum of the numbers written in a value ("10 +50" → 60, "7.5kg" → 7.5). */
export function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null || v === undefined) return 0;
  if (Array.isArray(v)) return v.reduce((s: number, x) => s + toNum(x), 0);
  if (typeof v === "object") return toNum((v as { desc?: unknown }).desc);
  return (String(v).match(/[+-]?\s*\d+(?:\.\d+)?/g) ?? []).reduce((s, x) => s + parseFloat(x.replace(/\s/g, "")), 0);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function toText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(round2(v));
  if (Array.isArray(v)) return v.map(toText).filter(Boolean).join(", ");
  if (typeof v === "object") {
    const o = v as { name?: unknown; desc?: unknown };
    return [toText(o.name), toText(o.desc)].filter(Boolean).join(": ");
  }
  return String(v);
}

/** Texts of a field: strings, list elements, and the `desc` of name/desc entries. */
function texts(v: unknown): string[] {
  if (v === null || v === undefined) return [];
  if (Array.isArray(v)) return v.flatMap(texts);
  if (typeof v === "object") {
    const d = (v as { desc?: unknown }).desc;
    return d === undefined ? [] : texts(d);
  }
  return [String(v)];
}

function getField(o: Record<string, unknown>, name: string): unknown {
  if (name in o) return o[name];
  const want = name.toLowerCase();
  const k = Object.keys(o).find((x) => x.toLowerCase() === want);
  return k === undefined ? undefined : o[k];
}

// ---------- "<expression> UNIT" in text ----------

/** Evaluates a small expression of numbers, + - * / × x ( ) and stats; null when it isn't one. */
function statExpr(src: string, env: FormulaEnv): number | null {
  type T = { n: number } | { o: string };
  const toks: T[] = [];
  const re = /\s*(?:(\d+(?:[.,]\d+)?)|([+\-*/×()])|(\p{L}+)(\([^()]*\))?)/uy;
  let i = 0;
  const s = src.trim();
  while (i < s.length) {
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) return null;
    i = re.lastIndex;
    if (m[1]) toks.push({ n: parseFloat(m[1].replace(",", ".")) });
    else if (m[2]) toks.push({ o: m[2] === "×" ? "*" : m[2] });
    else if (/^x$/i.test(m[3]) && !m[4]) toks.push({ o: "*" });
    else {
      const v = env.stat(m[3], !!m[4]);
      if (v === null) return null;
      toks.push({ n: v });
    }
  }
  let p = 0;
  const op = () => (toks[p] && "o" in toks[p] ? (toks[p] as { o: string }).o : undefined);
  const prim = (): number => {
    const t = toks[p++];
    if (!t) throw 0;
    if ("n" in t) return t.n;
    if (t.o === "+") return prim();
    if (t.o === "-") return -prim();
    if (t.o === "(") {
      const v = sum();
      if (op() !== ")") throw 0;
      p++;
      return v;
    }
    throw 0;
  };
  const prod = (): number => {
    let v = prim();
    while (op() === "*" || op() === "/") {
      const o = op();
      p++;
      const r = prim();
      v = o === "*" ? v * r : v / r;
    }
    return v;
  };
  const sum = (): number => {
    let v = prod();
    while (op() === "+" || op() === "-") {
      const o = op();
      p++;
      const r = prod();
      v = o === "+" ? v + r : v - r;
    }
    return v;
  };
  try {
    if (!toks.length) return null;
    const v = sum();
    return p === toks.length && isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** Sum of "<expression> UNIT" in a text: for each unit, the longest expression just before it. */
export function tagTotal(text: string, unit: string, env: FormulaEnv): number {
  const unitRe = new RegExp(`(?<![\\p{L}\\p{N}])${unit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu");
  let total = 0;
  for (const line of text.split("\n")) {
    let last = 0;
    for (const m of line.matchAll(unitRe)) {
      const seg = line.slice(last, m.index);
      last = m.index! + m[0].length;
      for (let i = 0; i < seg.length; i++) {
        // Start only at the beginning of a token.
        if (/\s/.test(seg[i]) || (i > 0 && /[\p{L}\p{N}.,]/u.test(seg[i - 1]) && /[\p{L}\p{N}]/u.test(seg[i]))) continue;
        const v = statExpr(seg.slice(i), env);
        if (v !== null) {
          total += v;
          break;
        }
      }
    }
  }
  return total;
}

// ---------- evaluation ----------

const AGGREGATES = new Set(["sum", "max", "min", "list", "join", "first", "count", "names", "links", "merge"]);

function evalNode(n: Node, env: FormulaEnv, item: FormulaItem | null): Value {
  switch (n.k) {
    case "num":
      return n.v;
    case "str":
      return n.parts.map((p) => (typeof p === "string" ? p : toText(evalNode(p, env, item)))).join("");
    case "id": {
      if (item) {
        if (n.name.toLowerCase() === "name") return item.name;
        return (getField(item.fields, n.name) ?? null) as Value;
      }
      return (getField(env.sheet, n.name) ?? null) as Value;
    }
    case "neg":
      return -toNum(evalNode(n.a, env, item));
    case "bin": {
      const a = toNum(evalNode(n.a, env, item));
      const b = toNum(evalNode(n.b, env, item));
      return n.op === "+" ? a + b : n.op === "-" ? a - b : n.op === "*" ? a * b : b === 0 ? 0 : a / b;
    }
    case "call":
      return call(n, env, item);
  }
}

function call(n: { name: string; args: Node[] }, env: FormulaEnv, item: FormulaItem | null): Value {
  const arg = (k: number) => (n.args[k] ? evalNode(n.args[k], env, item) : null);
  const perItem = (k = 0): Value[] => (item ? [arg(k)] : env.items.map((it) => (n.args[k] ? evalNode(n.args[k], env, it) : null)));
  if (AGGREGATES.has(n.name) && item && !["sum", "max", "min", "list", "join", "first"].includes(n.name))
    throw new FormulaError(`${n.name}() can't be used inside another function`);
  switch (n.name) {
    case "names":
      return env.items.map((i) => i.name);
    case "links":
      return env.items.map((i) => i.link);
    case "count":
      return env.items.length;
    case "sum":
      return perItem().reduce((s: number, v) => s + toNum(v), 0);
    case "max": {
      // max(a, b, …): the largest of these numbers; max(x): the largest x of the items.
      if (n.args.length > 1) return Math.max(...n.args.map((_, k) => toNum(arg(k))));
      const vs = perItem().map(toNum);
      return vs.length ? Math.max(...vs) : 0;
    }
    case "min": {
      if (n.args.length > 1) return Math.min(...n.args.map((_, k) => toNum(arg(k))));
      const vs = perItem().map(toNum);
      return vs.length ? Math.min(...vs) : 0;
    }
    case "first":
      return perItem()[0] ?? null;
    case "list":
      return perItem().flatMap((v) => (Array.isArray(v) ? v : v === null || v === "" ? [] : [v]));
    case "join":
      return perItem()
        .map(toText)
        .filter(Boolean)
        .join(n.args[1] ? toText(evalNode(n.args[1], env, null)) : ", ");
    case "merge": {
      const groups = new Map<string, { name: string; vals: string[] }>();
      for (const v of perItem()) {
        for (const e of Array.isArray(v) ? v : v === null ? [] : [v]) {
          const obj = e !== null && typeof e === "object" && !Array.isArray(e);
          const name = String(obj ? ((e as { name?: unknown }).name ?? "") : "").trim();
          const key = name.toLowerCase();
          const g = groups.get(key) ?? { name, vals: [] };
          groups.set(key, g);
          for (const d of toText(obj ? (e as { desc?: unknown }).desc : e).split(",").map((x) => x.trim()))
            if (d && !g.vals.some((x) => x.toLowerCase() === d.toLowerCase())) g.vals.push(d);
        }
      }
      return [...groups.values()].map((g) => (g.name ? { name: g.name, desc: g.vals.join(", ") } : g.vals.join(", ")));
    }
    case "tag": {
      if (!item) return env.items.reduce((s, it) => s + toNum(call(n, env, it)), 0);
      const unit = toText(arg(0));
      let total = 0;
      for (let k = 1; k < n.args.length; k++) for (const t of texts(arg(k))) total += tagTotal(t, unit, env);
      return round2(total);
    }
    case "at": {
      const v = arg(0);
      const k = toNum(arg(1));
      return Array.isArray(v) ? ((v[k] ?? null) as Value) : null;
    }
    case "num":
      return toNum(arg(0));
    case "text":
      return toText(arg(0));
    case "signed": {
      const v = round2(toNum(arg(0)));
      return v > 0 ? `+${v}` : v < 0 ? `-${Math.abs(v)}` : "";
    }
    case "round":
      return Math.round(toNum(arg(0)));
    case "floor":
      return Math.floor(toNum(arg(0)));
    case "ceil":
      return Math.ceil(toNum(arg(0)));
    case "abs":
      return Math.abs(toNum(arg(0)));
  }
  throw new FormulaError(`Unknown function ${n.name}()`);
}

const cache = new Map<string, Node>();

/** Evaluates a formula over the equipped items. Text results are trimmed. */
export function evaluateFormula(src: string, env: FormulaEnv): Value {
  let ast = cache.get(src);
  if (!ast) {
    ast = parse(src);
    cache.set(src, ast);
  }
  const v = evalNode(ast, env, null);
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : v;
}

/** Throws a FormulaError when the formula can't be parsed (for the settings). */
export function checkFormula(src: string): void {
  parse(src);
}
