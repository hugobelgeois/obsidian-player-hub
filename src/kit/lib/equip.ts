/**
 * Equipment: the data of an inventory line (its note, catalog row and own fields), its equipment
 * type, what the phone shows on it, and the character sheet fields computed from what is equipped.
 */
import { parseLooseYaml } from "../../vault/yaml";
import { findBlocks, normHeading, replaceBlockBody, type FencedBlock } from "../../vault/markdown";
import { EQUIPMENT, OBJECT_FOLDER } from "./config";
import { catalog, inFolder, itemNotePath, loadLinks, readContainer, rules, stats } from "./game";
import { entryKey, entryName, normalizeKey, type StackEntry } from "./items";
import { typeFor, type EquipType } from "./equipment";
import { evaluateFormula, FormulaError, toText, type FormulaEnv, type FormulaItem } from "./formula";
import { setTopLevelKeys } from "./sheet";
import { statModifier, statTotal, type StatValue } from "./ruleset";

const ENTRY_KEYS = new Set(["ref", "name", "qty", "equipped", "slot"]);

/** Item note data, per note (and block) with the text it was read from. */
const cache = new Map<string, { text: string; data: Record<string, unknown> }>();

/** The item data block of a note: the one with this name, else the first. */
export function itemBlock(text: string, name?: string): { block: FencedBlock; data: Record<string, unknown> } | null {
  let first: { block: FencedBlock; data: Record<string, unknown> } | null = null;
  for (const b of findBlocks(text, EQUIPMENT.itemBlock)) {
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

/** Frontmatter and data block of an item's note (`blockName`: which block). */
async function noteData(path: string, blockName?: string): Promise<Record<string, unknown>> {
  if (!hub.exists(path)) return {};
  hub.watch(path);
  const text = await hub.app.vault.cachedRead(hub.file(path));
  const key = blockName === undefined ? path : `${path}#${blockName}`;
  const hit = cache.get(key);
  if (hit && hit.text === text) return hit.data;
  const fm = hub.frontmatter(path);
  const block = itemBlock(text, blockName)?.data ?? {};
  // Empty frontmatter fields don't hide the block's values.
  const data = { ...Object.fromEntries(Object.entries(fm).filter(([, v]) => v !== null && v !== "")), ...block };
  cache.set(key, { text, data });
  return data;
}

/** All the data of an inventory line: its note, the catalog, and fields written on the line. */
export async function item(e: StackEntry): Promise<FormulaItem> {
  const cat = await catalog();
  await loadLinks([e]);
  const path = itemNotePath(cat, e);
  const info = cat.lookup(entryKey(e));
  const fields: Record<string, unknown> = {};
  if (path) Object.assign(fields, await noteData(path, info?.notePath === path ? info.block : undefined));
  if (info?.category && (fields.category === undefined || fields.category === null || fields.category === "")) fields.category = info.category;
  for (const [k, v] of Object.entries(e)) if (!ENTRY_KEYS.has(k)) fields[k] = v;
  const base = path ? hub.name(path) : null;
  const name = entryName(e, info);
  const sub = info?.block && normalizeKey(info.block) !== normalizeKey(base ?? "") ? `#${info.block}` : "";
  return { name, link: base ? `[[${base}${sub}]]` : name, fields };
}

function typeName(fields: Record<string, unknown>): unknown {
  const want = EQUIPMENT.typeField.toLowerCase();
  const k = Object.keys(fields).find((x) => x.toLowerCase() === want);
  return k === undefined ? undefined : fields[k];
}

/** A function giving each line's equipment type (resolved once for these lines). */
export async function typeResolver(items: StackEntry[]): Promise<(e: StackEntry) => EquipType | undefined> {
  const byKey = new Map<string, EquipType | undefined>();
  for (const e of items) {
    const k = entryKey(e);
    if (byKey.has(k)) continue;
    byKey.set(k, typeFor(EQUIPMENT.types, typeName((await item(e)).fields)));
  }
  return (e) => byKey.get(entryKey(e));
}

/**
 * What the phone shows on each line: the item's equipment type and its value, from the type's
 * summary formula (computed with this character's stats and sheet).
 */
export async function lines(entries: StackEntry[], characterPath: string): Promise<{ type?: EquipType; summary?: string }[]> {
  if (!EQUIPMENT.types.length) return entries.map(() => ({}));
  const typeOf = await typeResolver(entries);
  let env: { sheet: Record<string, unknown>; stat: FormulaEnv["stat"] } | null = null;
  const out: { type?: EquipType; summary?: string }[] = [];
  for (const e of entries) {
    const type = typeOf(e);
    let summary: string | undefined;
    if (type?.summary?.trim()) {
      env ??= await sheetEnv(characterPath);
      try {
        const v = evaluateFormula(type.summary, { items: [await item(e)], ...env });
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

async function sheetEnv(characterPath: string): Promise<{ sheet: Record<string, unknown>; stat: FormulaEnv["stat"] }> {
  let sheet: Record<string, unknown> = {};
  try {
    const block = sheetBlock(await hub.read(characterPath));
    if (block) sheet = (parseLooseYaml(block.body) as Record<string, unknown>) ?? {};
  } catch {
    /* no sheet */
  }
  const st = await stats(characterPath).catch(() => ({}) as Record<string, StatValue>);
  return { sheet, stat: statFn(st) };
}

/** Stat lookup for formulas: the rules' names and aliases, prefixes of 3+ letters. */
export function statFn(values: Record<string, StatValue>): FormulaEnv["stat"] {
  const r = rules();
  const aliases = new Map(Object.entries(r.stats.aliases).map(([a, n]) => [normHeading(a), n]));
  const names = Object.keys(values);
  return (word, qualified) => {
    const w = normHeading(word);
    // A stat of this name wins over an alias, and an alias for a stat the character doesn't have is none.
    const alias = aliases.get(w);
    const target = names.find((n) => normHeading(n) === w) ?? (alias !== undefined && alias in values ? alias : undefined) ?? (w.length >= 3 ? names.find((n) => normHeading(n).startsWith(w)) : undefined);
    const aliasPrefix = w.length >= 3 ? [...aliases].find(([a, n]) => a.startsWith(w) && n in values)?.[1] : undefined;
    const name = target ?? aliasPrefix;
    if (name === undefined || !(name in values) || isNaN(statTotal(values[name]))) return null;
    const mod = statModifier(r, values[name]);
    return qualified ? Math.max(0, mod * r.stats.qualifiedFactor) : mod;
  };
}

/** The character's sheet: the first sheet block that is not an item (no equipment type field). */
export function sheetBlock(text: string): FencedBlock | undefined {
  const want = EQUIPMENT.typeField.toLowerCase();
  for (const b of findBlocks(text, EQUIPMENT.sheetBlock)) {
    try {
      const y = parseLooseYaml(b.body);
      if (y && typeof y === "object" && !Object.keys(y).some((k) => k.toLowerCase() === want)) return b;
    } catch {
      /* not YAML */
    }
  }
  return undefined;
}

async function equippedItems(characterPath: string) {
  const inv = await readContainer(characterPath, "inventory");
  const equipped = inv.items.filter((e) => e.equipped);
  const typeOf = await typeResolver(equipped);
  return Promise.all(equipped.map(async (e) => ({ item: await item(e), type: typeOf(e) })));
}

function mappedItems(items: { item: FormulaItem; type?: EquipType }[], types: string[]): FormulaItem[] {
  const wanted = types.map(normHeading).filter(Boolean);
  return items.filter((x) => !wanted.length || (x.type && wanted.includes(normHeading(x.type.match)))).map((x) => x.item);
}

/**
 * Writes the mapped fields of the character's sheet block from the equipped items.
 * A mapping with no matching equipped item removes its field. No write when nothing changes.
 */
export async function applySheet(characterPath: string): Promise<void> {
  if (!EQUIPMENT.mappings.length || !hub.exists(characterPath)) return;
  let items: { item: FormulaItem; type?: EquipType }[];
  try {
    items = await equippedItems(characterPath);
  } catch {
    return;
  }
  const stat = statFn(await stats(characterPath));
  const compute = (text: string): string | null => {
    const block = sheetBlock(text);
    if (!block) return null;
    // A sheet that can't be read is left alone.
    const sheet = parseLooseYaml(block.body) as Record<string, unknown> | undefined;
    if (!sheet || typeof sheet !== "object") return null;
    const values: Record<string, unknown> = {};
    for (const m of EQUIPMENT.mappings) {
      if (!m.target.trim() || !m.formula.trim()) continue;
      const set = mappedItems(items, m.types);
      if (!set.length && !m.always) {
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
  if (compute(await hub.read(characterPath)) === null) return;
  await hub.process(characterPath, (text) => compute(text) ?? text);
}

/** An item's note changed: updates the sheets of the characters who have an item of it equipped. */
export async function itemNoteChanged(path: string): Promise<void> {
  if (!EQUIPMENT.mappings.length) return;
  if (!inFolder(path, OBJECT_FOLDER) && !hub.hasBlock(path, EQUIPMENT.itemBlock)) return;
  const cat = await catalog();
  for (const c of hub.players()) {
    if (c.path === path) continue;
    try {
      const { items } = await readContainer(c.path, "inventory");
      const uses = (e: StackEntry) => e.equipped && (itemNotePath(cat, e) === path || (!!e.ref && hub.resolve(e.ref) === path));
      if (items.some(uses)) await applySheet(c.path);
    } catch (e) {
      console.warn(`Player Hub: ${c.path}: ${(e as Error).message}`);
    }
  }
}

/** Values each mapping would write for this character, or its error (to check the formulas). */
export async function preview(characterPath: string): Promise<{ target: string; value: string }[]> {
  const items = await equippedItems(characterPath);
  const stat = statFn(await stats(characterPath));
  const block = sheetBlock(await hub.read(characterPath));
  const sheet = block ? ((parseLooseYaml(block.body) as Record<string, unknown>) ?? {}) : {};
  return EQUIPMENT.mappings.map((m) => {
    const set = mappedItems(items, m.types);
    if (!set.length && !m.always) return { target: m.target, value: "(removed: nothing equipped)" };
    try {
      return { target: m.target, value: JSON.stringify(evaluateFormula(m.formula, { items: set, sheet, stat })) };
    } catch (e) {
      return { target: m.target, value: `Error: ${(e as Error).message}` };
    }
  });
}
