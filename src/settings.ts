import type { ScriptDef } from "./scripts/api";
import { kitHashes, kitIds, kitScripts } from "./kit";
import { KIT_GLOBAL_CSS, kitBlockElements, kitPlayerTabs } from "./kit/layouts";
import { kitMenus } from "./kit/menus";
import { newId, type LayoutElement, type MenuDef, type TabLayout } from "./layout/model";

export interface Device {
  token: string;
  name: string;
  /** Linked character note, or null while waiting for the DM. */
  characterPath: string | null;
  lastSeen: number;
}

export interface SessionState {
  /** Values of the session switches (DM view → Session; the switches come from the tab layouts), by key. */
  values: Record<string, unknown>;
}

/** Whether a title of a page note is a tab. ("inside": older versions only, read as "tab".) */
export type TabDisplay = "tab" | "hidden" | "inside";

export type { LayoutElement, LayoutPart, TabLayout } from "./layout/model";

/** A rule for the titles of a template's notes. */
export interface TabRule {
  /** Title text (accent and case insensitive), "/regex/", or "" for the top of the note. */
  match: string;
  display: TabDisplay;
  /** What the tab shows on the phone (none: its text as in the vault). */
  layout?: TabLayout;
}

/** A folder whose notes are pages on the phone. */
export interface PageTemplate {
  id: string;
  /** Name in the ☰ menu (and the bar's tooltip). */
  name: string;
  folder: string;
  subfolders: boolean;
  /** "own": only the note linked to the phone; "all": every note of the folder. */
  visibility: "own" | "all";
  /** Obsidian (Lucide) icon id. */
  icon: string;
  /** Shown in the bottom bar (needs an icon). */
  inBar: boolean;
  /** Heading level whose titles are tabs (2 = ##). */
  tabLevel: number;
  rules: TabRule[];
  /** The player page: its folder holds the character notes. */
  player?: boolean;
}

export function newTemplate(folder = ""): PageTemplate {
  return {
    id: newId(),
    name: folder.split("/").pop() || "Pages",
    folder,
    subfolders: false,
    visibility: "all",
    icon: "",
    inBar: true,
    tabLevel: 2,
    rules: [],
  };
}

/** The default player page: each player's own note, with the kit's tabs. */
export function newPlayerTemplate(folder = ""): PageTemplate {
  return {
    ...newTemplate(folder),
    name: "Character",
    visibility: "own",
    icon: "user",
    player: true,
    rules: kitPlayerTabs(),
  };
}

/** Every tab's layout, of every page template (tabs without a layout left out). */
export function tabLayouts(s: Pick<HubSettings, "templates">): TabLayout[] {
  return s.templates.flatMap((t) => t.rules.flatMap((r) => (r.layout ? [r.layout] : [])));
}

/** The kinds of scripts: libraries, actions, block views. */
export const SCRIPT_KINDS = ["libs", "actions", "blocks"] as const;
export type ScriptKind = (typeof SCRIPT_KINDS)[number];

/** Scripts run inside Obsidian (see src/scripts/api.ts). */
export interface ScriptSettings {
  libs: ScriptDef[];
  actions: ScriptDef[];
  blocks: ScriptDef[];
}

export interface HubSettings {
  /** Character notes whose file name contains this text are ignored (e.g. templates). */
  ignoreNames: string;
  /** Note the action log is written to ("" for none). */
  logPath: string;
  port: number;
  autoStartServer: boolean;
  /** DM view: open the Session tab when the server starts. */
  sessionTabOnStart: boolean;
  /** Phone: dice text in notes ("1d8+5") can be tapped to roll it. */
  diceInText: boolean;
  /** Language of the phone app's page (`<html lang>`, e.g. "en", "fr"), so browsers don't offer a wrong translation. */
  language: string;
  /** CSS added to every phone page (after the plugin's and the parts'). */
  globalCss: string;
  /** Shows the scripts and CSS fields (settings and layout editor); off, they are hidden but still run. */
  developer: boolean;
  templates: PageTemplate[];
  scripts: ScriptSettings;
  /** Ids of the kit's scripts already added once: a script the kit gains later is added to the settings once. */
  kitOffered: string[];
  /** Fingerprints of the kit scripts of the version that saved this: a script still like it was never changed, and is updated. */
  kitCode: Record<string, string>;
  /** Elements (with what is inside them) shared by several parts and tabs; layouts hold these same objects. */
  globalElements: LayoutElement[];
  /** Menus (panels over the page) made in the layout editor; opened by an action's "Open a menu". */
  menus: MenuDef[];
  /** Version of the saved layouts: older ones are brought up to date once (migrate.ts, upgradeLayouts). */
  layoutsVersion: number;
  /** Data scripts keep (hub.state). */
  state: Record<string, unknown>;
  /** Vault browser: path -> visible. A folder rule covers everything inside; the closest rule wins. "/" = whole vault. */
  vaultAccess: Record<string, boolean>;
  devices: Record<string, Device>;
  session: SessionState;
}

/**
 * 1: element actions and the global CSS (taps of scripts became actions, item line styles went global).
 * 2: drag actions (the inventory examples' ctx.drag / ctx.drop scripts became drag actions).
 * 3: the Bank, Stashes and Shops parts became one global part with a tab each.
 * 4: the kit's block view scripts became global parts drawing its code blocks in notes.
 * 5: global parts became global elements (parts are never global): see migrate.ts, upgradeGlobalParts.
 */
export const LAYOUTS_VERSION = 5;

/** Settings of a new install, with the kit. */
export function defaultSettings(): HubSettings {
  return {
    ignoreNames: "Template",
    logPath: "Player Hub/Log.md",
    port: 8787,
    autoStartServer: false,
    sessionTabOnStart: false,
    diceInText: true,
    language: "en",
    globalCss: KIT_GLOBAL_CSS,
    developer: false,
    templates: [],
    scripts: kitScripts(),
    kitOffered: kitIds(),
    kitCode: kitHashes(),
    layoutsVersion: LAYOUTS_VERSION,
    globalElements: kitBlockElements(),
    menus: kitMenus(),
    state: {},
    vaultAccess: {},
    devices: {},
    session: { values: {} },
  };
}
