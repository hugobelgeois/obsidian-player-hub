import * as obsidian from "obsidian";
import { Notice, TFile, normalizePath } from "obsidian";
import * as markdown from "../vault/markdown";
import * as yaml from "../vault/yaml";
import type { Hub } from "../hub";
import { iconSvg } from "../render/icon";
import { renderMarkdownToHtml, type LinkResolver } from "../render/html";
import { findSection } from "../vault/markdown";
import { langList } from "../layout/model";
import { linkedBlock, linksIn, linkTarget, withLinks } from "../layout/links";
import { ScriptError, type BlockInfo, type HubApi, type ScriptDef, type SwitchDef } from "./api";

/** Modules every script can `require` besides the libraries of the settings. */
const BUILTINS: Record<string, unknown> = { obsidian, markdown, yaml };

export type ScriptKind = "libs" | "actions" | "blocks";

/** Who a call runs for, and what it read and wrote (phones refresh when those notes change). */
interface CallState {
  player: string | null;
  reads: Set<string>;
  writes: Set<string>;
  fileUrl: (path: string) => string;
  resolveLink: LinkResolver;
}

export interface CallResult {
  result: unknown;
  reads: string[];
  writes: string[];
}

const NO_FILES = () => "";

/** The built-in call reading code blocks of notes (elements' data sources). */
export const BLOCKS_ACTION = "@blocks";
/** The built-in calls following [[links]] in code block data, and listing the vault's code block languages. */
export const LINKS_ACTION = "@links";
export const LANGS_ACTION = "@langs";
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

/** Loads and runs the scripts of the settings. */
export class Scripts {
  private modules = new Map<string, { src: string; exports: Record<string, unknown> }>();
  private loading = new Set<string>();
  private fileText = new Map<string, string>();
  private signature = "";
  private queue: Promise<unknown> = Promise.resolve();
  private current: CallState | null = null;
  readonly api: HubApi;
  /** Notes scripts read while answering phones: their changes refresh the phones. */
  readonly watched = new Set<string>();

  constructor(
    private hub: Hub,
    private hooks: { refresh: () => void },
  ) {
    this.api = this.makeApi();
  }

  defs(kind: ScriptKind): ScriptDef[] {
    return this.hub.settings.scripts[kind];
  }

  /** Whether a vault file is the code of a script (its changes reload them). */
  isScriptFile(path: string): boolean {
    return (["libs", "actions", "blocks"] as ScriptKind[]).some((k) => this.defs(k).some((d) => d.file === path));
  }

  // ---------- loading ----------

