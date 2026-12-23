/** Phone-side API client. The device token lives in localStorage. */

import type { CallResult, Interaction, LinkView, Me, NoteView, PageView, TreeNode } from "../protocol";

// The payload types are shared with the server (src/protocol.ts).
export type {
  CallResult,
  HtmlPayload,
  Interaction,
  LayoutPayload,
  LinkView,
  Me,
  MenuDef,
  MenuTemplate,
  NoteRef,
  NoteView,
  PagePayload,
  PageView,
  PartView,
  TabInfo,
  TemplateInfo,
  TreeNode,
} from "../protocol";

const TOKEN_KEY = "player-hub-token";
const NAME_KEY = "player-hub-name";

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
/** `template`: the page it is open in (several can hold the same note). */
export const getPage = (path: string, tab: string | null, template: string) =>
  call<PageView>("GET", `/api/page?path=${encodeURIComponent(path)}&template=${encodeURIComponent(template)}${tab ? `&tab=${encodeURIComponent(tab)}` : ""}`);

/** Saves a script tab's text. `keepalive` lets it finish while the page closes. */
export function saveTabText(body: { path: string; template: string; tab: string; base: string; text: string }, keepalive = false) {
  return call<{ ok: true }>("POST", "/api/save", body, keepalive);
}

export const getTree = () => call<TreeNode[]>("GET", "/api/tree");
export const getNote = (path: string) => call<NoteView>("GET", `/api/note?path=${encodeURIComponent(path)}`);
/** The page after the interaction: the whole view when the note was saved, else just the HTML. */
export const interact = (i: Interaction & { path: string; template: string; tab: string | null }) =>
  call<{ html: string; css: string } | { view: PageView }>("POST", "/api/interact", i);
/** Runs an action of the settings (Settings → Scripts → Actions) for this player. */
export const callAction = (name: string, args?: unknown) => call<CallResult>("POST", "/api/call", { name, args: args ?? {} });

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

