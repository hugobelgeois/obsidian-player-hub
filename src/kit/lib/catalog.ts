import { normalizeKey, type ItemInfo } from "./items";
import { parseAmount } from "./money";
import type { Ruleset } from "./ruleset";
import { parseTables } from "../vault/markdown";

/** Column / frontmatter names recognised for each field (case-insensitive). */
const FIELDS: Record<string, string[]> = {
  name: ["name", "item"],
  price: ["price", "cost", "value"],
  rarity: ["rarity"],
  size: ["size"],
  category: ["category", "type"],
  capacity: ["capacity", "slots"],
  weight: ["weight"],
  holds: ["holds"],
};

function fieldOf(header: string): string | undefined {
  const h = header.trim().toLowerCase();
  return Object.keys(FIELDS).find((f) => FIELDS[f].includes(h));
}

/** Sets a field unless it was already set by its exact name (e.g. "category" wins over "type"). */
function setField(fields: Record<string, unknown>, exact: Set<string>, key: string, f: string, v: unknown) {
  const isExact = key.trim().toLowerCase() === f;
  if (exact.has(f) && !isExact) return;
  fields[f] = v;
  if (isExact) exact.add(f);
}

function num(v: unknown): number | undefined {
  if (v === undefined || v === null || String(v).trim() === "") return undefined;
  const n = parseFloat(String(v).replace(",", "."));
  return isNaN(n) ? undefined : n;
}

function stripLink(s: string): string {
  const m = /^\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]$/.exec(s.trim());
  return m ? (m[2] ?? m[1].split("/").pop()!).trim() : s.trim();
}

function build(rules: Ruleset, fields: Record<string, unknown>, details: Record<string, string>, notePath?: string, nameFallback?: string): ItemInfo | null {
  const name = stripLink(String(fields.name ?? nameFallback ?? "")).trim();
  if (!name) return null;
  let price: number | undefined;
  if (fields.price !== undefined && String(fields.price).trim() !== "") {
    try {
      price = parseAmount(rules, fields.price);
    } catch {
      details["Price"] = String(fields.price);
    }
  }
  return {
    key: normalizeKey(name),
    name,
    price,
    rarity: fields.rarity ? String(fields.rarity) : undefined,
    size: fields.size ? String(fields.size) : undefined,
    category: fields.category ? String(fields.category) : undefined,
    capacity: num(fields.capacity),
    weight: num(fields.weight),
    holds: num(fields.holds),
    notePath,
    details,
  };
}

/** Items from every markdown table that has a Name column. */
export function itemsFromTables(text: string, rules: Ruleset, notePath: string): ItemInfo[] {
  const out: ItemInfo[] = [];
  for (const t of parseTables(text)) {
    if (!t.headers.some((h) => fieldOf(h) === "name")) continue;
    for (const row of t.rows) {
      const fields: Record<string, unknown> = {};
      const details: Record<string, string> = {};
      const exact = new Set<string>();
      for (const [h, v] of Object.entries(row)) {
        const f = fieldOf(h);
        if (f) setField(fields, exact, h, f, v);
        else if (v) details[h] = v;
      }
      const item = build(rules, fields, details, undefined);
      if (item) {
        item.details["Catalog"] = notePath;
        out.push(item);
      }
    }
  }
  return out;
}

/** An item that has its own note: fields come from the frontmatter, name from the file name. */
export function itemFromNote(basename: string, frontmatter: Record<string, unknown> | undefined, rules: Ruleset, notePath: string): ItemInfo | null {
  const fields: Record<string, unknown> = {};
  const details: Record<string, string> = {};
  const exact = new Set<string>();
  for (const [k, v] of Object.entries(frontmatter ?? {})) {
    if (["tags", "aliases", "cssclasses", "position"].includes(k)) continue;
    const f = fieldOf(k);
    if (f) setField(fields, exact, k, f, v);
    else if (v !== null && v !== undefined && typeof v !== "object") details[k] = String(v);
  }
  return build(rules, fields, details, notePath, basename);
}

/**
 * An item written as a data block (e.g. a statblock) in a note, which can hold several. Its name and
 * fields come from the block; the note's frontmatter gives defaults.
 */
export function itemFromBlock(data: Record<string, unknown>, frontmatter: Record<string, unknown> | undefined, rules: Ruleset, notePath: string): ItemInfo | null {
  if (data.name === undefined || data.name === null || String(data.name).trim() === "") return null;
  const it = itemFromNote(String(data.name), frontmatter, rules, notePath);
  if (!it) return null;
  const fields: Record<string, unknown> = {};
  const exact = new Set<string>();
  for (const [k, v] of Object.entries(data)) {
    const f = fieldOf(k);
    if (f && f !== "name" && v !== null && v !== undefined && typeof v !== "object") setField(fields, exact, k, f, v);
  }
  const fromBlock = build(rules, { ...fields, name: String(data.name) }, {}, notePath);
  if (!fromBlock) return it;
  // Block values win over the frontmatter's.
  for (const [k, v] of Object.entries(fromBlock)) if (v !== undefined && k !== "details") (it as unknown as Record<string, unknown>)[k] = v;
  Object.assign(it.details, fromBlock.details);
  it.block = String(data.name).trim();
  return it;
}
