import * as obsidian from "obsidian";
import { Notice, TFile, normalizePath } from "obsidian";
import * as markdown from "../vault/markdown";
import * as yaml from "../vault/yaml";
import type { Hub } from "../hub";
import { iconSvg } from "../render/icon";
import { renderMarkdownToHtml, type LinkResolver } from "../render/html";
import { frontmatterEnd } from "../vault/markdown";
import { BLOCKS_ACTION, LANGS_ACTION, LINKS_ACTION, TABLE_ACTION, langList, type TableRef } from "../layout/model";
import { findTable } from "../vault/pieces";
import { linkedBlock, linksIn, linkTarget, withLinks } from "../layout/links";
import { inFolder, noteName, vaultFolder } from "../hub";
import type { CallResult } from "../protocol";
import { serialQueue } from "../queue";
import { count, dropOldest } from "../maps";
import { SCRIPT_KINDS as KINDS, type ScriptKind } from "../settings";
import { ScriptError, type BlockInfo, type HubApi, type ScriptDef } from "./api";

/** A button an action adds to the DM view. */
export interface DmButton {
  action: string;
  label: string;
  icon: string;
  /** What the action is given (default: nothing). */
  args?: Record<string, unknown>;
}

export { sessionValues } from "../layout/switches";

/** Modules every script can `require` besides the libraries of the settings. */
const BUILTINS: Record<string, unknown> = { obsidian, markdown, yaml };

export type { ScriptKind } from "../settings";

/** Who a call runs for, and what it read and wrote (phones refresh when those notes change). */
interface CallState {
  player: string | null;
  reads: Set<string>;
  writes: Set<string>;
  fileUrl: (path: string) => string;
  resolveLink: LinkResolver;
}

export type { CallResult } from "../protocol";

const NO_FILES = () => "";

/** A new call's state: who it runs for, nothing read or written yet. */
function callState(player: string | null, view?: { fileUrl: (p: string) => string; resolveLink: LinkResolver }): CallState {
  return { player, reads: new Set(), writes: new Set(), fileUrl: view?.fileUrl ?? NO_FILES, resolveLink: view?.resolveLink ?? NO_LINKS };
}

interface BlocksArgs {
  lang: string;
  /** At most this many blocks (notes, switch). */
  limit?: number;
  from?: "note" | "notes" | "switch";
  note?: string;
  key?: string;
  folder?: string;
  view?: string;
}
const NO_LINKS: LinkResolver = () => null;
/** How many phone calls' reads are kept (see Scripts.watch). */
const WATCHED_CALLS = 500;

/** Loads and runs the scripts of the settings. */
export class Scripts {
  private modules = new Map<string, { src: string; exports: Record<string, unknown> }>();
  private loading = new Set<string>();
  private fileText = new Map<string, string>();
  /** The scripts as the loaded modules were made from: kind, id, name, file, code (each string kept, compared one by one). */
  private loaded: string[] = [];
  /** Script files must be read again (a script or its file changed). */
  private filesStale = true;
  /** Actions (and onModify hooks) run one at a time. */
  private serial = serialQueue();
  private current: CallState | null = null;
  readonly api: HubApi;
  /**
   * Notes scripts read while answering phones, by call (player, name, arguments): the latest reads
   * of the latest WATCHED_CALLS calls. Their changes refresh the phones (see `isWatched`).
   */
  private watchedBy = new Map<string, string[]>();
  /** Note -> how many of those calls read it. */
  private watchCount = new Map<string, number>();

  constructor(
    private hub: Hub,
    private hooks: { refresh: () => void; menu?: (id: string, vars: Record<string, unknown>) => void },
  ) {
    this.api = this.makeApi();
  }

  defs(kind: ScriptKind): ScriptDef[] {
    return this.hub.settings.scripts[kind];
  }

  /** The vault files scripts are kept in (see isScriptFile), until the scripts change (`invalidate`). */
  private scriptFiles: Set<string> | null = null;

  /** Whether a vault file is the code of a script (its changes reload them): a set lookup, it runs on every vault change. */
  isScriptFile(path: string): boolean {
    this.scriptFiles ??= new Set(KINDS.flatMap((k) => this.defs(k).flatMap((d) => (d.file ? [d.file] : []))));
    return this.scriptFiles.has(path);
  }

