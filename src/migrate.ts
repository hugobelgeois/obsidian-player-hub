/**
 * Settings of older versions, carried over to this one. Before scripts, the plugin had built-in
 * modules (currencies, capacity, stats, equipment, inventory tabs, trade, bank, loot) and session
 * modes (town, bank, stashes): they become the kit's scripts, with a "config" library holding the
 * old values; the session's modes become the values of the example parts' DM switches.
 */
import { configScript, type ConfigValues } from "./kit/configScript";
import { kitIds, kitScripts } from "./kit";

/** Settings saved before `kitOffered`: they had every script of the kit but these. */
const KIT_BEFORE_OFFERED = kitIds().filter((id) => id !== "link");
import { examplePart } from "./kit/layouts";
import { newElement, newId, type LayoutPart, type TabLayout } from "./layout/model";
import { defaultSettings, type HubSettings } from "./settings";

type ModuleId = "currencies" | "capacity" | "stats" | "equipment" | "categories" | "trade" | "bank" | "loot";
const ALL_MODULES: ModuleId[] = ["currencies", "capacity", "stats", "equipment", "categories", "trade", "bank", "loot"];

/** What older versions saved besides the current settings. */
interface Legacy {
  /** Layouts shared by the tabs (rules named them by id). */
  layouts?: { id: string; name?: string; parts?: OldPart[] }[];
  rules?: Record<string, unknown> & { pages?: { type: string; headings: string[] }[] };
  modules?: ModuleId[];
  objectFolder?: string;
  equipment?: ConfigValues["EQUIPMENT"];
  categoryTabs?: ConfigValues["CATEGORY_TABS"];
  session?: {
    activePlayers?: string[];
    modes?: string[];
    merchants?: string[];
    stashes?: string[];
    shops?: Record<string, unknown>;
    haggle?: boolean;
    haggled?: Record<string, boolean>;
    values?: Record<string, unknown>;
  };
}

/** Hash of a part's code without its comments (to know a starter nobody changed). */
export function codeHash(code: string): string {
  const s = code
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("//"))
    .join("\n");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

