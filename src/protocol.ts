/**
 * What the server and the phones send each other: types only, shared by both sides (the phone
 * imports them with `import type`, so nothing of Obsidian reaches its bundle).
 */
import type { LayoutPart, MenuDef } from "./layout/model";

/** HTML rendered by Obsidian, with the CSS rules it needs (from Obsidian, the theme and other plugins such as statblocks). */
export interface RenderedHtml {
  html: string;
  css: string;
}

/** A character: a note of the player page. */
export interface CharacterRef {
  path: string;
  name: string;
}

/** A note the phone can open as a page. */
export interface NoteRef {
  path: string;
  title: string;
  /** Folder inside the template folder ("" at its top), to group long lists. */
  group: string;
}

/** A template as the phone's menu shows it, with the notes this player may open. */
export interface TemplateInfo {
  id: string;
  name: string;
  notes: NoteRef[];
}

/** A template in the phone's menu: one entry of the bottom bar / ☰ menu. */
export interface MenuTemplate extends TemplateInfo {
  /** SVG markup, when the DM set an icon. */
  icon: string | null;
  /** Position in the bottom bar (settings order), -1 when not in the bar. */
  iconOrder: number;
}

/** What the phone knows of its player (`/api/me`, `/api/hello`). */
export interface Me {
  token?: string;
  name: string;
  status: "pending" | "linked";
  character: string | null;
  templates: MenuTemplate[];
  menuIcon: string | null;
  /** The DM shared part of the vault. */
  vault: boolean;
  /** Dice text in notes can be tapped. */
  diceInText: boolean;
  /** The DM's CSS for every page (Settings → General → Phone). */
  css?: string;
  theme: string;
}

export interface TabInfo {
  id: string;
  /** What players see ("" = the intro tab, shown with the page title). */
  title: string;
}

/** One note as the phone shows it: its tabs and the open tab's content. */
export interface PageView {
  path: string;
  title: string;
  template: string;
  tabs: TabInfo[];
  tab: string;
  content: PagePayload;
}

export interface HtmlPayload extends RenderedHtml {
  kind: "html";
}

/** A part of a layout as the phone draws it (layout/render.ts): script elements' vault files already read into `script`. */
export type PartView = LayoutPart;
export type { MenuDef };

/** A tab drawn by its layout's parts (see LayoutPage.svelte). */
export interface LayoutPayload {
  kind: "layout";
  parts: PartView[];
  /** The tab's text rendered (when a part shows it). */
  text: RenderedHtml | null;
  /** The tab's text under its title. */
  markdown: string;
  /** Parts may save the text (the player's own note). */
  editable: boolean;
  /** The menus their actions may open (Settings → Menus), script files read in as for parts. */
  menus?: MenuDef[];
}

export type PagePayload = LayoutPayload | HtmlPayload;

/** The vault browser's folders and notes. */
export interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
}

/** A note of the vault browser. */
export interface NoteView extends RenderedHtml {
  path: string;
  title: string;
  /** The note is a page of a template: open it as a page instead. */
  asPage?: boolean;
}

/** A control used on the phone (see HtmlPage.svelte): its number in the page, and its new state; replayed in Obsidian. */
export interface Interaction {
  ctl: number;
  tag?: string;
  checked?: boolean;
  value?: string;
  click?: boolean;
}

/** What an action returned, and the notes it read and wrote. */
export interface CallResult {
  result: unknown;
  reads: string[];
  writes: string[];
}

/** What a tapped link shows: a sheet (the "link" action's), a note to open, or nothing. */
export interface LinkView {
  /** page: its HTML, or the action that draws it ({ html, css }), loaded once the sheet is open. */
  sheet?: { title?: string; text?: string; html?: string; css?: string; fields?: [string, unknown][]; page?: { action: string; args?: unknown } };
  note?: string;
}