  /** Scripts or their files changed: files are read again and modules made again at the next run. */
  invalidate() {
    this.filesStale = true;
    this.scriptFiles = null;
  }

  // ---------- loading ----------

  /** Reads the code of scripts kept in vault files. */
  private async loadFiles(): Promise<void> {
    const vault = this.hub.app.vault;
    for (const k of KINDS)
      for (const d of this.defs(k)) {
        if (!d.file) continue;
        const f = vault.getAbstractFileByPath(normalizePath(d.file));
        if (f instanceof TFile) this.fileText.set(d.file, await vault.cachedRead(f));
        else this.fileText.delete(d.file);
      }
  }

  private source(d: ScriptDef): string {
    if (!d.file) return d.code;
    const t = this.fileText.get(d.file);
    if (t === undefined) throw new ScriptError(`Script file not found: ${d.file}`, 500);
    return t;
  }

  /**
   * Any script changed: every module is loaded again (a library change reaches its users). Compares
   * the scripts one by one with those the modules were made from (no copy of all their code).
   */
  private checkVersion() {
    const now: string[] = [];
    for (const k of KINDS) for (const d of this.defs(k)) now.push(k, d.id, d.name, d.file ?? "", d.file ? "" : d.code);
    if (now.length === this.loaded.length && now.every((x, i) => x === this.loaded[i])) return;
    this.loaded = now;
    this.modules.clear();
    this.scriptFiles = null;
    // (a script may name another file)
    this.filesStale = true;
  }

  /** Before running scripts: modules up to date, script files read when they may have changed. */
  private async prepare() {
    this.checkVersion();
    if (!this.filesStale) return;
    this.filesStale = false;
    await this.loadFiles();
    this.modules.clear();
  }

  private evaluate(kind: ScriptKind, d: ScriptDef): Record<string, unknown> {
    const key = `${kind}:${d.id}`;
    const hit = this.modules.get(key);
    const src = this.source(d);
    if (hit && hit.src === src) return hit.exports;
    const label = `${kind === "libs" ? "Library" : kind === "actions" ? "Action" : "Block view"} "${d.name}"`;
    if (this.loading.has(key)) throw new ScriptError(`${label}: circular require.`, 500);
    this.loading.add(key);
    try {
      const module = { exports: {} as Record<string, unknown> };
      new Function("exports", "require", "module", "hub", src)(module.exports, (name: string) => this.require(name), module, this.api);
      this.modules.set(key, { src, exports: module.exports });
      return module.exports;
    } catch (e) {
      if (e instanceof ScriptError && /^(Library|Action|Block view) /.test(e.message)) throw e;
      throw new ScriptError(`${label}: ${(e as Error).message}`, 500);
    } finally {
      this.loading.delete(key);
    }
  }

  /** Whether a call made for a phone lately read this note (its changes must reach the phones). */
  isWatched(path: string): boolean {
    return this.watchCount.has(path);
  }

  /** Records what a phone's call read, in place of what the same call read before. */
  private watch(player: string, name: string, args: unknown, reads: Set<string>) {
    let key: string;
    try {
      key = `${player}\n${name}\n${JSON.stringify(args ?? null)}`;
    } catch {
      key = `${player}\n${name}`;
    }
    const drop = (k: string) => {
      for (const p of this.watchedBy.get(k) ?? []) count(this.watchCount, p, -1);
      this.watchedBy.delete(k);
    };
    drop(key);
    if (reads.size) {
      this.watchedBy.set(key, [...reads]);
      for (const p of reads) count(this.watchCount, p, 1);
    }
    // The oldest calls go first (a page on screen calls again whenever it is drawn).
    dropOldest(this.watchedBy, WATCHED_CALLS, drop);
  }

  /** `require(name)` inside a script. */
  require(name: string): unknown {
    if (name in BUILTINS) return BUILTINS[name];
    const d = this.defs("libs").find((x) => x.name === name);
    if (!d) throw new ScriptError(`No library named "${name}" (Settings → Scripts → Libraries).`, 500);
    return this.evaluate("libs", d);
  }

  // ---------- actions ----------

