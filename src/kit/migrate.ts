/**
 * The kit's part of carrying older settings over (src/migrate.ts runs these steps). Before scripts,
 * the plugin had built-in modules (currencies, capacity, stats, equipment, inventory tabs, trade,
 * bank, loot) and session modes (town, bank, stashes): they become the kit's scripts, with a
 * "config" library holding the old values; the session's modes become the values of the example
 * parts' DM switches. Unchanged example parts of earlier versions become the current examples.
 */
import { configScript, type ConfigValues } from "./configScript";
import { kitIds, textHash } from "./index";
import { DROP, examplePart, itemDrags, KIT_GLOBAL_CSS, kitBlockParts, type ItemFrom } from "./layouts";
import { allElements, langList, newId, type LayoutElement, type LayoutPart, type TabLayout } from "../layout/model";
import type { OldGlobalPart } from "../layout/globals";
import type { OldPart } from "../migrate";

/** Settings saved before `kitOffered`: they had every script of the kit but these. */
export const KIT_BEFORE_OFFERED = kitIds().filter((id) => id !== "link" && !id.startsWith("menu:"));

type ModuleId = "currencies" | "capacity" | "stats" | "equipment" | "categories" | "trade" | "bank" | "loot";
const ALL_MODULES: ModuleId[] = ["currencies", "capacity", "stats", "equipment", "categories", "trade", "bank", "loot"];

/** What the versions with built-in modules saved. */
export interface KitLegacy {
  rules?: Record<string, unknown> & { pages?: { type: string; headings: string[] }[] };
  modules?: ModuleId[];
  objectFolder?: string;
  equipment?: ConfigValues["EQUIPMENT"];
  categoryTabs?: ConfigValues["CATEGORY_TABS"];
  session?: {
    modes?: string[];
    merchants?: string[];
    stashes?: string[];
    shops?: Record<string, unknown>;
    haggle?: boolean;
    haggled?: Record<string, boolean>;
  };
}

/** A script without its comments, blank lines and indents. */
export function bareCode(code: string): string {
  return code
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//"))
    .join("\n");
}

/** Hash of a part's code without its comments (to know a starter nobody changed). */
export function codeHash(code: string): string {
  return textHash(bareCode(code));
}

/**
 * Script starters of earlier versions, by hash: those that read `ctx.data` and ran `ctx.act`, those
 * that used `ui.itemSheet` / `ui.moneySheet`, then those that brought their own CSS. Unchanged,
 * they become the visual example parts.
 */
const OLD_STARTERS: Record<string, string[]> = {
  text: ["19ba622d"],
  equipment: ["7a6cc2be", "efceeb2", "e2f07057"],
  bag: ["f5b8a898", "e7c56d87", "d2ca6823"],
  places: ["b049d61b", "1c12cd24", "3a8a514e"],
};

/** The visual "Bank, stashes and shops" example part (elements, setup, CSS), by hash: now split in three. */
const VISUAL_PLACES = ["f2d13585"];
/** What the places examples of earlier versions are now: one part, a tab each. */
const PLACES_SPLIT = ["places"];
/** The places examples of version 2, one part each. */
const OLD_PLACE_PARTS = ["bank", "stashes", "shops"];

/** `ui.itemSheet` and `ui.moneySheet` of an earlier version, made with `ui.sheet`, for parts that still use them. */
const OLD_SHEETS = `// Sheets of an earlier version (items, coins), now made with ui.sheet.
Object.assign(ctx.ui, {
  itemSheet(o) {
    const it = o.item, max = o.maxQty ?? it.qty ?? 1, acts = o.actions || [];
    return ctx.ui.sheet({
      title: it.name, text: o.subtitle, page: o.note, pageFields: ["Quantity", "Value"],
      fields: [["Quantity", it.qty], ["Category", it.category], ["Rarity", it.rarity], ["Value", it.value], ...Object.entries(it.details || {})],
      inputs: max > 1 && acts.some((a) => a.withQty) ? [{ key: "qty", label: "Quantity (max " + max + ")", min: 1, max, value: 1, stepper: true }] : [],
      actions: acts.map((a) => ({ label: a.label, cta: a.cta, run: (v) => a.run(v.qty || 1) })),
    });
  },
  moneySheet(o) {
    const cur = o.currencies || [], amount = (v) => cur.filter((c) => v[c] > 0).map((c) => v[c] + " " + c).join(" ");
    return ctx.ui.sheet({
      title: o.title, text: "Available: " + o.available, inputs: cur.map((c) => ({ key: c, min: 0 })), notes: o.targets.map((t) => t.note),
      actions: o.targets.map((t) => ({ label: t.label, cta: true, ready: amount, run: (v) => t.run(amount(v)) })),
    });
  },
});
`;

