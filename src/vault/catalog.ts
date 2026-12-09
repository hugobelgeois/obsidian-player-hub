import { TFile, type App } from "obsidian";
import { parseLooseYaml } from "./yaml";
import { itemFromBlock, itemFromNote, itemsFromTables } from "../model/catalog";
import { findBlocks } from "./markdown";
import { blockKey, normalizeKey, type ItemInfo } from "../model/items";
import type { Ruleset } from "../model/ruleset";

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