  /**
   * Runs an action for `player` (null: the DM). Actions run one at a time; an action calling another
   * runs it at once, inside its own turn.
   */
  call(name: string, args: unknown, player: string | null, view?: { fileUrl: (p: string) => string; resolveLink: LinkResolver }): Promise<CallResult> {
    const state = callState(player, view);
    const go = async (): Promise<CallResult> => {
      const outer = this.current;
      this.current = state;
      try {
        const result = await this.run(name, args, player);
        if (player !== null && !outer) this.watch(player, name, args, state.reads);
        return { result, reads: [...state.reads], writes: [...state.writes] };
      } finally {
        this.current = outer;
        if (outer) {
          for (const p of state.reads) outer.reads.add(p);
          for (const p of state.writes) outer.writes.add(p);
        }
      }
    };
    return this.current ? go() : this.serial(go);
  }

  /** What a call returns: a built-in call ("@blocks", "@links", "@langs") or an action's run(args, player). */
  private async run(name: string, args: unknown, player: string | null): Promise<unknown> {
    const a = (args ?? {}) as BlocksArgs & { links?: unknown[] };
    if (name === BLOCKS_ACTION) return this.blocks(a, player);
    if (name === LANGS_ACTION) return this.langs(player);
    if (name === LINKS_ACTION) return this.links((a.links ?? []).map(String), String(a.note ?? ""), player);
    if (name === TABLE_ACTION) return this.table(a as unknown as TableRef, player);
    await this.prepare();
    const d = this.defs("actions").find((x) => x.name === name);
    if (!d) throw new ScriptError(`No action named "${name}" (Settings → Scripts → Actions).`, 404);
    const mod = this.evaluate("actions", d);
    if (typeof mod.run !== "function") throw new ScriptError(`Action "${name}" has no run(args, player) function.`, 500);
    return (await (mod.run as (a: unknown, p: string | null) => unknown)(args ?? {}, player)) ?? null;
  }

  /**
   * The built-in "@blocks" call (elements' data sources, see DataSource in layout/model.ts): the
   * ```lang code blocks of a note, of the notes holding one, or of the notes the DM picked for a
   * session switch. A player gets only their own note, notes they may see, and the DM's picks.
   */
  private async blocks(a: BlocksArgs, player: string | null): Promise<unknown> {
    const langs = langList(String(a?.lang ?? "")).map((l) => l.toLowerCase());
    if (!langs.length) throw new ScriptError("A data source needs a code block language.", 400);
    const from = a.from ?? "note";
    let paths: string[];
    if (from === "note") paths = a.note && this.hub.mayRead(player, a.note) ? [a.note] : [];
    else if (from === "switch") {
      const v = this.api.values[String(a.key ?? "").trim()];
      paths = Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : [];
    } else {
      const folder = vaultFolder(a.folder);
      paths = this.hub.notesWithAny(langs).filter((p) => this.hub.mayRead(player, p) && inFolder(p, folder, true));
    }
    const view = a.view?.trim();
    const out: unknown[] = [];
    // (blocks of many notes often link the same notes: each is read once)
    const linked = new Map<string, unknown>();
    for await (const { file: f, block: b } of this.hub.blocksIn(paths, langs, (f) => this.track("reads", f.path))) {
      const block = { lang: b.lang, note: f.path, source: b.body };
      let v: unknown = view ? (await this.call(view, { block }, player)).result : (yaml.parseLooseYaml(b.body) ?? null);
      // The block's YAML: its [[links]] to notes holding a code block bring that block's fields.
      if (!view) v = withLinks(v, await this.links([...linksIn(v)], f.path, player, linked));
      if (v && typeof v === "object" && !Array.isArray(v)) v = { note: f.path, title: f.basename, ...(v as object) };
      if (v !== null && v !== undefined) out.push(v);
      if (from === "note") return v ?? null;
      if (a.limit && out.length >= a.limit) return out;
    }
    return from === "note" ? null : out;
  }

