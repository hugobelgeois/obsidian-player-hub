import { Events, TFile, TFolder, normalizePath, type App, type TAbstractFile } from "obsidian";
import type { HubSettings, PageTemplate } from "./settings";
import type { SwitchDef } from "./scripts/api";
import { layoutSwitches } from "./layout/switches";
import { findBlocks } from "./vault/markdown";

export interface TreeNode {
  name: string;
  path: string;
  children?: TreeNode[];
}

/** Folders first, then files, alphabetically. */
export function sortChildren(list: TAbstractFile[]): TAbstractFile[] {
  return [...list].sort((a, b) => Number(b instanceof TFolder) - Number(a instanceof TFolder) || a.name.localeCompare(b.name));
}

export interface CharacterRef {
  path: string;
  name: string;
}

/**
 * Central service: settings, characters, the session, the vault browser and the action log.
 * Nothing here knows any game rule: those are scripts (Settings → Scripts).
 * Emits "session" when the session changes, "changed" after notes change, "scripts" when scripts
 * are edited, "devices", "server" and "log".
 */
export class Hub extends Events {
  /** note path -> code block languages it contains */
  private blockIndex = new Map<string, Set<string>>();
  /** Last log lines, newest first, for the DM view. */
  recent: string[] = [];

  constructor(public app: App, public settings: HubSettings, private save: () => Promise<void>) {
    super();
  }

  async saveSettings() {
    await this.save();
  }

  // ---------- code block index ----------

  async indexFile(f: TFile): Promise<void> {
    if (f.extension !== "md") return;
    const text = await this.app.vault.cachedRead(f);
    // (opening fences only, on their own line: not the word after a closing one)
    const langs = new Set(findBlocks(text).map((b) => b.lang).filter(Boolean));
    if (langs.size) this.blockIndex.set(f.path, langs);
    else this.blockIndex.delete(f.path);
  }

  async rebuildIndex(): Promise<void> {
    this.blockIndex.clear();
    for (const f of this.app.vault.getMarkdownFiles()) await this.indexFile(f);
  }

  /** A note was renamed: the index, the session and the device links follow. */
  renameIndexed(oldPath: string, newPath: string) {
    const v = this.blockIndex.get(oldPath);
    if (v) {
      this.blockIndex.delete(oldPath);
      this.blockIndex.set(newPath, v);
    }
    const s = this.settings.session;
    s.activePlayers = s.activePlayers.map((p) => (p === oldPath ? newPath : p));
    for (const [k, val] of Object.entries(s.values)) if (Array.isArray(val)) s.values[k] = val.map((p) => (p === oldPath ? newPath : p));
    for (const d of Object.values(this.settings.devices)) if (d.characterPath === oldPath) d.characterPath = newPath;
    void this.save();
  }

  /** Each note holding code blocks, with their languages. */
  blockLangs(): [string, Set<string>][] {
    return [...this.blockIndex.entries()];
  }

  notesWith(lang: string): string[] {
    const want = lang.toLowerCase();
    return [...this.blockIndex.entries()].filter(([, l]) => [...l].some((x) => x.toLowerCase() === want)).map(([p]) => p).sort();
  }

  // ---------- the player page ----------

  /** The player page: its folder holds the character notes. */
  playerTemplate(): PageTemplate | undefined {
    return this.settings.templates.find((t) => t.player);
  }

  /** The characters are the notes of the player page's folder. */
  syncPlayersFolder(): void {
    const t = this.playerTemplate();
    if (!t) return;
    this.settings.playersFolder = t.folder;
    this.settings.includeSubfolders = t.subfolders;
  }

  // ---------- vault browser ----------

  /** Visibility of a path for players: the closest rule (itself, then its folders, then "/") wins. */
  /** The session switches: the parts and elements of the tabs' layouts that the DM toggles. */
  switches(): SwitchDef[] {
    return layoutSwitches(this.settings.templates.flatMap((t) => t.rules.map((r) => r.layout)));
  }

  isVisible(path: string): boolean {
    const rules = this.settings.vaultAccess;
    const parts = path.split("/");
    for (let i = parts.length; i > 0; i--) {
      const p = parts.slice(0, i).join("/");
      if (p in rules) return rules[p];
    }
    return rules["/"] ?? false;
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

  characters(): CharacterRef[] {
    const folder = normalizePath(this.settings.playersFolder || "/").replace(/^\/$/, "");
    const ignore = this.settings.ignoreNames.trim().toLowerCase();
    return this.app.vault
      .getMarkdownFiles()
      .filter((f) => {
        const parent = f.parent?.path === "/" ? "" : (f.parent?.path ?? "");
        if (this.settings.includeSubfolders ? !(folder === "" || parent === folder || parent.startsWith(folder + "/")) : parent !== folder) return false;
        return !(ignore && f.basename.toLowerCase().includes(ignore));
      })
      .map((f) => ({ path: f.path, name: f.basename }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  characterName(path: string): string {
    return path.split("/").pop()!.replace(/\.md$/, "");
  }

  activeCharacters(): CharacterRef[] {
    const set = new Set(this.settings.session.activePlayers);
    return this.characters().filter((c) => set.has(c.path));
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