/** A part of the versions where a part was one script. */
export interface OldPart {
  id: string;
  name: string;
  code: string;
  file?: string;
  origin?: string;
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
const PLACES_SPLIT = ["bank", "stashes", "shops"];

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

/**
 * A part of an earlier version as a visual part. An unchanged example becomes the visual example;
 * any other script becomes a part with one Script element, its code brought up to date:
 * `ctx.data` (the inventory) and `ctx.act({ type, ... })` are now `await ctx.get("inventory")` and
 * `ctx.call(type, args)`; `ui.itemSheet` / `ui.moneySheet` are defined with `ui.sheet`.
 */
export function upgradePart(p: LayoutPart | OldPart): LayoutPart[] {
  if ("elements" in p && Array.isArray(p.elements)) {
    const part = p as LayoutPart;
    // "The statblock in the tab" is now a code block of any language.
    if ((part.source as string) === "statblock") {
      part.source = "block";
      part.block ??= "statblock";
    }
    // The visual "Bank, stashes and shops" example, unchanged: now three parts, each with its DM switch.
    if (part.origin === "places" && VISUAL_PLACES.includes(codeHash(JSON.stringify({ e: part.elements, s: part.setup, c: part.css })))) return PLACES_SPLIT.map((id) => examplePart(id)!);
    return [part];
  }
  const old = p as OldPart;
  const bare = (old.code ?? "").startsWith(OLD_SHEETS) ? old.code.slice(OLD_SHEETS.length) : (old.code ?? "");
  // A starter that got the older sheets added is still a starter; so is any "show the text" part.
  const hash = codeHash(bare);
  const origin = old.origin && OLD_STARTERS[old.origin]?.includes(hash) ? old.origin : hash === codeHash("ctx.ui.text(ctx.el);") ? "text" : null;
  if (!old.file && origin) {
    if (origin === "places") return PLACES_SPLIT.map((id) => examplePart(id)!);
    const ex = examplePart(origin);
    if (ex) return [ex];
  }
  return [{ id: old.id || newId(), name: old.name || "Script", source: "none", elements: [newElement("script", { script: upgradeCode(old.code ?? ""), file: old.file })] }];
}

/** Script code of an earlier version brought up to date (see upgradePart). */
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

/** A rule's layout: from the shared layouts of an earlier version (by id), or its own. */
function ruleLayout(layout: unknown, shared: Legacy["layouts"]): TabLayout | undefined {
  if (typeof layout === "string") {
    const l = shared?.find((x) => x.id === layout);
    return l ? { parts: (l.parts ?? []).flatMap(upgradePart) } : undefined;
  }
  if (layout && typeof layout === "object" && Array.isArray((layout as TabLayout).parts)) return { parts: (layout as TabLayout).parts.flatMap(upgradePart) };
  return undefined;
}

/** The "config" library from the rules and modules of a version with built-in modules. */
function oldConfig(old: Legacy): string {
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

/** Settings as saved (any version) -> settings of this version. */
export function loadSettings(saved: unknown): HubSettings {
  const d = defaultSettings();
  if (!saved || typeof saved !== "object") return d;
  const s = saved as Partial<HubSettings> & Legacy;
  const out: HubSettings = {
    ...d,
    playersFolder: s.playersFolder ?? d.playersFolder,
    includeSubfolders: s.includeSubfolders ?? d.includeSubfolders,
    ignoreNames: s.ignoreNames ?? d.ignoreNames,
    logPath: s.logPath ?? d.logPath,
    port: s.port ?? d.port,
    autoStartServer: s.autoStartServer ?? d.autoStartServer,
    sessionTabOnStart: s.sessionTabOnStart ?? d.sessionTabOnStart,
    diceInText: s.diceInText ?? d.diceInText,
    globalCss: s.globalCss ?? d.globalCss,
    developer: s.developer ?? d.developer,
    templates: s.templates ?? [],
    vaultAccess: s.vaultAccess ?? {},
    devices: s.devices ?? {},
    state: s.state ?? {},
  };
  // Each tab owns its layout (it named a shared one), tabs have no label of their own.
  for (const t of out.templates)
    for (const r of t.rules as (HubSettings["templates"][number]["rules"][number] & { label?: string })[]) {
      if (r.display === "inside") r.display = "tab";
      delete r.label;
      const layout = ruleLayout(r.layout, s.layouts);
      if (layout) r.layout = layout;
      else delete r.layout;
    }

  if (s.scripts) {
    // This version.
    out.scripts = { libs: s.scripts.libs ?? [], actions: s.scripts.actions ?? [], blocks: s.scripts.blocks ?? [] };
    // Scripts the kit gained since these settings were saved are added, once (deleting one keeps it gone).
    const offered = new Set(s.kitOffered ?? KIT_BEFORE_OFFERED);
    const kit = kitScripts();
    for (const kind of ["libs", "actions", "blocks"] as const)
      for (const def of kit[kind])
        if (!offered.has(def.id) && !out.scripts[kind].some((x) => x.id === def.id || x.name === def.name)) out.scripts[kind].push(def);
    out.kitOffered = kitIds();
    out.session = { activePlayers: s.session?.activePlayers ?? [], values: s.session?.values ?? {} };
    return out;
  }

  // Built-in modules: the kit, configured with their values.
  const on = new Set(s.modules ?? ALL_MODULES);
  const config = out.scripts.libs.find((x) => x.id === "config");
  if (config) config.code = oldConfig(s);
  const old = (s.session ?? {}) as NonNullable<Legacy["session"]>;
  const modes = old.modes ?? [];
  out.session = {
    activePlayers: old.activePlayers ?? [],
    values: {},
  };
  // The switches of the example parts (Shops, Bank, Stashes); a module that was off stays off.
  out.session.values = {
    town: on.has("trade") && modes.includes("town"),
    merchants: old.merchants ?? [],
    haggle: on.has("trade") && !!old.haggle,
    bank: on.has("bank") && modes.includes("bank"),
    stash: modes.includes("stash"),
    stashes: old.stashes ?? [],
  };
  out.state = { ...out.state, shops: old.shops ?? {}, haggled: old.haggled ?? {} };
  return out;
}
