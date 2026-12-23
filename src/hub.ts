import { Events, TFile, TFolder, normalizePath, type App, type TAbstractFile } from "obsidian";
import { tabLayouts, type HubSettings, type PageTemplate } from "./settings";
import type { SwitchDef } from "./scripts/api";
import { layoutSwitches, sessionValues } from "./layout/switches";
import { findBlocks, type FencedBlock } from "./vault/markdown";
import { allElements, tableRefs, type TableRef } from "./layout/model";
import { columnValues, findTable } from "./vault/pieces";
import { linkTarget } from "./layout/links";
import { addTo, removeFrom } from "./maps";
import type { CharacterRef, NoteRef, TreeNode } from "./protocol";

export type { CharacterRef, TreeNode } from "./protocol";

/** Folders first, then files, alphabetically. */
export function sortChildren(list: TAbstractFile[]): TAbstractFile[] {
  return [...list].sort((a, b) => Number(b instanceof TFolder) - Number(a instanceof TFolder) || a.name.localeCompare(b.name));
}

/**
 * Whether a vault path is a note of a folder ("" = the vault's top): directly in it, or anywhere
 * under it with `subfolders`. A path test only: it doesn't look at the vault.
 */
export function inFolder(path: string, folder: string, subfolders: boolean): boolean {
  const slash = path.lastIndexOf("/");
  const parent = slash < 0 ? "" : path.slice(0, slash);
  return subfolders ? folder === "" || parent === folder || parent.startsWith(folder + "/") : parent === folder;
}

/** A folder setting as vault paths have it: "" for the vault's top ("/", "", " "), no slashes around it. */
export function vaultFolder(folder: string | undefined): string {
  return normalizePath(folder?.trim() || "/").replace(/^\/+|\/+$/g, "");
}

/** The file a link points to, seen from a note (null: none, or a link with no file, like [[#Heading]]). */
export function linkDest(app: App, link: string, from: string): TFile | null {
  const file = linkTarget(link).file;
  return file ? app.metadataCache.getFirstLinkpathDest(file, from) : null;
}

/** How many notes the code block index reads at once when it is built. */
const INDEX_BATCH = 32;

/** A note's name (its file name without .md): how characters are named. */
export const noteName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");

/**
 * Central service: settings, characters, the session, the vault browser and the action log.
 * Nothing here knows any game rule: those are scripts (Settings → Scripts).
 * Emits "session" when the session changes, "changed" (with the changed note paths) after notes change, "scripts" when scripts
 * are edited, "devices", "server" and "log".
 */
export class Hub extends Events {
  /** note path -> code block languages it contains */
  private blockIndex = new Map<string, Set<string>>();
  /** language (lower case) -> the notes holding a block of it */
  private byLang = new Map<string, Set<string>>();
  /** The notes of folders (see folderNotes), until the vault's files change. */
  private folderCache = new Map<string, NoteRef[]>();
  /** The session switches of the layouts (see switches), until the settings change. */
  private switchCache: SwitchDef[] | null = null;
  /** The vault files of the layouts' script elements (see isPartScript), until the settings change. */
  private partScriptCache: Set<string> | null = null;
  /** The notes the layouts' tables read (see isTableNote), until the settings change. */
  private tableNoteCache: Set<string> | null = null;
  /** DM switches' choices read from tables (`choicesFrom`), by reference, until their note changes. */
  private tableChoices = new Map<string, string[]>();
  /** Last log lines, newest first, for the DM view. */
  recent: string[] = [];

  constructor(public app: App, public settings: HubSettings, private save: () => Promise<void>) {
    super();
  }

  async saveSettings() {
    // (layouts, folders or the ignored text may have changed)
    this.forgetSettings();
    await this.save();
  }

  /** What is worked out from the settings is worked out again. */
  private forgetSettings() {
    this.switchCache = null;
    this.partScriptCache = null;
    this.tableNoteCache = null;
    this.folderCache.clear();
  }

  /** Events; "session" (settings or layouts changed) also drops what is worked out from the settings. */
  trigger(name: string, ...data: unknown[]): void {
    if (name === "session") this.forgetSettings();
    super.trigger(name, ...data);
  }

  // ---------- code block index ----------