  /** Reads the code of scripts kept in vault files. */
  private async loadFiles(): Promise<void> {
    const vault = this.hub.app.vault;
    for (const k of ["libs", "actions", "blocks"] as ScriptKind[])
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

  /** Any script changed: every module is loaded again (a library change reaches its users). */
  private checkVersion() {
    let sig = "";
    for (const k of ["libs", "actions", "blocks"] as ScriptKind[]) for (const d of this.defs(k)) sig += `${k}:${d.id}:${d.name}:${d.file ? (this.fileText.get(d.file) ?? "") : d.code}\u0000`;
    if (sig !== this.signature) {
      this.signature = sig;
      this.modules.clear();
    }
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
    const state: CallState = { player, reads: new Set(), writes: new Set(), fileUrl: view?.fileUrl ?? NO_FILES, resolveLink: view?.resolveLink ?? NO_LINKS };
    const go = async (): Promise<CallResult> => {
      const outer = this.current;
      this.current = state;
      try {
        if (name === BLOCKS_ACTION || name === LINKS_ACTION || name === LANGS_ACTION) {
          const a = (args ?? {}) as BlocksArgs & { links?: string[]; from?: string };
          const result =
            name === BLOCKS_ACTION ? await this.blocks(a, player) : name === LANGS_ACTION ? this.langs(player) : await this.links((a.links ?? []).map(String), String(a.note ?? ""), player);
          if (player !== null) for (const p of state.reads) this.watched.add(p);
          return { result, reads: [...state.reads], writes: [...state.writes] };
        }
        await this.loadFiles();
        this.checkVersion();
        const d = this.defs("actions").find((x) => x.name === name);
        if (!d) throw new ScriptError(`No action named "${name}" (Settings → Scripts → Actions).`, 404);
        const mod = this.evaluate("actions", d);
        if (typeof mod.run !== "function") throw new ScriptError(`Action "${name}" has no run(args, player) function.`, 500);
        const result = await (mod.run as (a: unknown, p: string | null) => unknown)(args ?? {}, player);
        if (player !== null) for (const p of state.reads) this.watched.add(p);
        return { result: result ?? null, reads: [...state.reads], writes: [...state.writes] };
      } finally {
        this.current = outer;
        if (outer) {
          for (const p of state.reads) outer.reads.add(p);
          for (const p of state.writes) outer.writes.add(p);
        }
      }
    };
    if (this.current) return go();
    const p = this.queue.then(go);
    this.queue = p.catch(() => undefined);
    return p;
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
    const may = (p: string) => player === null || p === player || this.hub.isVisible(p);
    let paths: string[];
    if (from === "note") paths = a.note && may(a.note) ? [a.note] : [];
    else if (from === "switch") {
      const v = this.api.values[String(a.key ?? "").trim()];
      paths = Array.isArray(v) ? v.map(String) : typeof v === "string" && v ? [v] : [];
    } else {
      const folder = normalizePath(a.folder?.trim() || "/").replace(/^\/$/, "");
      paths = [...new Set(langs.flatMap((l) => this.hub.notesWith(l)))].sort().filter((p) => may(p) && (!folder || p.startsWith(folder + "/")));
    }
    const out: unknown[] = [];
    for (const path of paths) {
      const f = this.hub.app.vault.getAbstractFileByPath(path);
      if (!(f instanceof TFile)) continue;
      this.track("reads", f.path);
      const text = await this.hub.app.vault.cachedRead(f);
      for (const b of markdown.findBlocks(text).filter((x) => langs.includes(x.lang.toLowerCase()))) {
        const block = { lang: b.lang, note: f.path, source: b.body };
        let v: unknown = a.view?.trim() ? (await this.call(a.view.trim(), { block }, player)).result : (yaml.parseLooseYaml(b.body) ?? null);
        // The block's YAML: its [[links]] to notes holding a code block bring that block's fields.
        if (!a.view?.trim()) v = withLinks(v, await this.links([...linksIn(v)], f.path, player));
        if (v && typeof v === "object" && !Array.isArray(v)) v = { note: f.path, title: f.basename, ...(v as object) };
        if (v !== null && v !== undefined) out.push(v);
        if (from === "note") return v ?? null;
        if (a.limit && out.length >= a.limit) return out;
      }
    }
    return from === "note" ? null : out;
  }

  /**
   * The built-in "@links" call (and links in "@blocks"): for each [[link]], the fields of the code
   * block it points to (see layout/links.ts), or null. A player follows links only to notes they may see.
   */
  private async links(links: string[], from: string, player: string | null): Promise<Record<string, unknown>> {
    const out: Record<string, unknown> = {};
    for (const l of links) {
      const { file, part } = linkTarget(l);
      const dest = file ? this.hub.app.metadataCache.getFirstLinkpathDest(file, from) : this.hub.app.vault.getAbstractFileByPath(from);
      if (!(dest instanceof TFile) || dest.extension !== "md") continue;
      if (player !== null && dest.path !== player && !this.hub.isVisible(dest.path)) continue;
      this.track("reads", dest.path);
      const v = linkedBlock(await this.hub.app.vault.cachedRead(dest), part, (t) => yaml.parseLooseYaml(t));
      if (v && typeof v === "object" && !Array.isArray(v)) out[l] = v;
    }
    return out;
  }

  /** The built-in "@langs" call: the code block languages of the vault's notes (that the player may see), with how many notes hold each. */
  private langs(player: string | null): { lang: string; notes: number }[] {
    const count = new Map<string, number>();
    for (const [path, langs] of this.hub.blockLangs())
      if (player === null || path === player || this.hub.isVisible(path)) for (const l of langs) count.set(l, (count.get(l) ?? 0) + 1);
    return [...count].map(([lang, notes]) => ({ lang, notes })).sort((a, b) => b.notes - a.notes || a.lang.localeCompare(b.lang));
  }

  /** After a note changed: each action's `onModify(path)`, if it has one. */
  async modified(path: string): Promise<void> {
    for (const d of this.defs("actions")) {
      const run = async () => {
        const prev = this.current;
        this.current = { player: null, reads: new Set(), writes: new Set(), fileUrl: NO_FILES, resolveLink: NO_LINKS };
        try {
          await this.loadFiles();
          this.checkVersion();
          const mod = this.evaluate("actions", d);
          if (typeof mod.onModify === "function") await (mod.onModify as (p: string) => unknown)(path);
        } finally {
          this.current = prev;
        }
      };
      const p = this.queue.then(run);
      this.queue = p.catch(() => undefined);
      await p.catch((e) => console.error(`Player Hub: action "${d.name}" onModify:`, e));
    }
  }

  /** Whether some action reacts to note changes. */
  hasModifyHooks(): boolean {
    try {
      this.checkVersion();
      return this.defs("actions").some((d) => {
        try {
          return typeof this.evaluate("actions", d).onModify === "function";
        } catch {
          return false;
        }
      });
    } catch {
      return false;
    }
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
      await this.loadFiles();
      this.checkVersion();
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
      name: (path) => hub.characterName(path),
      get values() {
        return sessionValues(hub.switches(), hub.settings.session.values);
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
        const f = normalizePath(folder || "/").replace(/^\/$/, "");
        return app.vault.getMarkdownFiles().filter((x) => {
          const parent = x.parent?.path === "/" ? "" : (x.parent?.path ?? "");
          return f === "" ? subfolders || parent === "" : subfolders ? parent === f || parent.startsWith(f + "/") : parent === f;
        });
      },
      frontmatter(path) {
        const f = file(path);
        self.track("reads", f.path);
        const fm = { ...(app.metadataCache.getFileCache(f)?.frontmatter ?? {}) } as Record<string, unknown>;
        delete fm.position;
        return fm;
      },
      resolve(link, from = "") {
        const target = link.replace(/^!?\[\[|\]\]$/g, "").split("|")[0].split("#")[0].trim();
        return target ? (app.metadataCache.getFirstLinkpathDest(target, from)?.path ?? null) : null;
      },
      watch: (...paths) => {
        for (const p of paths) self.track("reads", p);
      },
      notesWith: (lang) => hub.notesWith(lang),
      async render(what) {
        const st = self.current;
        let md = what.markdown ?? "";
        let source = what.sourcePath ?? what.path ?? "";
        if (what.path !== undefined && what.markdown === undefined) {
          const f = file(what.path);
          self.track("reads", f.path);
          const text = await app.vault.cachedRead(f);
          const s = findSection(text, [""]);
          md = s ? text.slice(s.start) : text;
          source = f.path;
        }
        return renderMarkdownToHtml(app, md, source, st?.fileUrl ?? NO_FILES, st?.resolveLink ?? NO_LINKS);
      },
      icon: (name, size) => iconSvg(name, size),
      call: async (name, args, player) => (await self.call(name, args, player === undefined ? (self.current?.player ?? null) : player)).result,
      log: (text) => hub.log(text),
      notice: (text) => void new Notice(text),
      refresh: () => self.hooks.refresh(),
      error: (message, status = 400) => new ScriptError(message, status),
    };
  }
}

/** A switch's value when it is off (or under a toggle that is off). */
function offValue(kind: SwitchDef["kind"]): unknown {
  return kind === "toggle" ? false : kind === "notes" ? [] : "";
}

/** The session values as scripts read them: a switch under a toggle that is off reads as off. */
export function sessionValues(switches: SwitchDef[], raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  const byKey = new Map(switches.map((s) => [s.key, s]));
  const on = (key: string, seen: Set<string>): boolean => {
    const s = byKey.get(key);
    if (!s || seen.has(key)) return true;
    seen.add(key);
    if (s.kind === "toggle" && raw[key] !== true) return false;
    return s.parent ? on(s.parent, seen) : true;
  };
  for (const s of switches) {
    const shown = !s.parent || on(s.parent, new Set([s.key]));
    out[s.key] = shown && raw[s.key] !== undefined ? raw[s.key] : offValue(s.kind);
  }
  return out;
}

/** The languages a block view draws. */
export function langsOf(d: ScriptDef): string[] {
  return d.name
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
