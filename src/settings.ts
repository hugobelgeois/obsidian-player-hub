import type { ScriptDef, SwitchDef } from "./scripts/api";
import { DEFAULT_SWITCHES, PART_STARTERS, kitScripts } from "./kit";

export interface Device {
  token: string;
  name: string;
  /** Linked character note, or null while waiting for the DM. */
  characterPath: string | null;
  lastSeen: number;
}

export interface SessionState {
  /** Characters playing this session. */
  activePlayers: string[];
  /** Values of the session switches (DM view → Session), by key. */
  values: Record<string, unknown>;
}

/** Whether a title of a page note is a tab. ("inside": older versions only, read as "tab".) */
export type TabDisplay = "tab" | "hidden" | "inside";

/**
 * A part of a layout: a script run on the phone to draw a piece of a tab (see PartHost.svelte for `ctx`).
 * It belongs to its layout; to reuse one, copy it into another layout.
 */
export interface LayoutPart {
  id: string;
  name: string;
  /** The script: JavaScript run with `ctx` (it may `await`). */
  code: string;
  /** Instead of `code`: a .js file of the vault. */
  file?: string;
  /** What it is a copy of (a starter or another part): a layout holds each only once; "Reset" uses it. */
  origin?: string;
}

export { PART_STARTERS };

/** Code of a new empty part. */
export const EMPTY_PART_CODE = [
  "// ctx.el is this part's element; ctx.h(tag, props, ...children) makes elements.",
  "// ctx.html / ctx.markdown: the tab's text. await ctx.get(action, args): what an action returns.",
  "const { h } = ctx;",
  'ctx.el.append(h("div", { class: "ph-card" }, h("div", { class: "ph-section-title", text: "Hello" })));',
  "",
].join("\n");

export const newPartId = () => Math.random().toString(36).slice(2, 10);

/** A new part copied from a starter. */
export function partFromStarter(id: string): LayoutPart {
  const st = PART_STARTERS.find((x) => x.id === id);
  if (!st) return { id: newPartId(), name: "New part", code: EMPTY_PART_CODE };
  return { id: newPartId(), name: st.name, code: st.code, origin: st.id };
}

/** How a tab looks on the phone: its parts, top to bottom. A tab with no layout shows its text as in the vault. */
export interface TabLayout {
  id: string;
  name: string;
  parts: LayoutPart[];
}

/** Fixed ids so the defaults are the same on every install. */
const starter = (id: string, layout: string): LayoutPart => ({ ...partFromStarter(id), id: `${layout}-${id}` });
export const DEFAULT_LAYOUTS: TabLayout[] = [
  { id: "player", name: "Player", parts: [starter("text", "player")] },
  { id: "inventory", name: "Inventory", parts: ["equipment", "bag", "places", "text"].map((id) => starter(id, "inventory")) },
];

/** A rule for the titles of a template's notes. */
export interface TabRule {
  /** Title text (accent and case insensitive), "/regex/", or "" for the top of the note. */
  match: string;
  display: TabDisplay;
  /** Id of the tab's layout (none: its text as in the vault). */
  layout?: string;
  /** Text players see instead of the title. */
  label?: string;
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
    id: Math.random().toString(36).slice(2, 10),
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

/** The default player page: each player's own note, with a Player tab and an Inventory tab. */
export function newPlayerTemplate(folder = ""): PageTemplate {
  return {
    ...newTemplate(folder),
    name: "Character",
    visibility: "own",
    icon: "user",
    player: true,
    rules: [
      { match: "", display: "tab", layout: "player" },
      { match: "Inventory", display: "tab", layout: "inventory" },
    ],
  };
}

/** Scripts run inside Obsidian (see src/scripts/api.ts). */
export interface ScriptSettings {
  libs: ScriptDef[];
  actions: ScriptDef[];
  blocks: ScriptDef[];
}

export interface HubSettings {
  playersFolder: string;
  includeSubfolders: boolean;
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
  templates: PageTemplate[];
  /** Tab layouts the page templates use. */
  layouts: TabLayout[];
  scripts: ScriptSettings;
  /** Switches of the DM view's Session tab. */
  switches: SwitchDef[];
  /** Data scripts keep (hub.state). */
  state: Record<string, unknown>;
  /** Vault browser: path -> visible. A folder rule covers everything inside; the closest rule wins. "/" = whole vault. */
  vaultAccess: Record<string, boolean>;
  devices: Record<string, Device>;
  session: SessionState;
}

/** Settings of a new install, with the kit. */
export function defaultSettings(): HubSettings {
  return {
    playersFolder: "",
    includeSubfolders: false,
    ignoreNames: "Template",
    logPath: "Player Hub/Log.md",
    port: 8787,
    autoStartServer: false,
    sessionTabOnStart: false,
    diceInText: true,
    templates: [],
    layouts: structuredClone(DEFAULT_LAYOUTS),
    scripts: kitScripts(),
    switches: structuredClone(DEFAULT_SWITCHES),
    state: {},
    vaultAccess: {},
    devices: {},
    session: { activePlayers: [], values: {} },
  };
}