  /**
   * The built-in "@links" call (and links in "@blocks"): for each [[link]], the fields of the code
   * block it points to (see layout/links.ts), or null. A player follows links only to notes they may see.
   * `memo`: blocks already read (note#part), shared by the calls of one "@blocks" (each use gets a copy).
   */
  private async links(links: string[], from: string, player: string | null, memo = new Map<string, unknown>()): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const l of links) {
      const { file, part } = linkTarget(l);
      const dest = file ? this.hub.linkDest(l, from) : this.hub.app.vault.getAbstractFileByPath(from);
      if (!(dest instanceof TFile) || dest.extension !== "md") continue;
      if (!this.hub.mayRead(player, dest.path)) continue;
      this.track("reads", dest.path);
      const key = `${dest.path}#${part}`;
      let v: unknown;
      if (memo.has(key)) v = structuredClone(memo.get(key));
      else memo.set(key, (v = linkedBlock(await this.hub.app.vault.cachedRead(dest), part, (t) => yaml.parseLooseYaml(t))));
      if (v && typeof v === "object" && !Array.isArray(v)) out[l] = v;
    }
    return out;
  }

  /**
   * The built-in "@table" call (data sources reading a table): the rows of a note's table, keyed
   * by header, or null. A player reads notes they may see, and the notes the layouts' tables name
   * (the DM chose to show them).
   */
  private async table(ref: TableRef, player: string | null): Promise<Record<string, string>[] | null> {
    const path = String(ref?.note ?? "").trim();
    const f = this.hub.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile) || f.extension !== "md") return null;
    if (!this.hub.mayRead(player, path) && !this.hub.isTableNote(path)) return null;
    this.track("reads", path);
    return findTable(await this.hub.app.vault.cachedRead(f), ref)?.rows ?? null;
  }

  /** The built-in "@langs" call: the code block languages of the vault's notes (that the player may see), with how many notes hold each. */
  private langs(player: string | null): { lang: string; notes: number }[] {
    const count = new Map<string, number>();
    for (const [path, langs] of this.hub.blockLangs())
      if (this.hub.mayRead(player, path)) for (const l of langs) count.set(l, (count.get(l) ?? 0) + 1);
    return [...count].map(([lang, notes]) => ({ lang, notes })).sort((a, b) => b.notes - a.notes || a.lang.localeCompare(b.lang));
  }

  /** After a note changed: each action's `onModify(path)`, if it has one (all in one turn of the queue). */
  async modified(path: string): Promise<void> {
    await this.serial(async () => {
      await this.prepare();
      for (const d of this.withOnModify()) {
        const prev = this.current;
        this.current = callState(null);
        try {
          await (this.evaluate("actions", d).onModify as (p: string) => unknown)(path);
        } catch (e) {
          console.error(`Player Hub: action "${d.name}" onModify:`, e);
        } finally {
          this.current = prev;
        }
      }
    }).catch((e) => console.error("Player Hub: onModify:", e));
  }

  /** The actions that react to note changes (`onModify`); those that fail to load are left out. */
  modifyHooks(): ScriptDef[] {
    this.checkVersion();
    return this.withOnModify();
  }

  /**
   * The buttons actions add to the DM view (`exports.dmButton = { label, icon?, args? }`, or a list
   * of them): each runs its action as the DM with its `args` (default: none). Those that fail to load
   * are left out.
   */
  dmButtons(): DmButton[] {
    this.checkVersion();
    const out: DmButton[] = [];
    for (const d of this.defs("actions")) {
      let b: unknown;
      try {
        b = this.evaluate("actions", d).dmButton;
      } catch {
        continue;
      }
      for (const one of Array.isArray(b) ? b : [b]) {
        if (!one || typeof one !== "object") continue;
        const { label, icon, args } = one as { label?: unknown; icon?: unknown; args?: unknown };
        out.push({
          action: d.name,
          label: typeof label === "string" && label.trim() ? label : d.name,
          icon: typeof icon === "string" && icon ? icon : "play",
          ...(args && typeof args === "object" && !Array.isArray(args) ? { args: args as Record<string, unknown> } : {}),
        });
      }
    }
    return out;
  }

  /** The actions with an `onModify` (modules as they are: call checkVersion or prepare first). */
  private withOnModify(): ScriptDef[] {
    return this.defs("actions").filter((d) => {
      try {
        return typeof this.evaluate("actions", d).onModify === "function";
      } catch {
        return false;
      }
    });
  }

  // ---------- block views ----------

  /** The block view drawing this language. */
  blockFor(lang: string): ScriptDef | undefined {
    return this.defs("blocks").find((d) => langsOf(d).includes(lang));
  }

  async renderBlock(lang: string, source: string, el: HTMLElement, info: BlockInfo): Promise<void> {
    const d = this.blockFor(lang);
    if (!d) {
      el.createDiv({ cls: "player-hub-muted", text: `No block view draws "${lang}" blocks any more (Settings → Scripts → Block views).` });
      return;
    }
    try {
      await this.prepare();
      const mod = this.evaluate("blocks", d);
      if (typeof mod.render !== "function") throw new ScriptError(`Block view "${d.name}" has no render(el, source, info) function.`);
      await (mod.render as (el: HTMLElement, s: string, i: BlockInfo) => unknown)(el, source, info);
    } catch (e) {
      el.empty();
      el.createDiv({ cls: "player-hub-error", text: (e as Error).message });
      console.error(e);
    }
  }

  // ---------- the API ----------

  private track(kind: "reads" | "writes", path: string) {
    this.current?.[kind].add(path);
  }

  private makeApi(): HubApi {
    const hub = this.hub;
    const app = hub.app;
    const self = this;
    const file = (path: string): TFile => {
      const f = app.vault.getAbstractFileByPath(normalizePath(path));
      if (!(f instanceof TFile)) throw new ScriptError(`Note not found: ${path}`, 404);
      return f;
    };
    return {
      app,
      players: () => hub.characters(),
      active: () => hub.activeCharacters(),
      name: (path) => noteName(path),
      get values() {
        return hub.sessionValues();
      },
      async setValue(key, value) {
        hub.settings.session.values[key] = value;
        await hub.saveSettings();
        hub.trigger("session");
      },
      state: {
        get: <T>(key: string) => hub.settings.state[key] as T | undefined,
        async set(key, value) {
          hub.settings.state[key] = value;
          await hub.saveSettings();
        },
        async delete(key) {
          delete hub.settings.state[key];
          await hub.saveSettings();
        },
      },
      async read(path) {
        const f = file(path);
        self.track("reads", f.path);
        return app.vault.read(f);
      },
      async process(path, fn) {
        const f = file(path);
        self.track("reads", f.path);
        self.track("writes", f.path);
        return app.vault.process(f, fn);
      },
      file,
      exists: (path) => app.vault.getAbstractFileByPath(normalizePath(path)) instanceof TFile,
      files(folder, subfolders = true) {
        const f = vaultFolder(folder);
        return app.vault.getMarkdownFiles().filter((x) => inFolder(x.path, f, subfolders));
      },
      frontmatter(path) {
        const f = file(path);
        self.track("reads", f.path);
        const fm = { ...(app.metadataCache.getFileCache(f)?.frontmatter ?? {}) } as Record<string, unknown>;
        delete fm.position;
        return fm;
      },
      resolve: (link, from = "") => hub.linkDest(link, from)?.path ?? null,
      watch: (...paths) => {
        for (const p of paths) self.track("reads", p);
      },
      notesWith: (lang) => hub.notesWith(lang),
      hasBlock: (path, lang) => hub.hasBlock(path, lang),
      async render(what) {
        const st = self.current;
        let md = what.markdown ?? "";
        let source = what.sourcePath ?? what.path ?? "";
        if (what.path !== undefined && what.markdown === undefined) {
          const f = file(what.path);
          self.track("reads", f.path);
          const text = await app.vault.cachedRead(f);
          md = text.slice(frontmatterEnd(text));
          source = f.path;
        }
        // What the blocks calculate depends on that note too.
        const active = what.activeNote === undefined ? undefined : file(what.activeNote).path;
        if (active) self.track("reads", active);
        return renderMarkdownToHtml(app, md, source, st?.fileUrl ?? NO_FILES, st?.resolveLink ?? NO_LINKS, undefined, active);
      },
      icon: (name, size) => iconSvg(name, size),
      call: async (name, args, player) => (await self.call(name, args, player === undefined ? (self.current?.player ?? null) : player)).result,
      log: (text) => hub.log(text),
      notice: (text) => void new Notice(text),
      refresh: () => self.hooks.refresh(),
      menu: (id, vars) => {
        if (!self.hooks.menu) throw new ScriptError("Menus can't open here.");
        self.hooks.menu(id, vars ?? {});
      },
      error: (message, status = 400) => new ScriptError(message, status),
    };
  }
}

/** The languages a block view draws. */
export function langsOf(d: ScriptDef): string[] {
  return langList(d.name);
}