  async indexFile(f: TFile): Promise<void> {
    if (f.extension !== "md") return;
    const text = await this.app.vault.cachedRead(f);
    // (opening fences only, on their own line: not the word after a closing one)
    this.setIndexed(f.path, new Set(findBlocks(text).map((b) => b.lang).filter(Boolean)));
  }

  /** A note was deleted: it leaves the code block index. */
  unindex(path: string) {
    this.setIndexed(path, undefined);
  }

  /** A note's languages in both indexes (none: it leaves them). */
  private setIndexed(path: string, langs: Set<string> | undefined) {
    for (const l of this.blockIndex.get(path) ?? []) removeFrom(this.byLang, l.toLowerCase(), path);
    if (!langs?.size) {
      this.blockIndex.delete(path);
      return;
    }
    this.blockIndex.set(path, langs);
    for (const l of langs) addTo(this.byLang, l.toLowerCase(), path);
  }

  /** Indexes every note, INDEX_BATCH files read at a time (one at a time is slow on a large vault). */
  async rebuildIndex(): Promise<void> {
    this.blockIndex.clear();
    this.byLang.clear();
    const files = this.app.vault.getMarkdownFiles();
    for (let i = 0; i < files.length; i += INDEX_BATCH) await Promise.all(files.slice(i, i + INDEX_BATCH).map((f) => this.indexFile(f).catch((e) => console.error(`Player Hub: can't index ${f.path}`, e))));
  }

  /** A note was renamed: it keeps its languages in the code block index. */
  renameIndexed(oldPath: string, newPath: string) {
    const v = this.blockIndex.get(oldPath);
    if (v) {
      this.setIndexed(oldPath, undefined);
      this.setIndexed(newPath, v);
    }
  }

  /** A note was renamed: the notes picked for session switches and the device links follow (saved). */
  renameInSession(oldPath: string, newPath: string) {
    const s = this.settings.session;
    for (const [k, val] of Object.entries(s.values)) if (Array.isArray(val)) s.values[k] = val.map((p) => (p === oldPath ? newPath : p));
    for (const d of Object.values(this.settings.devices)) if (d.characterPath === oldPath) d.characterPath = newPath;
    void this.save();
  }

  /** Each note holding code blocks, with their languages. */
  blockLangs(): [string, Set<string>][] {
    return [...this.blockIndex.entries()];
  }

  /** The notes holding a block of this language (any case), sorted. */
  notesWith(lang: string): string[] {
    return [...(this.byLang.get(lang.trim().toLowerCase()) ?? [])].sort();
  }

  /** Whether a note holds a block of this language (any case): a set lookup. */
  hasBlock(path: string, lang: string): boolean {
    return !!this.byLang.get(lang.trim().toLowerCase())?.has(path);
  }

  /** The notes holding a block of any of these languages, sorted. */
  notesWithAny(langs: string[]): string[] {
    const out = new Set<string>();
    for (const l of langs) for (const p of this.byLang.get(l.trim().toLowerCase()) ?? []) out.add(p);
    return [...out].sort();
  }

  /**
   * The code blocks of these languages (any case) in these notes, in order. `onNote`: each note
   * read, whether it holds one or not (what a call read: its changes refresh the phones).
   */
  async *blocksIn(paths: string[], langs: string[], onNote?: (f: TFile) => void): AsyncGenerator<{ file: TFile; block: FencedBlock }> {
    const want = new Set(langs.map((l) => l.trim().toLowerCase()).filter(Boolean));
    for (const path of paths) {
      const f = this.app.vault.getAbstractFileByPath(path);
      if (!(f instanceof TFile)) continue;
      onNote?.(f);
      for (const block of findBlocks(await this.app.vault.cachedRead(f))) if (want.has(block.lang.toLowerCase())) yield { file: f, block };
    }
  }

  // ---------- folders ----------