/** `ctx.data` was the player's inventory, on their own note only. */
const DATA_LINE = 'const data = ctx.editable ? await ctx.get("inventory") : null;';

/** A visual part that is an unchanged example of an earlier version: the current example parts (null: anything else). */
export function upgradeKitPart(part: LayoutPart): LayoutPart[] | null {
  // The visual "Bank, stashes and shops" example, unchanged: now one part, a tab each with its DM switch.
  if (part.origin === "places" && VISUAL_PLACES.includes(codeHash(JSON.stringify({ e: part.elements, s: part.setup, c: part.css })))) return PLACES_SPLIT.map((id) => examplePart(id)!);
  return null;
}

/** A script part that is an unchanged starter of an earlier version: the example parts it is now (null: anything else). */
export function upgradeOldStarter(old: OldPart): LayoutPart[] | null {
  if (old.file) return null;
  const bare = (old.code ?? "").startsWith(OLD_SHEETS) ? old.code.slice(OLD_SHEETS.length) : (old.code ?? "");
  // A starter that got the older sheets added is still a starter; so is any "show the text" part.
  const hash = codeHash(bare);
  const origin = old.origin && OLD_STARTERS[old.origin]?.includes(hash) ? old.origin : hash === codeHash("ctx.ui.text(ctx.el);") ? "text" : null;
  if (!origin) return null;
  if (origin === "places") return PLACES_SPLIT.map((id) => examplePart(id)!);
  const ex = examplePart(origin);
  return ex ? [ex] : null;
}

/**
 * Script code of an earlier version brought up to date: `ctx.data` (the inventory) and
 * `ctx.act({ type, ... })` are now `await ctx.get("inventory")` and `ctx.call(type, args)`;
 * `ui.itemSheet` / `ui.moneySheet` are defined with `ui.sheet`.
 */
