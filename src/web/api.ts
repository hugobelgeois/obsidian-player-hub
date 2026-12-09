/** Phone-side API client. The device token lives in localStorage. */

const TOKEN_KEY = "player-hub-token";
const NAME_KEY = "player-hub-name";

/** A note the player can open as a page. */
export interface NoteRef {
  path: string;
  title: string;
  /** Subfolder inside the template folder ("" at its top). */
  group: string;
}

/** A page template: one entry of the bottom bar / ☰ menu. */
export interface TemplateInfo {
  id: string;
  name: string;
  notes: NoteRef[];
  /** SVG markup, when the DM set an icon. */
  icon: string | null;
  /** Position in the bottom bar (settings order), -1 when not in the bar. */
  iconOrder: number;
}

export interface Me {
  token?: string;
  name: string;
  status: "pending" | "linked";
  character: string | null;
  templates: TemplateInfo[];
  menuIcon: string | null;
  /** The DM shared part of the vault. */
  vault: boolean;
  modes: string[];
  theme: string;
}

export function token(): string {
  return localStorage.getItem(TOKEN_KEY) ?? "";
}

export function savedName(): string {
  return localStorage.getItem(NAME_KEY) ?? "";
}

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown, keepalive = false): Promise<T> {
  const res = await fetch(path, {
    method,
    keepalive,
    headers: { "Content-Type": "application/json", "X-Hub-Token": token() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok) throw new ApiError(data.error ?? `Error ${res.status}`, res.status);
  return data as T;
}

export async function hello(name: string): Promise<Me> {
  localStorage.setItem(NAME_KEY, name);
  const me = await call<Me>("POST", "/api/hello", { token: token(), name });
  if (me.token) localStorage.setItem(TOKEN_KEY, me.token);
  return me;
}

export const getMe = () => call<Me>("GET", "/api/me");
export const getPage = (path: string, tab: string | null) =>
  call<PageView>("GET", `/api/page?path=${encodeURIComponent(path)}${tab ? `&tab=${encodeURIComponent(tab)}` : ""}`);

/** Saves a script tab's text. `keepalive` lets it finish while the page closes. */
export function saveTabText(body: { path: string; tab: string; base: string; text: string }, keepalive = false) {
  return call<{ ok: true }>("POST", "/api/save", body, keepalive);
}

const scripts = new Map<string, Promise<string>>();
/** A script tab's code (cached per version). */
export function getScript(path: string, version: number): Promise<string> {
  const key = `${path}@${version}`;
  let p = scripts.get(key);
  if (!p) {
    p = fetch(`/api/script?path=${encodeURIComponent(path)}&v=${version}`, { headers: { "X-Hub-Token": token() } }).then(async (r) => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `Script not found: ${path}`);
      return r.text();
    });
    p.catch(() => scripts.delete(key));
    scripts.set(key, p);
  }
  return p;
}
export const getTree = () => call<TreeNode[]>("GET", "/api/tree");
export const getNote = (path: string) => call<NoteView>("GET", `/api/note?path=${encodeURIComponent(path)}`);
export const getItemNote = (key: string, ref?: string) =>
  call<{ html: string | null; css: string }>("GET", `/api/item?key=${encodeURIComponent(key)}${ref ? `&ref=${encodeURIComponent(ref)}` : ""}`);
/** A control used on the phone (see HtmlPage), replayed in Obsidian. */
export interface Interaction {
  ctl: number;
  tag: string;
  checked?: boolean;
  value?: string;
  click?: boolean;
}
/** The page after the interaction: the whole view when the note was saved, else just the HTML. */
export const interact = (i: Interaction & { path: string; tab: string | null }) =>
  call<{ html: string; css: string } | { view: PageView }>("POST", "/api/interact", i);
export const act = (action: unknown) => call<{ message: string }>("POST", "/api/action", action);

