import { TFile, type App } from "obsidian";
import { parseLooseYaml } from "../../vault/yaml";
import { findBlocks, parseTables } from "../../vault/markdown";
import { blockKey, normalizeKey, type ItemInfo } from "./items";
import { parseAmount } from "./money";
import type { Ruleset } from "./ruleset";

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

const ITEM_FIELDS = ["price", "cost", "value", "rarity", "size", "category", "type", "weight", "capacity", "slots", "holds"];

/** Index of every item under the object folder: rows of markdown tables + notes with item frontmatter. */
export class Catalog {
  private items = new Map<string, ItemInfo>();
  private notesByKey = new Map<string, string>();

  constructor(private app: App) {}


  get size() {
    return this.items.size;
  }

  /** An item by key. "note#name" (see blockKey) falls back to the name, then to the note. */
  lookup = (key: string): ItemInfo | undefined => {
    const k = this.resolve(key);
    return k === undefined ? undefined : this.items.get(k);
  };

  private resolve(key: string): string | undefined {
    const k = normalizeKey(key);
    if (this.items.has(k)) return k;
    const hash = k.indexOf("#");
    if (hash < 0) return undefined;
    for (const alt of [k.slice(hash + 1), k.slice(0, hash)]) if (this.items.has(alt)) return alt;
    return undefined;
  }

  all(): ItemInfo[] {
    return [...new Set(this.items.values())].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Path of the note for an item name, if it has one (used to resolve links). */
  notePath(key: string): string | undefined {
    const k = this.resolve(key);
    return k === undefined ? undefined : this.notesByKey.get(k);
  }

  inFolder(path: string, folder: string): boolean {
    const f = folder.replace(/\/+$/, "");
    return f === "" || path === f || path.startsWith(f + "/");
  }

  /** `itemBlock`: the language of item data blocks (e.g. statblock); a note can hold several. */
  async rebuild(folder: string, rules: Ruleset, itemBlock = ""): Promise<void> {
    const items = new Map<string, ItemInfo>();
    const notes = new Map<string, string>();
    const files = this.app.vault.getMarkdownFiles().filter((f) => this.inFolder(f.path, folder));
    const fromNotes: ItemInfo[] = [];
    const aliases: [string, ItemInfo][] = [];
    for (const f of files) {
      const text = await this.app.vault.cachedRead(f);
      const rows = itemsFromTables(text, rules, f.path);
      for (const it of rows) if (!items.has(it.key)) items.set(it.key, it);
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter as Record<string, unknown> | undefined;
      // Each named data block is an item. A note with a single one is also found by its file name.
      const blocks = itemBlock ? this.blockItems(text, fm, rules, f.path, itemBlock) : [];
      if (blocks.length) {
        fromNotes.push(...blocks);
        if (blocks.length === 1 && normalizeKey(f.basename) !== blocks[0].key) aliases.push([normalizeKey(f.basename), blocks[0]]);
        continue;
      }
      // A note is an item when it has no catalog table, or when its frontmatter has item fields.
      const hasItemFields = !!fm && Object.keys(fm).some((k) => ITEM_FIELDS.includes(k.toLowerCase()));
      if (rows.length === 0 || hasItemFields) {
        const it = itemFromNote(f.basename, fm, rules, f.path);
        if (it) fromNotes.push(it);
      }
    }
    // Item notes win over table rows with the same name; among notes, the first one keeps the name.
    // A block item is also always found as "note#name".
    const claimed = new Set<string>();
    for (const it of fromNotes) {
      const keys = it.block ? [blockKey(it.notePath!, it.block)] : [];
      if (!claimed.has(it.key)) keys.push(it.key);
      for (const k of keys) {
        claimed.add(k);
        items.set(k, it);
        notes.set(k, it.notePath!);
      }
    }
    for (const [k, it] of aliases) {
      if (items.has(k)) continue;
      items.set(k, it);
      notes.set(k, it.notePath!);
    }
    this.items = items;
    this.notesByKey = notes;
  }

  private blockItems(text: string, fm: Record<string, unknown> | undefined, rules: Ruleset, path: string, lang: string): ItemInfo[] {
    const out: ItemInfo[] = [];
    for (const b of findBlocks(text, lang)) {
      let data: unknown;
      try {
        data = parseLooseYaml(b.body);
      } catch {
        continue;
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) continue;
      const it = itemFromBlock(data as Record<string, unknown>, fm, rules, path);
      if (it) out.push(it);
    }
    return out;
  }

  file(key: string): TFile | null {
    const p = this.notePath(key);
    const f = p ? this.app.vault.getAbstractFileByPath(p) : null;
    return f instanceof TFile ? f : null;
  }
}
