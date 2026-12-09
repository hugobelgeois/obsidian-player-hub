/**
 * Settings of older versions, carried over to this one. Before scripts, the plugin had built-in
 * modules (currencies, capacity, stats, equipment, inventory tabs, trade, bank, loot) and session
 * modes (town, bank, stashes): they become the kit's scripts, with a "config" library holding the
 * old values, and session switches.
 */
import { configScript, type ConfigValues } from "./kit/configScript";
import { DEFAULT_SWITCHES, PART_STARTERS } from "./kit";
import { defaultSettings, DEFAULT_LAYOUTS, type HubSettings, type LayoutPart, type TabLayout } from "./settings";

type ModuleId = "currencies" | "capacity" | "stats" | "equipment" | "categories" | "trade" | "bank" | "loot";
const ALL_MODULES: ModuleId[] = ["currencies", "capacity", "stats", "equipment", "categories", "trade", "bank", "loot"];

/** What older versions saved besides the current settings. */
interface Legacy {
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

/**
 * Starters of earlier versions, by hash: those that read `ctx.data` and ran `ctx.act`, then those
 * that used `ui.itemSheet` / `ui.moneySheet` and kept their CSS in the app.
 */
const OLD_STARTERS: Record<string, string[]> = {
  equipment: ["7a6cc2be", "efceeb2"],
  bag: ["f5b8a898", "e7c56d87"],
  places: ["b049d61b", "1c12cd24"],
};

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
 * Part code of the previous version: `ctx.data` (the inventory) and `ctx.act({ type, ... })` are now
 * `await ctx.get("inventory")` and `ctx.call(type, args)`; `ui.itemSheet` / `ui.moneySheet` are
 * defined with `ui.sheet`. An unchanged starter becomes the new one.
 */
export function upgradePart(p: LayoutPart): LayoutPart {
  if (!p.code) return p;
  // A starter that got the older sheets added is still a starter.
  const bare = p.code.startsWith(OLD_SHEETS) ? p.code.slice(OLD_SHEETS.length) : p.code;
  if (p.origin && OLD_STARTERS[p.origin]?.includes(codeHash(bare))) {
    const st = PART_STARTERS.find((x) => x.id === p.origin);
    if (st) return { ...p, code: st.code };
  }
  let code = p.code;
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
  return code === p.code ? p : { ...p, code };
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
    templates: s.templates ?? [],
    layouts: (s.layouts ?? structuredClone(DEFAULT_LAYOUTS)).map((l: TabLayout) => ({ id: l.id, name: l.name, parts: (l.parts ?? []).map(upgradePart) })),
    vaultAccess: s.vaultAccess ?? {},
    devices: s.devices ?? {},
    state: s.state ?? {},
  };
  for (const t of out.templates) for (const r of t.rules) if (r.display === "inside") r.display = "tab";

  if (s.scripts) {
    // This version.
    out.scripts = { libs: s.scripts.libs ?? [], actions: s.scripts.actions ?? [], blocks: s.scripts.blocks ?? [] };
    out.switches = s.switches ?? d.switches;
    out.session = { activePlayers: s.session?.activePlayers ?? [], values: s.session?.values ?? {} };
    return out;
  }

  // Built-in modules: the kit, configured with their values.
  const on = new Set(s.modules ?? ALL_MODULES);
  const config = out.scripts.libs.find((x) => x.id === "config");
  if (config) config.code = oldConfig(s);
  let switches = structuredClone(DEFAULT_SWITCHES);
  if (!on.has("trade")) {
    switches = switches.filter((x) => !["town", "merchants", "haggle"].includes(x.key));
    for (const x of switches) if (x.parent === "town") delete x.parent;
  }
  if (!on.has("bank")) switches = switches.filter((x) => x.key !== "bank");
  out.switches = switches;
  const old = (s.session ?? {}) as NonNullable<Legacy["session"]>;
  const modes = old.modes ?? [];
  out.session = {
    activePlayers: old.activePlayers ?? [],
    values: {},
  };
  const values: Record<string, unknown> = {
    town: modes.includes("town"),
    merchants: old.merchants ?? [],
    haggle: !!old.haggle,
    bank: modes.includes("bank"),
    stash: modes.includes("stash"),
    stashes: old.stashes ?? [],
  };
  // Only the switches kept (a module that was off has none).
  for (const sw of switches) if (sw.key in values) out.session.values[sw.key] = values[sw.key];
  out.state = { ...out.state, shops: old.shops ?? {}, haggled: old.haggled ?? {} };
  return out;
}
