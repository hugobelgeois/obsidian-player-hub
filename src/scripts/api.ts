import type { App, TFile } from "obsidian";
import type { CharacterRef } from "../protocol";
import type { TableRef } from "../layout/model";

export type { CharacterRef } from "../protocol";

/**
 * A script of the settings, run inside Obsidian. Its code is a module: it gets `exports`,
 * `require(name)` (another library by name, or "obsidian", "markdown", "yaml") and `hub` (HubApi).
 *   - a library exports what other scripts `require`;
 *   - an action exports `run(args, player)`, called from the phones (`ctx.call(name, args)`) or by
 *     other scripts (`hub.call`); it may also export `onModify(path)`, called after a note changes;
 *   - a block view exports `render(el, source, info)`, drawing a code block in a note.
 */
export interface ScriptDef {
  id: string;
  /** Library: the name `require` uses. Action: the name it is called by. Block view: its block languages, comma-separated. */
  name: string;
  desc?: string;
  code: string;
  /** Instead of `code`: a .js file of the vault. */
  file?: string;
  /** The starter it was made from ("Reset" brings its code back). */
  origin?: string;
}

/** A switch of the DM view's Session tab; scripts read its value as `hub.values[key]`. */
export interface SwitchDef {
  key: string;
  label: string;
  desc?: string;
  /** toggle: on/off. notes: a list of notes to pick from. text: free text. choice: one of `choices`. */
  kind: "toggle" | "notes" | "text" | "choice";
  /** choice: what the DM picks from (the first until they do). */
  choices?: string[];
  /** choice: the choices are a column of this table (filled by the hub once the note is read). */
  table?: TableRef;
  /** notes: only notes with a code block of this language. */
  block?: string;
  /** notes: only notes in this folder. */
  folder?: string;
  /** Shown only while this other toggle is on (indented under it); off, scripts read it as off. */
  parent?: string;
  /**
   * Buttons next to the switch, each running an action as the DM. On a notes switch they are shown
   * on each ticked note, and the action gets `{ note: path }` besides `args`.
   */
  buttons?: SwitchButton[];
}

export interface SwitchButton {
  /** Obsidian (Lucide) icon id. */
  icon: string;
  tip: string;
  action: string;
  args?: Record<string, unknown>;
}

/** What the block view of a code block gets besides its element and source. */
export interface BlockInfo {
  /** The block's language. */
  lang: string;
  /** The note it is in. */
  path: string;
  /** Replaces the block's text in the note. */
  save(source: string): Promise<void>;
}

/** The plugin, as scripts see it: notes, players, the session, storage, phones. */
export interface HubApi {
  app: App;
  /** Characters: the notes of the player page. */
  players(): CharacterRef[];
  /** Characters playing: those linked to a device in the DM view. */
  active(): CharacterRef[];
  /** A note's name (its file name). */
  name(path: string): string;

  /** Session switch values (DM view → Session), by key. */
  values: Record<string, unknown>;
  setValue(key: string, value: unknown): Promise<void>;

  /** Data scripts keep across sessions (saved with the plugin settings). */
  state: {
    get<T = unknown>(key: string): T | undefined;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<void>;
  };

  /** A note's text. Phones showing what a script read from it refresh when it changes. */
  read(path: string): Promise<string>;
  /** Changes a note's text atomically (`fn` may throw to abort). */
  process(path: string, fn: (text: string) => string): Promise<string>;
  file(path: string): TFile;
  exists(path: string): boolean;
  /** Markdown notes under a folder ("" = the whole vault). */
  files(folder: string, subfolders?: boolean): TFile[];
  frontmatter(path: string): Record<string, unknown>;
  /** The note a [[link]] (or link text) points to. */
  resolve(link: string, from?: string): string | null;
  /** Phones showing what this call returns refresh when these notes change (read without `read`). */
  watch(...paths: string[]): void;
  /** Notes holding a code block of this language. */
  notesWith(lang: string): string[];
  /** Whether a note holds a code block of this language (any case): a lookup, no reading. */
  hasBlock(path: string, lang: string): boolean;

  /**
   * HTML for the phones: a note (or `markdown` written as if in `sourcePath`) rendered by Obsidian.
   * `activeNote`: the note the scripts of its blocks (statblock layouts) take as the open one, e.g. a
   * character, for its stats (default: the note rendered).
   */
  render(what: { path?: string; markdown?: string; sourcePath?: string; activeNote?: string }): Promise<{ html: string; css: string }>;
  /** An Obsidian (Lucide) icon as SVG markup. */
  icon(name: string, size?: number): string | null;

  /** Runs an action; `player` is who it runs for (null: the DM). */
  call(name: string, args?: unknown, player?: string | null): Promise<unknown>;
  /** Adds a line to the action log (DM view → Session, and the log note). */
  log(text: string): Promise<void>;
  notice(text: string): void;
  /** Tells every phone to reload what it shows. */
  refresh(): void;
  /**
   * Opens a menu (Settings → Menus) in Obsidian, for the DM, its variables given (functions too: its buttons'
   * "Part function" calls them). Opening the menu already shown draws it again with these variables. A variable
   * `input` (an object) gives its Input elements their values and gets what is typed. Returns at once.
   */
  menu(id: string, vars?: Record<string, unknown>): void;
  /** An error for the phone, with an HTTP status (403: not allowed, 409: changed meanwhile). */
  error(message: string, status?: number): Error;
}

export class ScriptError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}
