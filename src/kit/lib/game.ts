/**
 * The game's shared helpers: its rules, the item catalog, the session switches it uses, and reading
 * and writing the inventory, bank and stash blocks of the notes.
 */
import { parseYaml } from "obsidian";
import { findBlocks, findHeadingSection, findSection, upsertBlock } from "../../vault/markdown";
import { CATEGORY_TABS, EQUIPMENT, HEADINGS, OBJECT_FOLDER, RULES } from "./config";
import { parseRuleset, type Ruleset } from "./ruleset";
import { Catalog } from "./catalog";
import { parseContainerBlock, serializeContainerBlock, type BlockKind, type ContainerBlock } from "./blocks";
import { characterCapacity, entryKey, type StackEntry } from "./items";
import { coinsValue } from "./money";

// ---------- rules ----------

let rulesCache: { key: string; rules: Ruleset } | null = null;

/** The rules of the "config" library, checked and completed with their defaults. */
export function rules(): Ruleset {
  const key = JSON.stringify(RULES);
  if (rulesCache?.key !== key) rulesCache = { key, rules: parseRuleset(RULES) };
  return rulesCache.rules;
}

/** The game uses money (more than the single default currency, or any currency at all). */
export function hasMoney(): boolean {
  return Array.isArray(RULES.currencies) && RULES.currencies.length > 0;
}

export function categoryTabs() {
  return CATEGORY_TABS.filter((t) => t.name.trim());
}

export function equipment() {
  return EQUIPMENT;
}

/** Equipment slots and types are set up: items go in slots. */
export function hasSlots(): boolean {
  return EQUIPMENT.slots.length > 0 && EQUIPMENT.types.length > 0;
}

// ---------- the session (switches of the DM view) ----------

/**
 * What the DM opened, from the session switches: town (with the open merchants), bank,
 * stash (with the open stashes), haggle. A switch under one that is off reads as off.
 */
export function open(what: "town" | "bank" | "stash" | "haggle"): boolean {
  return hub.values[what] === true;
}

export function openMerchants(): string[] {
  return open("town") ? list(hub.values.merchants) : [];
}

export function openStashes(): string[] {
  return open("stash") ? list(hub.values.stashes) : [];
}

function list(v: unknown): string[] {
  return Array.isArray(v) ? v.map(String) : [];
}

// ---------- the item catalog ----------

let catalogCache: { key: string; catalog: Catalog } | null = null;

export function inFolder(path: string, folder: string): boolean {
  const f = folder.replace(/\/+$/, "");
  return f === "" || path === f || path.startsWith(f + "/");
}

/** Every item of the object folder (rebuilt when a note there changes). */
export async function catalog(): Promise<Catalog> {
  const files = hub.app.vault.getMarkdownFiles().filter((f) => inFolder(f.path, OBJECT_FOLDER));
  // Phones showing items refresh when an item note changes.
  hub.watch(...files.map((f) => f.path));
  const key = [OBJECT_FOLDER, EQUIPMENT.itemBlock, JSON.stringify(RULES), ...files.map((f) => `${f.path}:${f.stat.mtime}`)].join("|");
  if (catalogCache?.key !== key) {
    const c = new Catalog(hub.app);
    await c.rebuild(OBJECT_FOLDER, rules(), EQUIPMENT.itemBlock);
    catalogCache = { key, catalog: c };
  }
  return catalogCache.catalog;
}

/** The item's own note (where its data lives). A catalog table row has none. */
export function itemNotePath(cat: Catalog, e: { ref?: string; name?: string }): string | undefined {
  const key = entryKey(e as StackEntry);
  const fromCatalog = cat.notePath(key);
  if (fromCatalog) return fromCatalog;
  // A table row: the link points at its catalog note, not at a note of its own.
  if (cat.lookup(key)) return undefined;
  return e.ref ? (hub.resolve(e.ref) ?? undefined) : undefined;
}

/**
 * The note shown for an item: its own note, else the first note a column of its catalog row
 * links to (e.g. the creature an "Os de …" summons).
 */
export function itemSheetPath(cat: Catalog, e: { ref?: string; name?: string }): string | undefined {
  const own = itemNotePath(cat, e);
  if (own) return own;
  const info = cat.lookup(entryKey(e as StackEntry));
  if (!info) return undefined;
  for (const [k, v] of Object.entries(info.details)) {
    if (k === "Catalog") continue;
    for (const m of String(v).matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
      const p = hub.resolve(m[1].trim(), info.details["Catalog"] ?? "");
      if (p) return p;
    }
  }
  return undefined;
}

