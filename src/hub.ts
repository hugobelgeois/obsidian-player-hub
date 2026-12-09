import { Equipment } from "./session/equipment";
import { Events, Notice, TFile, TFolder, normalizePath, parseYaml, type App, type TAbstractFile } from "obsidian";
import { parseContainerBlock, serializeContainerBlock, type BlockKind, type ContainerBlock } from "./model/blocks";
import { DEFAULT_RULESET, parseRuleset, RulesetError, type Ruleset } from "./model/ruleset";
import { Catalog } from "./vault/catalog";
import { findBlocks, findHeadingSection, findSection, upsertBlock } from "./vault/markdown";
import { MODES, type HubSettings, type Mode, type ModuleId, type PageTemplate } from "./settings";
import type { CategoryTab } from "./model/categories";
import { characterCapacity, entryKey, type ItemLookup } from "./model/items";

export interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
}

/** Folders first, then files, alphabetically. */
export function sortChildren(list: TAbstractFile[]): TAbstractFile[] {
  return [...list].sort((a, b) => Number(b instanceof TFolder) - Number(a instanceof TFolder) || a.name.localeCompare(b.name));
}

/** Code-block languages this plugin owns. */
export const BLOCK_LANGS = ["inventory", "bank", "stash", "merchant", "loot"] as const;

export interface CharacterRef {
  path: string;
  name: string;
}

/**
 * Central service: ruleset, catalog, block index, and reading/writing the plugin's code blocks.
 * Emits "changed" (paths: string[]) when a relevant note changes, and "session" when session state changes.
 */
export class Hub extends Events {
  rules: Ruleset = DEFAULT_RULESET;
  rulesError: string | null = null;
  catalog: Catalog;
  /** note path -> block languages it contains */
  private blockIndex = new Map<string, Set<string>>();
  private catalogTimer: number | null = null;

  equipment: Equipment;

  constructor(public app: App, public settings: HubSettings, private save: () => Promise<void>) {
    super();
    this.equipment = new Equipment(this);
    this.catalog = new Catalog(app);
  }

  lookup: ItemLookup = (k) => this.catalog.lookup(k);

  async saveSettings() {
    await this.save();
  }

  // ---------- loading ----------

  /** Applies the rules from the settings (checked, missing values filled in). */
  async loadRuleset(): Promise<void> {
    try {
      // Rows still being filled in (a currency without an id) are left out.
      const r = this.settings.rules;
      const d = DEFAULT_RULESET;
      // A module not in use gets neutral rules: no money, no limit, no stats, no fees.
      this.rules = parseRuleset({
        ...r,
        currencies: this.has("currencies") ? r.currencies.filter((c) => String(c.id ?? "").trim()) : d.currencies,
        capacity: this.has("capacity") ? r.capacity : d.capacity,
        stats: this.has("stats") ? r.stats : d.stats,
        trade: this.has("trade") ? r.trade : d.trade,
        bank: this.has("bank") ? r.bank : d.bank,
        loot: this.has("loot") ? r.loot : d.loot,
      });
      this.rulesError = null;
    } catch (e) {
      // Keep the last valid rules.
      this.rulesError = `Rules error: ${e instanceof RulesetError ? e.message : (e as Error).message}. The last valid rules are still used.`;
      new Notice(`Player Hub: ${this.rulesError}`, 10000);
    }
  }

