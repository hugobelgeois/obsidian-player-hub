import { TFile } from "obsidian";
import { parseLooseYaml } from "../vault/yaml";
import type { Hub } from "../hub";
import { entryKey, entryName, normalizeKey, type StackEntry } from "../model/items";
import { typeFor, type EquipType } from "../model/equipment";
import { evaluateFormula, FormulaError, toText, type FormulaEnv, type FormulaItem } from "../model/formula";
import { setTopLevelKeys } from "../model/sheet";
import { statModifier } from "../model/ruleset";
import { findBlocks, normHeading, replaceBlockBody, type FencedBlock } from "../vault/markdown";

const ENTRY_KEYS = new Set(["ref", "name", "qty", "equipped", "slot"]);

/** Equipment slots and the character sheet fields computed from what is equipped. */
export class Equipment {
  /** Item note data, per note path and modification time. */
  private cache = new Map<string, { mtime: number; data: Record<string, unknown> }>();

  constructor(private hub: Hub) {}

  /** Without the Equipment module: no slots, types or sheet fields (item data blocks are still read). */
  private get cfg() {
    const eq = this.hub.settings.equipment;
    return this.hub.has("equipment") ? eq : { ...eq, slots: [], types: [], mappings: [] };
  }

  get hasSlots(): boolean {
    return this.cfg.slots.length > 0 && this.cfg.types.length > 0;
  }

  /** The item data block of a note: the one with this name, else the first. */
  itemBlock(text: string, name?: string): { block: FencedBlock; data: Record<string, unknown> } | null {
    let first: { block: FencedBlock; data: Record<string, unknown> } | null = null;
    for (const b of findBlocks(text, this.cfg.itemBlock)) {
      let y: unknown;
      try {
        y = parseLooseYaml(b.body);
      } catch {
        continue;
      }
      if (!y || typeof y !== "object" || Array.isArray(y)) continue;
      const hit = { block: b, data: y as Record<string, unknown> };
      if (name === undefined || normalizeKey(String(hit.data.name ?? "")) === normalizeKey(name)) return hit;
      first ??= hit;
    }
    return first;
  }

