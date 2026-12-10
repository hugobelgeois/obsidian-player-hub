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
  /** Dice text in notes can be tapped. */
  diceInText: boolean;
  /** The DM's CSS for every page (Settings → General → Phone). */
  css?: string;
  theme: string;
}

export function token(): string {
  return localStorage.getItem(TOKEN_KEY) ?? "";
}

/** URL of a vault file named by a link or file name ("Dara.webp", "[[Maps/Town.png]]"), seen from a note. */
export function linkUrl(link: string, from: string): string {
  return `/api/file?l=${encodeURIComponent(link)}&from=${encodeURIComponent(from)}&t=${encodeURIComponent(token())}`;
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

export const getTree = () => call<TreeNode[]>("GET", "/api/tree");
export const getNote = (path: string) => call<NoteView>("GET", `/api/note?path=${encodeURIComponent(path)}`);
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
/** What an action returned, and the notes it read and wrote. */
export interface CallResult {
  result: unknown;
  reads: string[];
  writes: string[];
}
/** Runs an action of the settings (Settings → Scripts → Actions) for this player. */
export const callAction = (name: string, args?: unknown) => call<CallResult>("POST", "/api/call", { name, args: args ?? {} });

/** What a tapped link shows: a sheet (the "link" action's), a note to open, or nothing. */
export interface LinkView {
  /** page: its HTML, or the action that draws it ({ html, css }), loaded once the sheet is open. */
  sheet?: { title?: string; text?: string; html?: string; css?: string; fields?: [string, unknown][]; page?: { action: string; args?: unknown } };
  note?: string;
}
export const openLink = (link: string, from: string) => call<LinkView>("POST", "/api/link", { link, from });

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

export interface HtmlPayload {
  kind: "html";
  html: string;
  /** CSS rules the HTML needs (statblocks, callouts...). */
  css: string;
}

/** A part of a layout: elements drawn by layout/render.ts (in PartHost.svelte). */
export type PartView = import("../layout/model").LayoutPart;

/** A tab drawn by its layout's parts (see LayoutPage.svelte). */
export interface LayoutPayload {
  kind: "layout";
  parts: PartView[];
  /** The tab's text rendered (when a part shows it). */
  text: { html: string; css: string } | null;
  /** The tab's text under its title, for script parts. */
  markdown: string;
  editable: boolean;
}

export type PagePayload = LayoutPayload | HtmlPayload;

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
