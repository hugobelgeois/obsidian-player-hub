import type { EquipType, SlotDef } from "./model/equipment";
import type { CategoryTab } from "./model/categories";
import { DEFAULT_RULESET, type Ruleset } from "./model/ruleset";
/** What players can use on top of their own inventory. Several can be open at once. */
export type Mode = "town" | "bank" | "stash";
export const MODES: Mode[] = ["town", "bank", "stash"];

export interface Device {
  token: string;
  name: string;
  /** Linked character note, or null while waiting for the DM. */
  characterPath: string | null;
  lastSeen: number;
}

/** Rolled stock and purse of a merchant during the session. */
export interface ShopState {
  stock: Record<string, unknown>[];
  purse: number | null;
}

export interface SessionState {
  activePlayers: string[];
  modes: Mode[];
  merchants: string[];
  stashes: string[];
  /** Per open merchant note path. */
  shops: Record<string, ShopState>;
  /** Players may roll to haggle with merchants. */
  haggle: boolean;
  /** Per character path + merchant path: the haggle result for this visit. */
  haggled: Record<string, boolean>;
}

/** How a title of a page note is shown: as its own tab, inside the tab before it, or not at all. */
export type TabDisplay = "tab" | "inside" | "hidden";
export const TAB_DISPLAYS: Record<TabDisplay, string> = { tab: "Tab", inside: "Inside the previous tab", hidden: "Hidden" };

/**
 * What a tab shows. "player": the character sheet (live, its controls work); "inventory": the
 * equipment slots, the bag, and the bank / stashes / shops the DM opened; "script": a vault .js file run on the phone.
 */
export type TabType = "player" | "inventory" | "page" | "script";
export const TAB_TYPES: Record<TabType, string> = { player: "Player", inventory: "Inventory", page: "Page", script: "Script" };

/**
 * Optional features of the player page. Only the modules the DM adds exist: without "currencies"
 * there is no money, without "capacity" no limit, without "trade" no merchants, and so on.
 */
export type ModuleId = "currencies" | "capacity" | "stats" | "equipment" | "categories" | "trade" | "bank" | "loot";
export const MODULES: Record<ModuleId, { name: string; desc: string; needs?: ModuleId[] }> = {
  currencies: { name: "Currencies", desc: "Coins, purses and prices." },
  capacity: { name: "Capacity", desc: "How much a character carries: slots or weight, sizes, rounding." },
  stats: { name: "Stats", desc: "Where character stats are read, their names and modifier. Used by formulas, loot and haggling." },
  equipment: { name: "Equipment", desc: "Equipment slots, item types and character sheet fields computed from equipped items." },
  categories: { name: "Inventory tabs", desc: "Tabs sorting the inventory lists by item category." },
  trade: { name: "Trade", desc: "Merchants: buyback, tax, market states, haggling.", needs: ["currencies"] },
  bank: { name: "Bank", desc: "Each character's bank, opened by the DM." },
  loot: { name: "Loot", desc: "Loot tables rolled for the active players." },
};
export const MODULE_IDS = Object.keys(MODULES) as ModuleId[];

/** A part of the Inventory tab on the phone. */
export type InventoryPartId = "equipment" | "bag" | "places" | "notes";
export const INVENTORY_PARTS: Record<InventoryPartId, string> = {
  equipment: "Equipment slots",
  bag: "Bag (purse, capacity, items)",
  places: "Bank, stashes and shops",
  notes: "Rest of the tab (its text)",
};
export interface InventoryPart {
  id: InventoryPartId;
  show: boolean;
}
export const DEFAULT_INVENTORY_PARTS: InventoryPart[] = (Object.keys(INVENTORY_PARTS) as InventoryPartId[]).map((id) => ({ id, show: true }));

/** A rule for the titles of a template's notes. */
export interface TabRule {
  /** Title text (accent and case insensitive), "/regex/", or "" for the top of the note. */
  match: string;
  display: TabDisplay;
  type: TabType;
  /** Text players see instead of the title. */
  label?: string;
  /** Vault path of the .js file run on the phone (type "script"). */
  script?: string;
  /** Vault path of a .js file run on the phone after any other tab type is shown. */
  hook?: string;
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
  /** Titles no rule matches. */
  otherTitles: TabDisplay;
  rules: TabRule[];
  /** The player page: its folder holds the character notes, and it carries the modules. */
  player?: boolean;
  /** CSS applied on the phone while one of its pages is open. */
  css?: string;
  /** Order and visibility of the parts of its Inventory tabs. */
  inventoryParts?: InventoryPart[];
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
    otherTitles: "tab",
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
      { match: "", display: "tab", type: "player" },
      { match: "Inventory", display: "tab", type: "inventory" },
    ],
  };
}

/** Before page templates: one menu entry per `##` heading of the player notes. */
export interface LegacyPageIcon {
  title: string;
  type?: string;
  label?: string;
  icon: string;
  inBar?: boolean;
}

/** A character sheet field computed from the equipped items (see model/formula.ts). */
export interface SheetMapping {
  /** Field of the character's sheet block. */
  target: string;
  formula: string;
  /** Only items of these equipment types (empty = every equipped item). */
  types: string[];
}

export interface EquipmentSettings {
  /** Item field giving its equipment type (matched against the types below). */
  typeField: string;
  /** Code block language of an item note's data (its frontmatter is read too). */
  itemBlock: string;
  /** Code block language of the character sheet the mappings write to. */
  sheetBlock: string;
  slots: SlotDef[];
  types: EquipType[];
  mappings: SheetMapping[];
}

export const DEFAULT_EQUIPMENT: EquipmentSettings = {
  typeField: "category",
  itemBlock: "statblock",
  sheetBlock: "statblock",
  slots: [],
  types: [],
  mappings: [],
};

export interface HubSettings {
  /** Every game rule (currencies, capacity, stats, trade, bank, loot), edited in the settings. */
  rules: Ruleset;
  /** Before `rules`: a YAML ruleset file, imported once. */
  rulesetPath?: string;
  playersFolder: string;
  includeSubfolders: boolean;
  /** Character notes whose file name contains this text are ignored (e.g. templates). */
  ignoreNames: string;
  objectFolder: string;
  logPath: string;
  port: number;
  autoStartServer: boolean;
  /** DM view: open the Session tab when the server starts. */
  sessionTabOnStart: boolean;
  templates: PageTemplate[];
  equipment: EquipmentSettings;
  /** Tabs of the inventory lists, by item category. */
  categoryTabs: CategoryTab[];
  /** Modules in use (see MODULES). */
  modules: ModuleId[];
  /** Replaced by `templates`; read once to migrate. */
  pageIcons?: LegacyPageIcon[];
  /** Vault browser: path -> visible. A folder rule covers everything inside; the closest rule wins. "/" = whole vault. */
  vaultAccess: Record<string, boolean>;
  devices: Record<string, Device>;
  session: SessionState;
}

export const DEFAULT_SETTINGS: HubSettings = {
  rules: DEFAULT_RULESET,
  playersFolder: "",
  includeSubfolders: false,
  ignoreNames: "Template",
  objectFolder: "Object",
  logPath: "Player Hub/Inventory log.md",
  port: 8787,
  autoStartServer: false,
  sessionTabOnStart: false,
  templates: [],
  equipment: DEFAULT_EQUIPMENT,
  categoryTabs: [],
  modules: [],
  vaultAccess: {},
  devices: {},
  session: {
    activePlayers: [],
    modes: [],
    merchants: [],
    stashes: [],
    shops: {},
    haggle: false,
    haggled: {},
  },
};
