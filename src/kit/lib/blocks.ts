/**
 * Typed views of the YAML code blocks (inventory, bank, stash) and a compact YAML writer
 * that keeps them readable: one item per line as a flow map.
 */
import type { Container, StackEntry } from "./items";
import { formatCoins, formatPurse, parseCoins, type Coins } from "./money";
import type { Ruleset } from "./ruleset";

export type BlockKind = "inventory" | "bank" | "stash";

export interface ContainerBlock extends Container {
  kind: BlockKind;
  /** Explicit capacity limit (overrides the ruleset). */
  capacity?: number;
  /** Stash only: "all" or character names. */
  access?: "all" | string[];
  /** Stash only: display name. */
  name?: string;
  /** Any other top-level keys, kept verbatim. */
  extra: Record<string, unknown>;
}

const KNOWN = new Set(["purse", "items", "capacity", "access", "name"]);

function toEntry(raw: unknown): StackEntry | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "string") return { name: raw, qty: 1 };
  if (typeof raw !== "object") return null;
  const o = { ...(raw as Record<string, unknown>) };
  const qty = Number(o.qty ?? o.quantity ?? 1);
  delete o.quantity;
  const e: StackEntry = { ...o, qty: isNaN(qty) ? 1 : qty };
  if (e.ref !== undefined) e.ref = String(e.ref);
  if (e.name !== undefined) e.name = String(e.name);
  if (e.equipped !== undefined) e.equipped = Boolean(e.equipped);
  return e.ref || e.name ? e : null;
}

export function parseContainerBlock(kind: BlockKind, raw: unknown, rules: Ruleset): ContainerBlock {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(r)) if (!KNOWN.has(k)) extra[k] = v;
  let access: ContainerBlock["access"];
  if (kind === "stash") {
    const a = r.access;
    if (a === undefined || a === null || String(a).toLowerCase() === "all") access = "all";
    else access = (Array.isArray(a) ? a : [a]).map((x) => stripLink(String(x)));
  }
  const cap = r.capacity === undefined || r.capacity === null || r.capacity === "" ? undefined : Number(r.capacity);
  return {
    kind,
    purse: parseCoins(rules, r.purse),
    items: (Array.isArray(r.items) ? r.items : []).map(toEntry).filter((e): e is StackEntry => !!e),
    capacity: cap !== undefined && !isNaN(cap) ? cap : undefined,
    access,
    name: r.name !== undefined ? String(r.name) : undefined,
    extra,
  };
}

function stripLink(s: string): string {
  const m = /^\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]$/.exec(s.trim());
  return (m ? m[1].split("/").pop()! : s).trim();
}

export function emptyContainer(kind: BlockKind): ContainerBlock {
  return { kind, purse: {} as Coins, items: [], extra: {}, access: kind === "stash" ? "all" : undefined };
}

// ---------- YAML writer ----------

function scalar(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  const s = String(v);
  const plain =
    /^[\p{L}\p{N}][\p{L}\p{N} _.'’()/-]*$/u.test(s) &&
    !/^(true|false|yes|no|on|off|null|~)$/i.test(s) &&
    !/^[-+]?[\d.,_]+([eE][-+]?\d+)?$/.test(s) &&
    !/^\d{4}-\d\d-\d\d/.test(s) &&
    !/^0[xo]/i.test(s) &&
    !/\s$/.test(s);
  return plain ? s : JSON.stringify(s);
}

function flow(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(flow).join(", ") + "]";
  if (v && typeof v === "object")
    return (
      "{ " +
      Object.entries(v as Record<string, unknown>)
        .filter(([, x]) => x !== undefined)
        .map(([k, x]) => `${scalar(k)}: ${flow(x)}`)
        .join(", ") +
      " }"
    );
  return scalar(v);
}

/** Orders item keys so lines read naturally: ref/name, qty, equipped, then the rest. */
function orderEntry(e: StackEntry): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (e.ref) out.ref = e.ref;
  if (e.name) out.name = e.name;
  out.qty = e.qty;
  if (e.equipped) out.equipped = true;
  for (const [k, v] of Object.entries(e)) if (!(k in out) && k !== "equipped" && v !== undefined) out[k] = v;
  return out;
}

export function writeYaml(obj: Record<string, unknown>): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      if (!v.length) out.push(`${k}: []`);
      else {
        out.push(`${k}:`);
        for (const x of v) out.push(`  - ${flow(x)}`);
      }
    } else if (v && typeof v === "object") {
      out.push(`${k}: ${flow(v)}`);
    } else out.push(`${k}: ${scalar(v)}`);
  }
  return out.join("\n") + "\n";
}

export function serializeContainerBlock(b: ContainerBlock, rules: Ruleset): string {
  const o: Record<string, unknown> = {};
  if (b.kind === "stash") {
    if (b.name) o.name = b.name;
    o.access = b.access === "all" || !b.access ? "all" : b.access;
  }
  if (b.capacity !== undefined) o.capacity = b.capacity;
  o.purse = formatPurse(rules, b.purse, b.kind === "bank");
  Object.assign(o, b.extra);
  o.items = b.items.map(orderEntry);
  return writeYaml(o);
}