  /** Replaces the rules with a YAML file's (or a note's ```yaml block). Throws if it can't be read. */
  async importRules(path: string): Promise<void> {
    path = normalizePath(path);
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) throw new Error(`File not found: ${path}`);
    let text = await this.app.vault.read(f);
    if (f.extension === "md") text = findBlocks(text).find((b) => ["yaml", "yml", "ruleset"].includes(b.lang))?.body ?? text;
    this.settings.rules = parseRuleset(parseYaml(text));
    await this.loadRuleset();
  }

  async rebuildCatalog(): Promise<void> {
    await this.catalog.rebuild(this.settings.objectFolder, this.rules, this.settings.equipment.itemBlock);
    this.trigger("changed", []);
  }

  scheduleCatalog() {
    if (this.catalogTimer !== null) window.clearTimeout(this.catalogTimer);
    this.catalogTimer = window.setTimeout(() => {
      this.catalogTimer = null;
      void this.rebuildCatalog();
    }, 500);
  }

  async indexFile(f: TFile): Promise<void> {
    if (f.extension !== "md") return;
    const text = await this.app.vault.cachedRead(f);
    const langs = new Set<string>();
    const re = /^\s*(?:`{3,}|~{3,})\s*(inventory|bank|stash|merchant|loot)\s*$/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) langs.add(m[1]);
    if (langs.size) this.blockIndex.set(f.path, langs);
    else this.blockIndex.delete(f.path);
  }

  async rebuildIndex(): Promise<void> {
    this.blockIndex.clear();
    for (const f of this.app.vault.getMarkdownFiles()) await this.indexFile(f);
  }

  renameIndexed(oldPath: string, newPath: string) {
    const v = this.blockIndex.get(oldPath);
    if (v) {
      this.blockIndex.delete(oldPath);
      this.blockIndex.set(newPath, v);
    }
    const s = this.settings.session;
    const swap = (arr: string[]) => arr.map((p) => (p === oldPath ? newPath : p));
    s.activePlayers = swap(s.activePlayers);
    s.merchants = swap(s.merchants);
    s.stashes = swap(s.stashes);
    if (s.shops[oldPath]) {
      s.shops[newPath] = s.shops[oldPath];
      delete s.shops[oldPath];
    }
    for (const d of Object.values(this.settings.devices)) if (d.characterPath === oldPath) d.characterPath = newPath;
    void this.save();
  }

  notesWith(lang: string): string[] {
    return [...this.blockIndex.entries()].filter(([, l]) => l.has(lang)).map(([p]) => p).sort();
  }

  // ---------- session modes ----------

  /** Is this mode open for players? The bank is part of the town: it needs town mode too. */
  modeOpen(mode: Mode): boolean {
    const m = this.settings.session.modes;
    // With trade, the bank is part of the town; without, it opens on its own.
    if (mode === "bank") return this.has("bank") && m.includes("bank") && (!this.has("trade") || m.includes("town"));
    if (mode === "town") return this.has("trade") && m.includes("town");
    return m.includes(mode);
  }

  // ---------- modules ----------

  /** Is this module in use (Settings → the player page → Modules)? */
  has(m: ModuleId): boolean {
    return this.settings.modules.includes(m);
  }

  /** Inventory tabs by category, when that module is in use. */
  categoryTabs(): CategoryTab[] {
    return this.has("categories") ? this.settings.categoryTabs : [];
  }

  /** The player page: its folder holds the character notes. */
  playerTemplate(): PageTemplate | undefined {
    return this.settings.templates.find((t) => t.player);
  }

  /** The characters are the notes of the player page's folder. */
  syncPlayersFolder(): void {
    const t = this.playerTemplate();
    if (!t) return;
    this.settings.playersFolder = t.folder;
    this.settings.includeSubfolders = t.subfolders;
  }

  /** The modes players actually have, in a fixed order. */
  openModes(): Mode[] {
    return MODES.filter((m) => this.modeOpen(m));
  }

  // ---------- vault browser ----------

  /** Visibility of a path for players: the closest rule (itself, then its folders, then "/") wins. */
  isVisible(path: string): boolean {
    const rules = this.settings.vaultAccess;
    const parts = path.split("/");
    for (let i = parts.length; i > 0; i--) {
      const p = parts.slice(0, i).join("/");
      if (p in rules) return rules[p];
    }
    return rules["/"] ?? false;
  }

  /** The folders and notes players may browse. Folders appear only when they hold a visible note. */
  visibleTree(): TreeNode[] {
    const walk = (folder: TFolder): TreeNode[] => {
      const out: TreeNode[] = [];
      for (const child of sortChildren(folder.children)) {
        if (child instanceof TFolder) {
          const kids = walk(child);
          if (kids.length) out.push({ name: child.name, path: child.path, children: kids });
        } else if (child instanceof TFile && child.extension === "md" && this.isVisible(child.path)) {
          out.push({ name: child.basename, path: child.path });
        }
      }
      return out;
    };
    return walk(this.app.vault.getRoot());
  }

  // ---------- characters ----------

  characters(): CharacterRef[] {
    const folder = normalizePath(this.settings.playersFolder || "/").replace(/^\/$/, "");
    const ignore = this.settings.ignoreNames.trim().toLowerCase();
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => {
        const parent = f.parent?.path === "/" ? "" : (f.parent?.path ?? "");
        if (this.settings.includeSubfolders ? !(folder === "" || parent === folder || parent.startsWith(folder + "/")) : parent !== folder) return false;
        return !(ignore && f.basename.toLowerCase().includes(ignore));
      })
      .map((f) => ({ path: f.path, name: f.basename }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  characterName(path: string): string {
    return path.split("/").pop()!.replace(/\.md$/, "");
  }

  activeCharacters(): CharacterRef[] {
    const set = new Set(this.settings.session.activePlayers);
    return this.characters().filter((c) => set.has(c.path));
  }

  file(path: string): TFile {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) throw new Error(`Note not found: ${path}`);
    return f;
  }

  /** Stats of a character, keyed by the ruleset's stat names. */
  async stats(path: string): Promise<Record<string, number>> {
    const r = this.rules.stats;
    const out: Record<string, number> = {};
    let src: unknown;
    if (r.source === "frontmatter") {
      const fm = this.app.metadataCache.getFileCache(this.file(path))?.frontmatter ?? {};
      src = r.field ? fm[r.field] : fm;
    } else {
      const text = await this.app.vault.cachedRead(this.file(path));
      const block = findBlocks(text, r.block)[0];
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

  // ---------- container blocks ----------

  /** Headings a block kind is written under (from the ruleset's pages). */
  headingsFor(kind: BlockKind): string[] {
    if (kind === "stash") return [];
    const page = this.rules.pages.find((p) => p.type === kind);
    return page ? page.headings.filter((h) => h !== "") : [kind === "inventory" ? "Inventory" : "Bank"];
  }

  private locate(text: string, kind: BlockKind) {
    const headings = this.headingsFor(kind);
    const section = headings.length ? (findSection(text, headings) ?? findHeadingSection(text, headings)) : undefined;
    const blocks = findBlocks(text, kind);
    return (section && blocks.find((b) => b.start >= section.bodyStart && b.start < section.end)) ?? blocks[0];
  }

  parseBlock(kind: BlockKind, body: string): ContainerBlock {
    let raw: unknown = {};
    try {
      raw = body.trim() ? parseYaml(body) : {};
    } catch (e) {
      throw new Error(`Invalid YAML in the ${kind} block: ${(e as Error).message}`);
    }
    return parseContainerBlock(kind, raw, this.rules);
  }

  async readContainer(path: string, kind: BlockKind): Promise<ContainerBlock> {
    const text = await this.app.vault.read(this.file(path));
    const block = this.locate(text, kind);
    return this.parseBlock(kind, block?.body ?? "");
  }

  async hasBlock(path: string, kind: BlockKind): Promise<boolean> {
    const text = await this.app.vault.cachedRead(this.file(path));
    return !!this.locate(text, kind);
  }

  /** Atomically rewrites a container block. `fn` may throw to abort. */
  async writeContainer(path: string, kind: BlockKind, fn: (c: ContainerBlock) => ContainerBlock): Promise<ContainerBlock> {
    let result: ContainerBlock | undefined;
    await this.app.vault.process(this.file(path), (text) => {
      const block = this.locate(text, kind);
      const next = fn(this.parseBlock(kind, block?.body ?? ""));
      result = next;
      const body = serializeContainerBlock(next, this.rules);
      if (block) return text.slice(0, block.bodyStart) + body + text.slice(block.bodyEnd);
      return upsertBlock(text, kind, body, this.headingsFor(kind));
    });
    return result!;
  }

  /** Item capacity limit of a container (null = unlimited). */
  capacityOf(c: ContainerBlock): number | null {
    if (this.rules.capacity.mode === "none") return null;
    if (c.kind === "inventory") return characterCapacity(this.rules, c, this.lookup, c.capacity);
    // Banks and stashes: only an explicit capacity limits them.
    return c.capacity ?? null;
  }

  /** Can this character use this stash? */
  stashAllows(c: ContainerBlock, characterPath: string): boolean {
    if (!c.access || c.access === "all") return true;
    const name = this.characterName(characterPath).toLowerCase();
    return c.access.some((a) => a.toLowerCase() === name || a.toLowerCase() === characterPath.toLowerCase());
  }

  /** The item's own note (where its data lives). A catalog table row has none. */
  itemNotePath(e: { ref?: string; name?: string }): string | undefined {
    const key = entryKey(e as never);
    const fromCatalog = this.catalog.notePath(key);
    if (fromCatalog) return fromCatalog;
    // A table row: the link points at its catalog note, not at a note of its own.
    if (this.lookup(key)) return undefined;
    if (e.ref) {
      const target = e.ref.replace(/^!?\[\[|\]\]$/g, "").split("|")[0].split("#")[0];
      return this.app.metadataCache.getFirstLinkpathDest(target, "")?.path;
    }
    return undefined;
  }

  /**
   * The note shown for an item: its own note, else the first note a column of its catalog row
   * links to (e.g. the creature an "Os de …" summons).
   */
  itemSheetPath(e: { ref?: string; name?: string }): string | undefined {
    const own = this.itemNotePath(e);
    if (own) return own;
    const info = this.lookup(entryKey(e as never));
    if (!info) return undefined;
    for (const [k, v] of Object.entries(info.details)) {
      if (k === "Catalog") continue;
      for (const m of String(v).matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
        const f = this.app.metadataCache.getFirstLinkpathDest(m[1].trim(), info.details["Catalog"] ?? "");
        if (f) return f.path;
      }
    }
    return undefined;
  }
}