  /**
   * The notes of a folder ("" = the vault's top; with subfolders, `group` is the subfolder they are
   * in), sorted by group then title. Notes whose name holds the ignored text are left out. Kept
   * until the vault's files change (`forgetFolders`).
   */
  folderNotes(folder: string, subfolders: boolean): NoteRef[] {
    const root = vaultFolder(folder);
    const key = `${subfolders ? "+" : "-"}${root}`;
    let out = this.folderCache.get(key);
    if (!out) {
      const list: NoteRef[] = [];
      const top = root ? this.app.vault.getAbstractFileByPath(root) : this.app.vault.getRoot();
      const walk = (f: TFolder, group: string) => {
        for (const c of f.children) {
          if (c instanceof TFile && c.extension === "md" && !this.isIgnored(c.path)) list.push({ path: c.path, title: c.basename, group });
          else if (c instanceof TFolder && subfolders) walk(c, group ? `${group}/${c.name}` : c.name);
        }
      };
      if (top instanceof TFolder) walk(top, "");
      out = list.sort((a, b) => a.group.localeCompare(b.group) || a.title.localeCompare(b.title));
      this.folderCache.set(key, out);
    }
    return [...out];
  }

  /** Files were added, removed or renamed (or the ignored text changed): folders are walked again. */
  forgetFolders() {
    this.folderCache.clear();
  }

  // ---------- the player page ----------

  /** The player page: its folder holds the character notes. */
  playerTemplate(): PageTemplate | undefined {
    return this.settings.templates.find((t) => t.player);
  }

  /**
   * The session values as scripts and phones read them (a switch under a toggle that is off reads
   * as off; see sessionValues). Read fresh each time: values may be changed in place.
   */
  sessionValues(): Record<string, unknown> {
    return sessionValues(this.switches(), this.settings.session.values);
  }

  /** The session switches: the parts and elements of the tabs' layouts that the DM toggles. */
  switches(): SwitchDef[] {
    if (!this.switchCache) {
      this.switchCache = layoutSwitches(tabLayouts(this.settings));
      for (const s of this.switchCache) if (s.table) s.choices = this.choicesOf(s.table);
    }
    return this.switchCache;
  }

  /** A column of a note's table as a switch's choices: none until the note is read (then the switches are worked out again). */
  private choicesOf(ref: TableRef): string[] {
    const key = JSON.stringify([ref.note, ref.table ?? 1, ref.heading ?? "", !!ref.flip, ref.column ?? ""]);
    const got = this.tableChoices.get(key);
    if (got) return got;
    this.tableChoices.set(key, []);
    const f = this.app.vault.getAbstractFileByPath(ref.note);
    if (f instanceof TFile)
      void this.app.vault.cachedRead(f).then((md) => {
        const values = columnValues(findTable(md, ref), ref.column);
        if (!values.length) return;
        this.tableChoices.set(key, values);
        this.trigger("session");
      });
    return [];
  }

  /** A note changed (or went): the switch choices read from it are read again. */
  tableNoteChanged(path: string) {
    if (!this.isTableNote(path)) return;
    const prefix = JSON.stringify([path]).slice(0, -1) + ",";
    let any = false;
    for (const k of [...this.tableChoices.keys()]) if (k.startsWith(prefix)) any = this.tableChoices.delete(k) || any;
    if (any) this.trigger("session");
  }

  /** Whether a note is read by a table of the layouts (a data source or a switch's choices): a set lookup. */
  isTableNote(path: string): boolean {
    if (!this.tableNoteCache) {
      const notes = new Set<string>();
      const lists = [...tabLayouts(this.settings).flatMap((l) => l.parts.map((p) => p.elements ?? [])), ...this.settings.menus.map((m) => m.elements), this.settings.globalElements];
      for (const list of lists) for (const r of tableRefs(list)) notes.add(r.note);
      for (const l of tabLayouts(this.settings)) for (const p of l.parts) if (p.dmSwitch?.choicesFrom?.note) notes.add(p.dmSwitch.choicesFrom.note);
      this.tableNoteCache = notes;
    }
    return this.tableNoteCache.has(path);
  }

  /** Whether a vault file is the script file of a layout's script element (a set lookup: runs on every vault change). */
  isPartScript(path: string): boolean {
    if (!this.partScriptCache) {
      const files = new Set<string>();
      for (const l of tabLayouts(this.settings))
        for (const p of l.parts) for (const e of allElements(p.elements ?? [])) if (e.type === "script" && e.file) files.add(e.file);
      this.partScriptCache = files;
    }
    return this.partScriptCache.has(path);
  }