  /** Frontmatter and data block of an item's note (`block`: which one, by name). */
  private async noteData(path: string, blockName?: string): Promise<Record<string, unknown>> {
    const f = this.hub.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) return {};
    const cacheKey = blockName === undefined ? path : `${path}#${blockName}`;
    const hit = this.cache.get(cacheKey);
    if (hit && hit.mtime === f.stat.mtime) return hit.data;
    const fm = { ...(this.hub.app.metadataCache.getFileCache(f)?.frontmatter ?? {}) } as Record<string, unknown>;
    delete fm.position;
    const block = this.itemBlock(await this.hub.app.vault.cachedRead(f), blockName)?.data ?? {};
    // Empty frontmatter fields don't hide the block's values.
    const data = { ...Object.fromEntries(Object.entries(fm).filter(([, v]) => v !== null && v !== "")), ...block };
    this.cache.set(cacheKey, { mtime: f.stat.mtime, data });
    return data;
  }

  /** All the data of an inventory line: its note, the catalog, and fields written on the line. */
  async item(e: StackEntry): Promise<FormulaItem> {
    const path = this.hub.itemNotePath(e);
    const info = this.hub.lookup(entryKey(e));
    const fields: Record<string, unknown> = {};
    if (info?.category) fields.category = info.category;
    if (path) Object.assign(fields, await this.noteData(path, info?.notePath === path ? info.block : undefined));
    for (const [k, v] of Object.entries(e)) if (!ENTRY_KEYS.has(k)) fields[k] = v;
    const base = path ? path.split("/").pop()!.replace(/\.md$/, "") : null;
    const name = entryName(e, info);
    const sub = info?.block && normalizeKey(info.block) !== normalizeKey(base ?? "") ? `#${info.block}` : "";
    return { name, link: base ? `[[${base}${sub}]]` : name, fields };
  }

  private typeName(fields: Record<string, unknown>): unknown {
    const want = this.cfg.typeField.toLowerCase();
    const k = Object.keys(fields).find((x) => x.toLowerCase() === want);
    return k === undefined ? undefined : fields[k];
  }

  /** A function giving each line's equipment type (resolved once for these lines). */
  async typeResolver(items: StackEntry[]): Promise<(e: StackEntry) => EquipType | undefined> {
    const byKey = new Map<string, EquipType | undefined>();
    for (const e of items) {
      const k = entryKey(e);
      if (byKey.has(k)) continue;
      byKey.set(k, typeFor(this.cfg.types, this.typeName((await this.item(e)).fields)));
    }
    return (e) => byKey.get(entryKey(e));
  }

  /**
   * What the phone shows on each line: the item's equipment type and its value, from the type's
   * summary formula (computed with this character's stats and sheet).
   */
  async lines(entries: StackEntry[], characterPath: string): Promise<{ type?: EquipType; summary?: string }[]> {
    if (!this.cfg.types.length) return entries.map(() => ({}));
    const typeOf = await this.typeResolver(entries);
    let env: { sheet: Record<string, unknown>; stat: FormulaEnv["stat"] } | null = null;
    const out: { type?: EquipType; summary?: string }[] = [];
    for (const e of entries) {
      const type = typeOf(e);
      let summary: string | undefined;
      if (type?.summary?.trim()) {
        env ??= await this.sheetEnv(characterPath);
        try {
          const v = evaluateFormula(type.summary, { items: [await this.item(e)], ...env });
          summary = (Array.isArray(v) ? v.map(toText).join(", ") : toText(v)).replace(/\s+/g, " ").trim() || undefined;
        } catch (err) {
          if (!(err instanceof FormulaError)) throw err;
          summary = "?";
        }
      }
      out.push({ type, summary });
    }
    return out;
  }

  private async sheetEnv(characterPath: string): Promise<{ sheet: Record<string, unknown>; stat: FormulaEnv["stat"] }> {
    let sheet: Record<string, unknown> = {};
    try {
      const block = this.sheetBlock(await this.hub.app.vault.cachedRead(this.hub.file(characterPath)));
      if (block) sheet = (parseLooseYaml(block.body) as Record<string, unknown>) ?? {};
    } catch {
      /* no sheet */
    }
    const stats = await this.hub.stats(characterPath).catch(() => ({}) as Record<string, number>);
    return { sheet, stat: this.statFn(stats) };
  }

  /** Stat lookup for formulas: ruleset names and aliases, prefixes of 3+ letters. */
  private statFn(stats: Record<string, number>): FormulaEnv["stat"] {
    const rules = this.hub.rules;
    const aliases = new Map(Object.entries(rules.stats.aliases).map(([a, n]) => [normHeading(a), n]));
    const names = Object.keys(stats);
    return (word, qualified) => {
      const w = normHeading(word);
      const target = aliases.get(w) ?? names.find((n) => normHeading(n) === w) ?? (w.length >= 3 ? names.find((n) => normHeading(n).startsWith(w)) : undefined);
      const aliasPrefix = w.length >= 3 ? [...aliases].find(([a]) => a.startsWith(w))?.[1] : undefined;
      const name = target ?? aliasPrefix;
      if (name === undefined || !(name in stats) || isNaN(stats[name])) return null;
      const mod = statModifier(rules, stats[name]);
      return qualified ? Math.max(0, mod * rules.stats.qualifiedFactor) : mod;
    };
  }

  /**
   * Writes the mapped fields of the character's sheet block from the equipped items.
   * A mapping with no matching equipped item removes its field. No write when nothing changes.
   */
  async applySheet(characterPath: string): Promise<void> {
    const cfg = this.cfg;
    if (!cfg.mappings.length) return;
    const file = this.hub.app.vault.getAbstractFileByPath(characterPath);
    if (!(file instanceof TFile)) return;
    const inv = await this.hub.readContainer(characterPath, "inventory").catch(() => null);
    if (!inv) return;
    const equipped = inv.items.filter((e) => e.equipped);
    const typeOf = await this.typeResolver(equipped);
    const items = await Promise.all(equipped.map(async (e) => ({ item: await this.item(e), type: typeOf(e) })));
    const stat = this.statFn(await this.hub.stats(characterPath));

    const compute = (text: string): string | null => {
      const block = this.sheetBlock(text);
      if (!block) return null;
      // A sheet that can't be read is left alone.
      const sheet = parseLooseYaml(block.body) as Record<string, unknown> | undefined;
      if (!sheet || typeof sheet !== "object") return null;
      const values: Record<string, unknown> = {};
      for (const m of cfg.mappings) {
        if (!m.target.trim() || !m.formula.trim()) continue;
        const wanted = m.types.map(normHeading).filter(Boolean);
        const set = items.filter((x) => !wanted.length || (x.type && wanted.includes(normHeading(x.type.match)))).map((x) => x.item);
        if (!set.length) {
          values[m.target.trim()] = undefined;
          continue;
        }
        try {
          values[m.target.trim()] = evaluateFormula(m.formula, { items: set, sheet, stat });
        } catch (e) {
          if (e instanceof FormulaError) console.warn(`Player Hub: sheet field "${m.target}": ${e.message}`);
          else throw e;
        }
      }
      const body = setTopLevelKeys(block.body, values);
      return body === block.body ? null : replaceBlockBody(text, block, body);
    };

    const current = await this.hub.app.vault.read(file);
    if (compute(current) === null) return;
    await this.hub.app.vault.process(file, (text) => compute(text) ?? text);
  }

  /** The character's sheet: the first sheet block that is not an item (no equipment type field). */
  private sheetBlock(text: string) {
    const want = this.cfg.typeField.toLowerCase();
    for (const b of findBlocks(text, this.cfg.sheetBlock)) {
      try {
        const y = parseLooseYaml(b.body);
        if (y && typeof y === "object" && !Object.keys(y).some((k) => k.toLowerCase() === want)) return b;
      } catch {
        /* not YAML */
      }
    }
    return undefined;
  }

  /** Values each mapping would write, or its error (for the settings preview). */
  async preview(characterPath: string): Promise<{ target: string; value: string }[]> {
    const inv = await this.hub.readContainer(characterPath, "inventory");
    const equipped = inv.items.filter((e) => e.equipped);
    const typeOf = await this.typeResolver(equipped);
    const items = await Promise.all(equipped.map(async (e) => ({ item: await this.item(e), type: typeOf(e) })));
    const stat = this.statFn(await this.hub.stats(characterPath));
    const text = await this.hub.app.vault.cachedRead(this.hub.file(characterPath));
    const block = this.sheetBlock(text);
    const sheet = block ? ((parseLooseYaml(block.body) as Record<string, unknown>) ?? {}) : {};
    return this.cfg.mappings.map((m) => {
      const wanted = m.types.map(normHeading).filter(Boolean);
      const set = items.filter((x) => !wanted.length || (x.type && wanted.includes(normHeading(x.type.match)))).map((x) => x.item);
      if (!set.length) return { target: m.target, value: "(removed: nothing equipped)" };
      try {
        return { target: m.target, value: JSON.stringify(evaluateFormula(m.formula, { items: set, sheet, stat })) };
      } catch (e) {
        return { target: m.target, value: `Error: ${(e as Error).message}` };
      }
    });
  }
}
