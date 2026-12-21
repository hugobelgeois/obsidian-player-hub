/** Minimal in-memory stand-in for the Obsidian API, enough for Hub + Actions. */
import { parse, stringify } from "yaml";

export const parseYaml = (s: string) => parse(s);
export const stringifyYaml = (o: unknown) => stringify(o);
export const normalizePath = (p: string) => p.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\/|\/$/g, "");
export class Notice {
  constructor(public message: string) {}
}

export class TAbstractFile {
  constructor(public path: string) {}
}
export class TFile extends TAbstractFile {
  get basename() {
    return this.path.split("/").pop()!.replace(/\.[^.]+$/, "");
  }
  get stat() {
    return { mtime: 0, ctime: 0, size: 0 };
  }
  get extension() {
    return this.path.split(".").pop()!;
  }
  get parent() {
    const p = this.path.split("/").slice(0, -1).join("/");
    return { path: p || "/" };
  }
}

export class TFolder extends TAbstractFile {
  children: TAbstractFile[] = [];
  get name() {
    return this.path.split("/").pop() ?? "";
  }
}

export class Events {
  private handlers = new Map<string, ((...a: unknown[]) => void)[]>();
  on(name: string, cb: (...a: unknown[]) => void) {
    this.handlers.set(name, [...(this.handlers.get(name) ?? []), cb]);
    return { name, cb };
  }
  trigger(name: string, ...args: unknown[]) {
    for (const cb of this.handlers.get(name) ?? []) cb(...args);
  }
}

export class MemoryVault {
  files = new Map<string, string>();
  constructor(init: Record<string, string>) {
    for (const [k, v] of Object.entries(init)) this.files.set(k, v);
  }
  getAbstractFileByPath(p: string) {
    if (this.files.has(p)) return new TFile(p);
    return this.folders().get(p) ?? null;
  }
  getRoot() {
    return this.folders().get("")!;
  }
  /** Folder tree built from the file paths. */
  private folders() {
    const map = new Map<string, TFolder>([["", new TFolder("")]]);
    const folder = (p: string): TFolder => {
      let f = map.get(p);
      if (!f) {
        f = new TFolder(p);
        map.set(p, f);
        folder(p.split("/").slice(0, -1).join("/")).children.push(f);
      }
      return f;
    };
    for (const path of this.files.keys()) folder(path.split("/").slice(0, -1).join("/")).children.push(new TFile(path));
    return map;
  }
  getMarkdownFiles() {
    return [...this.files.keys()].filter((p) => p.endsWith(".md")).map((p) => new TFile(p));
  }
  async read(f: TFile) {
    return this.files.get(f.path)!;
  }
  cachedRead = this.read;
  async process(f: TFile, fn: (t: string) => string) {
    const out = fn(this.files.get(f.path)!);
    this.files.set(f.path, out);
    return out;
  }
  async create(p: string, t: string) {
    this.files.set(p, t);
  }
  async createFolder() {}
}

export function mockApp(files: Record<string, string>) {
  const vault = new MemoryVault(files);
  return {
    vault,
    metadataCache: {
      getFileCache: (f: TFile) => {
        const m = /^---\n([\s\S]*?)\n---/.exec(vault.files.get(f.path) ?? "");
        return { frontmatter: m ? parse(m[1]) : undefined };
      },
      getFirstLinkpathDest: (target: string) => {
        const hit = [...vault.files.keys()].find((p) => p === `${target}.md` || p.split("/").pop() === `${target}.md`);
        return hit ? new TFile(hit) : null;
      },
    },
  };
}

// Unused by the tested code paths.
export class Plugin {}
export class Modal {}
export class FuzzySuggestModal {}
export class ItemView {}
export class PluginSettingTab {}
export class Setting {}
export class Component {}
export class MarkdownRenderChild {}
export class MarkdownRenderer {}
export class FileSystemAdapter {}

/** No icons in tests. */
export function getIcon(_id: string): SVGSVGElement | null {
  return null;
}
