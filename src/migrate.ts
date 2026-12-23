/**
 * Settings of older versions, carried over to this one: the plugin's own changes (shared layouts,
 * script parts, global parts, element taps). What concerns the kit (built-in modules, its example
 * parts of earlier versions, its drags and places) is in src/kit/migrate.ts.
 */
import { kitIds, kitScripts, updateKitScripts } from "./kit";
import { kitMenus, menuOfferId } from "./kit/menus";
import {
  addBlockParts, KIT_BEFORE_OFFERED, oldConfig, oldSession, OLD_BLOCK_VIEWS, upgradeCode, upgradeDrags, upgradeKitCss, upgradeKitPart, upgradeOldStarter, upgradePlaces, withKitCss, type KitLegacy,
} from "./kit/migrate";
import { allElements, newElement, newId, type ElementAction, type LayoutElement, type LayoutPart, type TabLayout } from "./layout/model";
import { defaultSettings, LAYOUTS_VERSION, newPlayerTemplate, SCRIPT_KINDS, tabLayouts as layoutsOf, type HubSettings } from "./settings";
import { elementLists, linkGlobalElements, partAsElement, type OldGlobalPart } from "./layout/globals";

export { codeHash } from "./kit/migrate";
export { upgradeCode, upgradeDrags, upgradePlaces } from "./kit/migrate";

/** What older versions saved besides the current settings. */
interface Legacy extends KitLegacy {
  /** The characters' folder (now the player page's folder). */
  playersFolder?: string;
  includeSubfolders?: boolean;
  /** Layouts v4 and before: parts shared by tabs (now global elements). */
  globalParts?: OldGlobalPart[];
  /** Layouts shared by the tabs (rules named them by id). */
  layouts?: { id: string; name?: string; parts?: OldPart[] }[];
  session?: KitLegacy["session"] & { activePlayers?: string[]; values?: Record<string, unknown> };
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
 * A part of an earlier version as a visual part. An unchanged example becomes the visual example;
 * any other script becomes a part with one Script element, its code brought up to date (upgradeCode).
 */
export function upgradePart(p: LayoutPart | OldPart): LayoutPart[] {
  if ("elements" in p && Array.isArray(p.elements)) {
    const part = p as LayoutPart;
    // "The statblock in the tab" is now a code block of any language.
    if ((part.source as string) === "statblock") {
      part.source = "block";
      part.block ??= "statblock";
    }
    return upgradeKitPart(part) ?? [part];
  }
  const old = p as OldPart;
  return upgradeOldStarter(old) ?? [{ id: old.id || newId(), name: old.name || "Script", source: "none", elements: [newElement("script", { script: upgradeCode(old.code ?? ""), file: old.file })] }];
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

/** Tabs holding an older global part get the global object itself (unknown ones become local). */
function linkOldParts(layouts: TabLayout[], globals: OldGlobalPart[]) {
  const byId = new Map<string | undefined, OldGlobalPart>();
  for (const g of globals) if (!byId.has(g.global)) byId.set(g.global, g);
  for (const l of layouts)
    l.parts.forEach((p: OldGlobalPart, i) => {
      if (!p.global) return;
      const g = byId.get(p.global);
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
      if (upgradeKitCss(p)) usesKit = true;
      for (const e of allElements(p.elements) as Iterable<LayoutElement>) {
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
  if (usesKit) out.globalCss = withKitCss(out.globalCss);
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
  out.menus = (s.menus ?? []).filter((m) => m && m.id).map((m) => ({ ...m, elements: Array.isArray(m.elements) ? m.elements : [] }));
  // Menus the kit gained since are added, once (like its scripts, below).
  const menusOffered = new Set(s.kitOffered ?? KIT_BEFORE_OFFERED);
  for (const m of kitMenus()) if (!menusOffered.has(menuOfferId(m.id)) && !out.menus.some((x) => x.id === m.id)) out.menus.push(m);
  linkGlobalElements([out.globalElements, ...out.menus.map((m) => m.elements), ...elementLists([...tabLayouts, { parts: globalParts }])], out.globalElements);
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
  const config = out.scripts.libs.find((x) => x.id === "config");
  if (config) config.code = oldConfig(s);
  const old = oldSession(s);
  out.session = { values: old.values };
  out.state = { ...out.state, ...old.state };
  return out;
}