  /** The file a link points to, seen from a note (see linkDest). */
  linkDest(link: string, from: string): TFile | null {
    return linkDest(this.app, link, from);
  }

  // ---------- vault browser ----------

  /** Whether a call made for `player` (null: the DM) may read a note: the DM all, a player their own note and those they may see. */
  mayRead(player: string | null, path: string): boolean {
    return player === null || path === player || this.isVisible(path);
  }

  /** Visibility of a path for players: the closest rule (itself, then its folders, then "/") wins. */
  isVisible(path: string): boolean {
    const rules = this.settings.vaultAccess;
    // The path, then each folder above it ("a/b/c.md", "a/b", "a").
    for (let p = path; p; ) {
      if (p in rules) return rules[p];
      const slash = p.lastIndexOf("/");
      if (slash < 0) break;
      p = p.slice(0, slash);
    }
    return rules["/"] ?? false;
  }

  /** Whether players may open at least one note in the vault browser (stops at the first). */
  hasVisibleNote(): boolean {
    const walk = (folder: TFolder): boolean =>
      folder.children.some((c) => (c instanceof TFolder ? walk(c) : c instanceof TFile && c.extension === "md" && this.isVisible(c.path)));
    return walk(this.app.vault.getRoot());
  }

  /** The folders and notes players may browse. Folders appear only when they hold a visible note. */
  visibleTree(): TreeNode[] {
    const walk = (folder: TFolder): TreeNode[] => {
      const out: TreeNode[] = [];
      for (const child of sortChildren(folder.children)) {
        if (child instanceof TFolder) {
          const kids = walk(child);
          if (kids.length) out.push({ name: child.name, path: child.path, children: kids });
        } else if (child instanceof TFile && child.extension === "md" && this.isVisible(child.path)) {
          out.push({ name: child.basename, path: child.path });
        }
      }
      return out;
    };
    return walk(this.app.vault.getRoot());
  }

  // ---------- characters ----------

  /** The character notes: those of the player page's folder. */
  characters(): CharacterRef[] {
    const t = this.playerTemplate();
    if (!t) return [];
    return this.folderNotes(t.folder, t.subfolders)
      .map((n) => ({ path: n.path, name: n.title }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Whether a note is a character (a note of the player page's folder): a path test, no vault scan. */
  isCharacter(path: string): boolean {
    if (!path.endsWith(".md")) return false;
    const t = this.playerTemplate();
    if (!t) return false;
    return inFolder(path, vaultFolder(t.folder), t.subfolders) && !this.isIgnored(path);
  }

  /** Notes whose name contains the ignored text (Settings → ignore names) are left out of pages and characters. */
  isIgnored(path: string): boolean {
    const ignore = this.settings.ignoreNames.trim().toLowerCase();
    return !!ignore && noteName(path).toLowerCase().includes(ignore);
  }

  /** The characters playing: those linked to a device (and still character notes), by name. */
  activeCharacters(): CharacterRef[] {
    return [...new Set(Object.values(this.settings.devices).flatMap((d) => (d.characterPath ? [d.characterPath] : [])))]
      .filter((p) => this.isCharacter(p) && this.app.vault.getAbstractFileByPath(p) instanceof TFile)
      .map((path) => ({ path, name: noteName(path) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  file(path: string): TFile {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) throw new Error(`Note not found: ${path}`);
    return f;
  }

  // ---------- log ----------

  /** Adds a line to the DM view's recent actions and to the log note. */
  async log(line: string): Promise<void> {
    this.recent.unshift(`${new Date().toLocaleTimeString()} · ${line}`);
    this.recent.length = Math.min(this.recent.length, 50);
    this.trigger("log", line);
    const path = normalizePath(this.settings.logPath || "");
    if (!path || path === "/") return;
    const vault = this.app.vault;
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const entry = `- ${stamp} · ${line}\n`;
    const f = vault.getAbstractFileByPath(path);
    if (f instanceof TFile) await vault.process(f, (t) => (t.endsWith("\n") || t === "" ? t : t + "\n") + entry);
    else {
      const dir = path.split("/").slice(0, -1).join("/");
      if (dir && !vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
      await vault.create(path, `# Log\n\n${entry}`);
    }
  }
}
