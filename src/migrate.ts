/**
 * Settings of older versions, carried over to this one. Before scripts, the plugin had built-in
 * modules (currencies, capacity, stats, equipment, inventory tabs, trade, bank, loot) and session
 * modes (town, bank, stashes): they become the kit's scripts, with a "config" library holding the
 * old values; the session's modes become the values of the example parts' DM switches.
 */
import { configScript, type ConfigValues } from "./kit/configScript";
import { kitIds, kitScripts, textHash, updateKitScripts } from "./kit";
import { DROP, examplePart, itemDrags, KIT_GLOBAL_CSS, kitBlockParts, type ItemFrom } from "./kit/layouts";
import { allElements, langList, newElement, newId, type ElementAction, type LayoutElement, type LayoutPart, type TabLayout } from "./layout/model";
import { defaultSettings, LAYOUTS_VERSION, newPlayerTemplate, SCRIPT_KINDS, tabLayouts as layoutsOf, type HubSettings } from "./settings";
import { elementLists, linkGlobalElements, partAsElement, type OldGlobalPart } from "./layout/globals";

/** Settings saved before `kitOffered`: they had every script of the kit but these. */
const KIT_BEFORE_OFFERED = kitIds().filter((id) => id !== "link");

type ModuleId = "currencies" | "capacity" | "stats" | "equipment" | "categories" | "trade" | "bank" | "loot";
const ALL_MODULES: ModuleId[] = ["currencies", "capacity", "stats", "equipment", "categories", "trade", "bank", "loot"];