export function upgradeCode(src: string): string {
  let code = src;
  if (/\bctx\.act\b|\bctx\.data\b|\{[^}]*\bdata\b[^}]*\}\s*=\s*ctx\b/.test(code)) {
    code = code
      .replace(/^(\s*const\s*\{)([^}]*)\}\s*=\s*ctx\s*;/m, (m, head: string, names: string) => {
        const list = names.split(",").map((x) => x.trim()).filter(Boolean);
        if (!list.includes("data")) return m;
        return `${head} ${list.filter((x) => x !== "data").join(", ")} } = ctx;\n${DATA_LINE}`;
      })
      .replace(/\bctx\.data\b/g, "data")
      .replace(/\bctx\.act\(/g, "act(");
    if (!code.includes(DATA_LINE) && /\bdata\b/.test(code)) code = `${DATA_LINE}\n${code}`;
    if (/\bact\(/.test(code))
      code = `// Older actions: { type, ...args } runs the action named by type ("money" is now "pay").\nconst act = ({ type, ...args }) => ctx.call(type === "money" ? "pay" : type, args);\n${code}`;
  }
  if (/\.(itemSheet|moneySheet)\(/.test(code) && !code.includes(OLD_SHEETS)) code = OLD_SHEETS + code;
  return code;
}

/** The "config" library from the rules and modules of a version with built-in modules. */
export function oldConfig(old: KitLegacy): string {
  const on = new Set(old.modules ?? ALL_MODULES);
  const r = { ...(old.rules ?? {}) };
  const pages = r.pages ?? [];
  delete r.pages;
  const rules: Record<string, unknown> = {};
  // A module that was off gets neutral rules (its section left out: the defaults).
  if (on.has("currencies") && Array.isArray(r.currencies)) rules.currencies = (r.currencies as { id?: unknown }[]).filter((c) => String(c.id ?? "").trim());
  for (const k of ["capacity", "stats", "trade", "bank", "loot"] as const) if (on.has(k) && r[k] !== undefined) rules[k] = r[k];
  const headings = (type: string, fallback: string) => {
    const page = pages.find((p) => p.type === type);
    const list = page ? page.headings.filter((h) => h !== "") : [];
    return list.length ? list : [fallback];
  };
  const eq = old.equipment ?? { typeField: "category", itemBlock: "statblock", sheetBlock: "statblock", slots: [], types: [], mappings: [] };
  return configScript({
    RULES: rules,
    OBJECT_FOLDER: old.objectFolder ?? "Object",
    HEADINGS: { inventory: headings("inventory", "Inventory"), bank: headings("bank", "Bank") },
    EQUIPMENT: on.has("equipment") ? eq : { ...eq, slots: [], types: [], mappings: [] },
    CATEGORY_TABS: on.has("categories") ? (old.categoryTabs ?? []) : [],
  });
}

/** The session of a version with built-in modules: the values of the example parts' switches (Shops, Bank, Stashes) and the scripts' state. */
export function oldSession(s: KitLegacy): { values: Record<string, unknown>; state: Record<string, unknown> } {
  const on = new Set(s.modules ?? ALL_MODULES);
  const old = s.session ?? {};
  const modes = old.modes ?? [];
  // A module that was off stays off.
  return {
    values: {
      town: on.has("trade") && modes.includes("town"),
      merchants: old.merchants ?? [],
      haggle: on.has("trade") && !!old.haggle,
      bank: on.has("bank") && modes.includes("bank"),
      stash: modes.includes("stash"),
      stashes: old.stashes ?? [],
    },
    state: { shops: old.shops ?? {}, haggled: old.haggled ?? {} },
  };
}

/** Lines of the example parts' CSS of earlier versions now in the global CSS (KIT_GLOBAL_CSS). */
const OLD_SHARED_CSS = new Set([
  ".ph-itembtn { padding: 11px 4px; gap: 10px; flex-wrap: nowrap; }",
  ".ph-qty { min-width: 2.2em; text-align: right; font-variant-numeric: tabular-nums; color: var(--text-muted); }",
  ".ph-name { flex: 1; gap: 0; flex-wrap: nowrap; }",
  ".ph-type-icon { display: inline-flex; vertical-align: -2px; margin-right: 6px; color: var(--text-muted); }",
  ".ph-type-icon svg { width: 16px; height: 16px; }",
  ".ph-summary { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 0.9em; color: var(--text-accent); }",
  ".ph-price { font-variant-numeric: tabular-nums; white-space: nowrap; }",
]);
/** The equipment example's summary, now an override of the global one. */
const OLD_SLOT_SUMMARY = ".ph-summary { white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 12px; color: var(--text-accent); }";
/** Styles of the global CSS: a layout using one needs it. */
const KIT_CLASSES = /\bph-(itembtn|qty|name|type-icon|summary|price)\b/;

/** Layouts v1: a part's CSS loses the item styles now in the global CSS. True when the part uses one of them. */
export function upgradeKitCss(p: LayoutPart): boolean {
  if (p.css) {
    const lines = p.css.split(/\r?\n/);
    const kept = lines.filter((line) => !OLD_SHARED_CSS.has(line.trim())).map((line) => (line.trim() === OLD_SLOT_SUMMARY ? ".ph-slot .ph-summary { margin-left: 0; font-size: 12px; }" : line));
    if (kept.length !== lines.length) p.css = kept.join("\n").trim() || undefined;
  }
  for (const e of allElements(p.elements) as Iterable<LayoutElement>) if (KIT_CLASSES.test(e.style ?? "")) return true;
  return false;
}

/** The global CSS with the kit's item styles in front (unless it has them). */
export function withKitCss(css: string): string {
  if (css.includes("ph-itembtn")) return css;
  return css.trim() ? `${KIT_GLOBAL_CSS}\n${css}` : KIT_GLOBAL_CSS;
}

/** The inventory examples' drag and drop scripts before drag actions (comments left out). */
const OLD_DRAGS: Record<string, ItemFrom> = {
  'ctx.drag({ from: "bag", item: ctx.item }, ctx.item.name);': "bag",
  'ctx.drag({ from: "slot", item: ctx.item, slot: ctx.parent.id }, ctx.item.name);': "slot",
  'const place = ctx.parent;\nctx.drag({ from: "place", item: ctx.item, toBag: () => ctx.part.toBag(place, ctx.item) }, ctx.item.name);': "place",
};
const OLD_DROPS: Record<string, "bag" | "slots" | "places"> = {
  "ctx.drop({ accept: ctx.part.accepts, drop: ctx.part.dropped });": "bag",
  "const slot = ctx.item;\nctx.drop({ accept: (src) => ctx.part.accepts(slot, src), drop: (src) => ctx.part.dropped(slot, src) });": "slots",
  "const place = ctx.item;\nctx.drop({ accept: (src) => ctx.part.accepts(place, src), drop: (src) => ctx.part.dropped(place, src) });": "places",
};

/**
 * The inventory examples' drags (ctx.drag) of one tab's layout as drag actions onto that layout's
 * drop places (the elements with the examples' ctx.drop scripts). Those drop scripts go once no
 * ctx.drag is left in the layout.
 */
export function upgradeDrags(parts: LayoutPart[]) {
  const all = parts.flatMap((p) => [...allElements(p.elements)]);
  const to = { bag: [] as string[], slots: [] as string[], places: [] as string[] };
  const drops: LayoutElement[] = [];
  for (const e of all) {
    const kind = e.script ? OLD_DROPS[bareCode(e.script)] : undefined;
    if (!kind) continue;
    to[kind].push(e.id);
    drops.push(e);
  }
  for (const e of all) {
    const from = e.script ? OLD_DRAGS[bareCode(e.script)] : undefined;
    if (!from) continue;
    e.actions = [...(e.actions ?? []), ...itemDrags(from, () => newId(), to)];
    e.script = undefined;
  }
  if (!all.some((e) => e.script?.includes("ctx.drag("))) for (const e of drops) e.script = undefined;
}

/**
 * The Bank, Stashes and Shops parts of a tab as one "Bank, stashes and shops" part (a tab each,
 * the same DM switches), where the first of them was; made global. Drags aiming at their drop
 * places aim at the new ones; the new part's items drag onto the bag the old ones dragged onto.
 */
export function upgradePlaces(layout: TabLayout, globals: OldGlobalPart[]) {
  const old = layout.parts.filter((p: OldGlobalPart) => OLD_PLACE_PARTS.includes(p.origin ?? "") && !p.global);
  if (!old.length) return;
  const placeIds = new Map<string, string>();
  const bag = new Set<string>();
  for (const p of old) {
    for (const e of allElements(p.elements)) {
      // The lists of places (part.of(…)): each place's group is where items are dropped.
      if (e.type === "list" && /\bpart\.of\(/.test(e.path ?? "")) for (const g of e.children ?? []) placeIds.set(g.id, `${p.origin}-place`);
      for (const a of e.actions ?? []) if (a.trigger === "drag" && a.fn === "toBag") a.dropOn?.forEach((id) => bag.add(id));
    }
  }
  const part = examplePart("places")!;
  if (bag.size) for (const e of allElements(part.elements)) for (const a of e.actions ?? []) if (a.dropOn?.includes(DROP.bag)) a.dropOn = [...bag];
  const at = layout.parts.indexOf(old[0]);
  const rest = layout.parts.filter((p) => !old.includes(p));
  rest.splice(Math.min(at, rest.length), 0, part);
  layout.parts.splice(0, layout.parts.length, ...rest);
  for (const p of layout.parts) for (const e of allElements(p.elements)) for (const a of e.actions ?? []) if (a.dropOn) a.dropOn = [...new Set(a.dropOn.map((id) => placeIds.get(id) ?? id))];
  part.name = "Bank, stashes and shops";
  (part as OldGlobalPart).global = part.id;
  globals.push(part);
}

/** The kit's block view scripts, which its global block parts replace (layouts v4). */
export const OLD_BLOCK_VIEWS = ["container", "merchant", "loot"];

/** Adds the kit's global parts drawing code blocks, unless a global part already draws those languages. */
export function addBlockParts(globals: OldGlobalPart[]) {
  const taken = new Set(globals.flatMap((g) => langList(g.vaultBlocks)));
  const ids = new Set(globals.map((g) => g.global));
  for (const p of kitBlockParts()) {
    const langs = langList(p.vaultBlocks);
    if (ids.has(p.global) || langs.some((l) => taken.has(l))) continue;
    globals.push(p);
    ids.add(p.global);
    langs.forEach((l) => taken.add(l));
  }
}
