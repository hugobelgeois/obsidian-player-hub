/**
 * Expressions of layout elements: JavaScript read against a scope. A name the scope lacks (and
 * that is no global like Math) is undefined instead of an error, so "hp" works when a note has no hp.
 */

export type Scope = Record<string, unknown>;

const cache = new Map<string, ((s: object) => unknown) | null>();

function compile(expr: string): ((s: object) => unknown) | null {
  let f = cache.get(expr);
  if (f !== undefined) return f;
  try {
    // Not strict: `with` gives the scope's names as variables.
    f = new Function("__s", `with (__s) { return (${expr}\n); }`) as (s: object) => unknown;
  } catch {
    f = null;
  }
  cache.set(expr, f);
  return f;
}

/** The scope as `with` sees it: every name is found (undefined when missing), except globals. */
function proxy(scope: Scope): object {
  return new Proxy(scope, {
    has: (t, k) => typeof k === "string" && (k in t || !(k in globalThis)),
    get: (t, k) => (k === Symbol.unscopables ? undefined : (t as Record<string | symbol, unknown>)[k]),
  });
}

/** The value of an expression; undefined when it fails (`onError` hears why). */
export function evaluate(expr: string | undefined, scope: Scope, onError?: (e: Error) => void): unknown {
  if (!expr || !expr.trim()) return undefined;
  const f = compile(expr);
  if (!f) {
    onError?.(new Error(`Can't read the expression: ${expr}`));
    return undefined;
  }
  try {
    return f(proxy(scope));
  } catch (e) {
    onError?.(e as Error);
    return undefined;
  }
}

/** A value as text: lists joined with ", ", nothing for null and undefined. */
export function show(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (Array.isArray(v)) return v.map(show).filter((x) => x !== "").join(", ");
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    // A [[link]] that brought its block's fields: shown as the link.
    if (typeof o.$link === "string") return o.$link;
    if ("name" in o) return show(o.name) + ("desc" in o ? `: ${show(o.desc)}` : "");
    return JSON.stringify(v);
  }
  return String(v);
}

/** A text with {expressions} filled in. */
export function fill(text: string | undefined, scope: Scope, onError?: (e: Error) => void): string {
  if (!text) return "";
  return text.replace(/\{([^{}]+)\}/g, (_, e: string) => show(evaluate(e, scope, onError)));
}

/** Whether an element with this condition is shown (no condition: yes). */
export function shown(when: string | undefined, scope: Scope, onError?: (e: Error) => void): boolean {
  if (!when || !when.trim()) return true;
  return !!evaluate(when, scope, onError);
}