/** Subscribes to server events; reconnects automatically. Returns an unsubscribe function. */
export function subscribe(on: (event: string, data: unknown) => void): () => void {
  let es: EventSource | null = null;
  let closed = false;
  let retry: number | undefined;
  const open = () => {
    if (closed) return;
    es = new EventSource(`/api/events?t=${encodeURIComponent(token())}`);
    for (const ev of ["hello", "refresh", "me", "toast"]) es.addEventListener(ev, (e) => on(ev, JSON.parse((e as MessageEvent).data || "{}")));
    es.onerror = () => {
      es?.close();
      on("offline", {});
      retry = window.setTimeout(open, 3000);
    };
  };
  open();
  return () => {
    closed = true;
    window.clearTimeout(retry);
    es?.close();
  };
}

// ---------- payload types (mirror src/pages/registry.ts) ----------

export interface Loc {
  kind: "inventory" | "bank" | "stash";
  path: string;
}

export interface ItemView {
  /** Slots it can be equipped in. */
  slots: string[];
  /** The slots it is equipped in (one unit in each). */
  inSlots: string[];
  index: number;
  key: string;
  name: string;
  qty: number;
  equipped: boolean;
  rarity?: string;
  category?: string;
  unitCap: number;
  value?: string;
  hasNote: boolean;
  details: Record<string, string>;
  /** Equipment type icon (SVG markup). */
  icon?: string;
  /** Value at the end of the line (e.g. armor or damage). */
  summary?: string;
  /** Inventory tab it is listed under. */
  tab: string;
}

export interface ContainerView {
  loc: Loc;
  title: string;
  purse: string;
  purseValue: number;
  used: number;
  /** Used, counting equipped items too. */
  usedAll: number;
  /** Capacity of each category tab's items. */
  tabCap?: Record<string, { used: number; all: number }>;
  max: number | null;
  items: ItemView[];
}

export interface ShopView {
  path: string;
  name: string;
  purse: string | null;
  stock: (ItemView & { price: string | null; priceValue: number | null })[];
  sell: (string | null)[];
  haggle: { allowed: boolean; result: boolean | null; dc?: number };
}

export interface InventoryPayload {
  kind: "inventory";
  me: ContainerView;
  bank: ContainerView | null;
  bankFee: number;
  stashes: ContainerView[];
  shops: ShopView[];
  others: { path: string; name: string }[];
  modes: string[];
  unit: string;
  capacityMode: string;
  currencies: string[];
  /** Equipment slots (null when the DM set none). */
  equipment: SlotView[] | null;
  /** Inventory tab names in order ("Other" last); empty = no tabs. */
  categoryTabs: string[];
  /** Purses, coins and prices are in use. */
  money: boolean;
  /** Order and visibility of the tab's parts. */
  parts: { id: "equipment" | "bag" | "places" | "notes"; show: boolean }[];
  /** The rest of the tab, rendered below. */
  extra?: { html: string; css: string };
}

export interface SlotView {
  id: string;
  name: string;
  /** Index of the equipped line in my inventory. */
  item: number | null;
  /** The item takes other slots too (e.g. two-handed). */
  shared: boolean;
}

export interface HtmlPayload {
  kind: "html";
  html: string;
  /** CSS rules the HTML needs (statblocks, callouts...). */
  css: string;
}

/** A tab run by a vault .js file on the phone (see ScriptTab.svelte). */
export interface ScriptPayload {
  kind: "script";
  script: string;
  /** Changes when the script file changes. */
  version: number;
  markdown: string;
  editable: boolean;
  html: string;
  css: string;
}

export type PagePayload = InventoryPayload | HtmlPayload | ScriptPayload;

export interface TabInfo {
  id: string;
  /** "" = the intro tab, shown with the page title. */
  title: string;
}

export interface PageView {
  path: string;
  title: string;
  template: string;
  tabs: TabInfo[];
  tab: string;
  content: PagePayload;
  /** The template's own CSS. */
  css?: string;
  /** A .js file run after the tab is shown. */
  hook?: { script: string; version: number };
}

export interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
}

export interface NoteView {
  path: string;
  title: string;
  html: string;
  css: string;
  /** The note is a page of a template: open it as a page instead. */
  asPage?: boolean;
}