/** What older versions saved besides the current settings. */
interface Legacy {
  /** The characters' folder (now the player page's folder). */
  playersFolder?: string;
  includeSubfolders?: boolean;
  /** Layouts v4 and before: parts shared by tabs (now global elements). */
  globalParts?: OldGlobalPart[];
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

/** A script without its comments, blank lines and indents. */
function bareCode(code: string): string {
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

/**
 * An element script's `ctx.tap(() => ctx.part.fn(args));` as a tap action calling the part's
 * function (null when the line is anything else, or uses names an action can't give).
 */
export function tapAction(script: string): { action: ElementAction; script: string | undefined } | null {
  const m = /^[ \t]*ctx\.tap\(\(\)\s*=>\s*ctx\.part\.(\w+)\(([^;()]*)\)\);?[ \t]*$/m.exec(script);
  if (!m) return null;
  // Names a script took from ctx (const place = ctx.parent;) are the action's names too.
  const local = new Map<string, string>();
  for (const d of script.matchAll(/\bconst\s+(\w+)\s*=\s*ctx\.(item|parent|index|value)\s*;/g)) local.set(d[1], d[2]);
  const args: string[] = [];
  for (const raw of m[2].split(",").map((x) => x.trim()).filter(Boolean)) {
    const a = raw.replace(/\bctx\.(item|parent|index|value)\b/g, "$1").replace(/^(\w+)/, (w) => local.get(w) ?? w);
    if (/\bctx\b/.test(a) || !/^(item|parent|index|value)\b/.test(a)) return null;
    args.push(a);
  }
  let rest = script.slice(0, m.index) + script.slice(m.index + m[0].length).replace(/^\r?\n/, "");
  rest = rest.replace(/^(\s*\/\/ )Tap: [^.]*\. (Hold: )/m, "$1$2");
  for (const [name] of local) if (!new RegExp(`\\b${name}\\b`).test(rest.replace(new RegExp(`const\\s+${name}\\s*=`), ""))) rest = rest.replace(new RegExp(`^[ \\t]*const\\s+${name}\\s*=[^;]*;\\r?\\n?`, "m"), "");
  const action: ElementAction = { id: newId(), trigger: "tap", effect: "part", fn: m[1] };
  if (args.length) action.args = args.length === 1 ? args[0] : `[${args.join(", ")}]`;
  const left = rest.replace(/^\s*\/\/.*$/gm, "").trim() ? rest.trim() : undefined;
  return { action, script: left };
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
  for (const p of kitBlockParts()) {
    const taken = new Set(globals.flatMap((g) => langList(g.vaultBlocks)));
    if (globals.some((g) => g.global === p.global) || langList(p.vaultBlocks).some((l) => taken.has(l))) continue;
    globals.push(p);
  }
}

/** Tabs holding an older global part get the global object itself (unknown ones become local). */
function linkOldParts(layouts: TabLayout[], globals: OldGlobalPart[]) {
  for (const l of layouts)
    l.parts.forEach((p: OldGlobalPart, i) => {
      if (!p.global) return;
      const g = globals.find((x) => x.global === p.global);
      if (g) l.parts[i] = g;
      else delete p.global;
    });
}

/**
 * 5: parts are never global. Each global part becomes a global element (a group of its elements);
 * each tab holding it gets a part of its own (its data, setup and CSS) holding that element. One
 * drawing code blocks in notes reads the block drawn; its CSS goes to the global CSS.
 */
export function upgradeGlobalParts(out: HubSettings, tabLayouts: TabLayout[], globals: OldGlobalPart[]) {
  const taken = new Set(out.globalElements.map((e) => e.global));
  for (const g of globals) {
    let id = g.vaultBlocks?.trim() ? g.global || g.id : `${g.id}-el`;
    while (taken.has(id)) id = `${id}-${newId().slice(0, 3)}`;
    taken.add(id);
    const e = partAsElement(g, id);
    let first = true;
    for (const l of tabLayouts)
      l.parts.forEach((p, i) => {
        if (p !== g) return;
        const { global: _, vaultBlocks: __, elements: ___, ...rest } = g;
        l.parts[i] = { ...structuredClone(rest), id: first ? g.id : newId(), elements: [e] };
        first = false;
      });
    if (g.vaultBlocks?.trim() && g.css?.trim() && !out.globalCss.includes(g.css.trim())) out.globalCss = `${out.globalCss.trim()}\n${g.css.trim()}`.trim();
    out.globalElements.push(e);
  }
  globals.length = 0;
}

/**
 * Layouts of an earlier version brought up to date, once (`layoutsVersion`): taps of element
 * scripts become actions; the example parts' shared item styles leave their CSS for the global
 * CSS, which gets them if a layout uses them.
 */
export function upgradeLayouts(out: HubSettings, from: number, globals: OldGlobalPart[] = []) {
  if (from >= LAYOUTS_VERSION) return;
  // Every tab's layout, and the older global parts (the same objects when tabs hold them).
  const tabLayouts = layoutsOf(out);
  const layouts: TabLayout[] = [...tabLayouts, { parts: globals }];
  let usesKit = false;
  // 1: taps and the global CSS.
  for (const l of from < 1 ? layouts : [])
    for (const p of l.parts) {
      if (p.css) {
        const lines = p.css.split(/\r?\n/);
        const kept = lines.filter((line) => !OLD_SHARED_CSS.has(line.trim())).map((line) => (line.trim() === OLD_SLOT_SUMMARY ? ".ph-slot .ph-summary { margin-left: 0; font-size: 12px; }" : line));
        if (kept.length !== lines.length) p.css = kept.join("\n").trim() || undefined;
      }
      for (const e of allElements(p.elements) as Iterable<LayoutElement>) {
        if (KIT_CLASSES.test(e.style ?? "")) usesKit = true;
        for (let conv = e.script ? tapAction(e.script) : null; conv; conv = e.script ? tapAction(e.script) : null) {
          e.actions = [...(e.actions ?? []), conv.action];
          e.script = conv.script;
        }
      }
    }
  // 2: drags.
  if (from < 2) for (const l of layouts) upgradeDrags(l.parts);
  // 3: places in one part (tabs' layouts only: not the global parts list).
  if (from < 3) for (const l of layouts.slice(0, -1)) upgradePlaces(l, globals);
  // 4: the kit's code blocks are drawn by global parts (its block view scripts go: see loadSettings).
  if (from < 4) addBlockParts(globals);
  // 5: global parts became global elements.
  if (from < 5) upgradeGlobalParts(out, tabLayouts, globals);
  if (usesKit && !out.globalCss.includes("ph-itembtn")) out.globalCss = out.globalCss.trim() ? `${KIT_GLOBAL_CSS}\n${out.globalCss}` : KIT_GLOBAL_CSS;
}

/** Settings as saved (any version) -> settings of this version. */
export function loadSettings(saved: unknown): HubSettings {
  const d = defaultSettings();
  if (!saved || typeof saved !== "object") return d;
  const s = saved as Partial<HubSettings> & Legacy;
  const out: HubSettings = {
    ...d,
    ignoreNames: s.ignoreNames ?? d.ignoreNames,
    logPath: s.logPath ?? d.logPath,
    port: s.port ?? d.port,
    autoStartServer: s.autoStartServer ?? d.autoStartServer,
    sessionTabOnStart: s.sessionTabOnStart ?? d.sessionTabOnStart,
    diceInText: s.diceInText ?? d.diceInText,
    language: s.language ?? d.language,
    globalCss: s.globalCss ?? "",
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
  // The characters' folder was a setting of its own: it is the player page's folder.
  const player = out.templates.find((t) => t.player) ?? out.templates.find((t) => t.visibility === "own");
  if (player) {
    player.player = true;
    if (!player.folder && s.playersFolder) {
      player.folder = s.playersFolder;
      player.subfolders = !!s.includeSubfolders;
    }
  } else if (s.playersFolder) {
    const t = newPlayerTemplate(s.playersFolder);
    t.subfolders = !!s.includeSubfolders;
    out.templates.unshift(t);
  }

  // Tabs holding an older global part get the global object itself (it becomes a global element below).
  const globalParts = (s.globalParts ?? []).filter((p) => p && p.global);
  const tabLayouts = layoutsOf(out);
  linkOldParts(tabLayouts, globalParts);
  // And places holding a global element (global ones inside global ones too).
  out.globalElements = (s.globalElements ?? []).filter((e) => e && e.global);
  linkGlobalElements([out.globalElements, ...elementLists([...tabLayouts, { parts: globalParts }])], out.globalElements);
  upgradeLayouts(out, s.layoutsVersion ?? 0, globalParts);
  // (Settings saved by a newer version that still had global parts: none are left.)
  if (globalParts.length) upgradeGlobalParts(out, tabLayouts, globalParts);
  out.layoutsVersion = LAYOUTS_VERSION;

  if (s.scripts) {
    // This version.
    out.scripts = { libs: s.scripts.libs ?? [], actions: s.scripts.actions ?? [], blocks: s.scripts.blocks ?? [] };
    // Layouts v4: the kit's block views became global parts (Settings → Parts); custom ones stay.
    if ((s.layoutsVersion ?? 0) < 4) out.scripts.blocks = out.scripts.blocks.filter((b) => !OLD_BLOCK_VIEWS.includes(b.origin ?? ""));
    // Scripts the kit gained since these settings were saved are added, once (deleting one keeps it gone).
    const offered = new Set(s.kitOffered ?? KIT_BEFORE_OFFERED);
    const kit = kitScripts();
    for (const kind of SCRIPT_KINDS)
      for (const def of kit[kind])
        if (!offered.has(def.id) && !out.scripts[kind].some((x) => x.id === def.id || x.name === def.name)) out.scripts[kind].push(def);
    out.kitOffered = kitIds();
    // Kit scripts the DM never changed follow the kit.
    updateKitScripts(out.scripts, s.kitCode);
    // (Older versions also kept ticked "active players": the characters linked to a device are now.)
    out.session = { values: s.session?.values ?? {} };
    return out;
  }

  // Built-in modules: the kit, configured with their values.
  const on = new Set(s.modules ?? ALL_MODULES);
  const config = out.scripts.libs.find((x) => x.id === "config");
  if (config) config.code = oldConfig(s);
  const old = (s.session ?? {}) as NonNullable<Legacy["session"]>;
  const modes = old.modes ?? [];
  out.session = { values: {} };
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