// ---------- containers: inventory, bank, stash blocks ----------

/** Titles a block kind is written under. */
export function headingsFor(kind: BlockKind): string[] {
  if (kind === "stash") return [];
  return (HEADINGS[kind] ?? [kind === "inventory" ? "Inventory" : "Bank"]).filter((h) => h !== "");
}

function locate(text: string, kind: BlockKind) {
  const headings = headingsFor(kind);
  const section = headings.length ? (findSection(text, headings) ?? findHeadingSection(text, headings)) : undefined;
  const blocks = findBlocks(text, kind);
  return (section && blocks.find((b) => b.start >= section.bodyStart && b.start < section.end)) ?? blocks[0];
}

export function parseBlock(kind: BlockKind, body: string): ContainerBlock {
  let raw: unknown = {};
  try {
    raw = body.trim() ? parseYaml(body) : {};
  } catch (e) {
    throw hub.error(`Invalid YAML in the ${kind} block: ${(e as Error).message}`);
  }
  return parseContainerBlock(kind, raw, rules());
}

export async function readContainer(path: string, kind: BlockKind): Promise<ContainerBlock> {
  const text = await hub.read(path);
  return parseBlock(kind, locate(text, kind)?.body ?? "");
}

export async function hasBlock(path: string, kind: BlockKind): Promise<boolean> {
  return !!locate(await hub.read(path), kind);
}

/** Atomically rewrites a container block (added under its title when missing). `fn` may throw to abort. */
export async function writeContainer(path: string, kind: BlockKind, fn: (c: ContainerBlock) => ContainerBlock): Promise<ContainerBlock> {
  let result: ContainerBlock | undefined;
  await hub.process(path, (text) => {
    const block = locate(text, kind);
    const next = fn(parseBlock(kind, block?.body ?? ""));
    result = next;
    const body = serializeContainerBlock(next, rules());
    if (block) return text.slice(0, block.bodyStart) + body + text.slice(block.bodyEnd);
    return upsertBlock(text, kind, body, headingsFor(kind));
  });
  return result!;
}

/** Capacity limit of a container (null = unlimited). */
export function capacityOf(c: ContainerBlock, cat: Catalog): number | null {
  const r = rules();
  if (r.capacity.mode === "none") return null;
  if (c.kind === "inventory") return characterCapacity(r, c, cat.lookup, c.capacity);
  // Banks and stashes: only an explicit capacity limits them.
  return c.capacity ?? null;
}

/** Can this character use this stash? */
export function stashAllows(c: ContainerBlock, characterPath: string): boolean {
  if (!c.access || c.access === "all") return true;
  const name = hub.name(characterPath).toLowerCase();
  return c.access.some((a) => a.toLowerCase() === name || a.toLowerCase() === characterPath.toLowerCase());
}

export function purseValue(c: ContainerBlock): number {
  return coinsValue(rules(), c.purse);
}

// ---------- characters ----------

/** Stats of a character, keyed by the rules' stat names. */
export async function stats(path: string): Promise<Record<string, number>> {
  const r = rules().stats;
  const out: Record<string, number> = {};
  let src: unknown;
  if (r.source === "frontmatter") {
    const fm = hub.frontmatter(path);
    src = r.field ? fm[r.field] : fm;
  } else {
    const block = findBlocks(await hub.read(path), r.block)[0];
    if (!block) return out;
    try {
      const data = parseYaml(block.body) as Record<string, unknown>;
      src = r.field ? data?.[r.field] : data;
    } catch {
      return out;
    }
  }
  if (Array.isArray(src)) r.names.forEach((n, i) => (out[n] = Number(src[i])));
  else if (src && typeof src === "object") {
    const o = src as Record<string, unknown>;
    const names = r.names.length ? r.names : Object.keys(o);
    for (const n of names) {
      const k = Object.keys(o).find((x) => x.toLowerCase() === n.toLowerCase());
      if (k !== undefined) out[n] = Number(o[k]);
    }
  }
  for (const k of Object.keys(out)) if (isNaN(out[k])) delete out[k];
  return out;
}

/** Is this note a character (a note of the player page)? */
export function isCharacter(path: string): boolean {
  return hub.players().some((c) => c.path === path);
}
