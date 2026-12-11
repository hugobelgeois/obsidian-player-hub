import { MarkdownRenderChild, Notice, Plugin, TFile, type MarkdownPostProcessorContext, type WorkspaceLeaf } from "obsidian";
import { Hub } from "./hub";
import { Pages } from "./pages/registry";
import { HubServer } from "./server/server";
import { newPlayerTemplate, type HubSettings } from "./settings";
import { loadSettings } from "./migrate";
import { Scripts, langsOf } from "./scripts/runtime";
import { DmView, DM_VIEW } from "./ui/DmView";
import { HubSettingsTab } from "./ui/SettingsTab";
import { cssIndex } from "./render/html";
import { PartBlock, elementBlockLangs, elementFor, removeVaultStyle } from "./render/vaultBlock";

/** A code block drawn by a block view script (older settings; global elements draw blocks now, see PartBlock); drawn again when notes or the session change. */
class ScriptBlock extends MarkdownRenderChild {
  private drawing = false;
  private again = false;

  constructor(
    el: HTMLElement,
    private plugin: PlayerHubPlugin,
    private lang: string,
    private source: string,
    private ctx: MarkdownPostProcessorContext,
  ) {
    super(el);
  }

  onload() {
    const redraw = () => void this.draw();
    for (const ev of ["session", "changed", "scripts"]) this.registerEvent(this.plugin.hub.on(ev, redraw));
    void this.draw();
  }

  /** Draws off-screen, then swaps: the block doesn't flicker while its script runs. */
  private async draw() {
    if (this.drawing) {
      this.again = true;
      return;
    }
    this.drawing = true;
    try {
      const next = createDiv();
      await this.plugin.scripts.renderBlock(this.lang, this.source, next, {
        lang: this.lang,
        path: this.ctx.sourcePath,
        save: (text) => this.save(text),
      });
      this.containerEl.replaceChildren(...Array.from(next.childNodes));
    } finally {
      this.drawing = false;
      if (this.again) {
        this.again = false;
        void this.draw();
      }
    }
  }

  /** Replaces the block's text in its note. */
  private async save(text: string) {
    const info = this.ctx.getSectionInfo(this.containerEl);
    const f = this.plugin.app.vault.getAbstractFileByPath(this.ctx.sourcePath);
    if (!info || !(f instanceof TFile)) throw new Error("This block can't be saved from here.");
    await this.plugin.app.vault.process(f, (t) => {
      const lines = t.split("\n");
      const body = text.replace(/\n$/, "");
      lines.splice(info.lineStart + 1, info.lineEnd - info.lineStart - 1, ...(body ? body.split("\n") : []));
      return lines.join("\n");
    });
  }
}

export default class PlayerHubPlugin extends Plugin {
  settings!: HubSettings;
  hub!: Hub;
  scripts!: Scripts;
  server!: HubServer;
  pages!: Pages;
  private refreshTimer: number | null = null;
  /** Changed note paths and when they last changed, sent to phones in one batch. */
  private changedPaths = new Map<string, number>();
  private changedTimer: number | null = null;
  private modifyTimers = new Map<string, number>();
  /** Block languages with a code block processor (Obsidian can't remove one). */
  private blockLangs = new Set<string>();

  async onload() {
    const saved = await this.readSettings();
    this.settings = loadSettings(saved);

    this.hub = new Hub(this.app, this.settings, () => this.writeSettings(this.settings));
    this.scripts = new Scripts(this.hub, { refresh: () => this.server.broadcast("refresh", {}) });
    this.pages = new Pages(this.hub, () => this.drawnLangs());
    this.server = new HubServer(this.hub, this.scripts, this.pages, () => this.hub.trigger("devices"));

    this.registerBlockViews();
    this.registerView(DM_VIEW, (leaf: WorkspaceLeaf) => new DmView(leaf, this.hub, this.scripts, this.server, () => this.server.broadcast("me", {})));
    this.addSettingTab(new HubSettingsTab(this.app, this, this.hub, this.pages, this.scripts, () => this.scriptsChanged()));

    // Session changes (switches, active players, links): phones reload their menu and page.
    this.registerEvent(
      this.hub.on("session", () => {
        // A global element may draw other code blocks now.
        this.registerBlockViews();
        this.server.broadcast("me", {});
        this.server.broadcast("refresh", {});
      }),
    );

    this.addRibbonIcon("users", "Player Hub: DM session", () => void this.openDmView());
    this.addCommand({ id: "open-dm-session", name: "Open DM session", callback: () => void this.openDmView() });
    this.addCommand({
      id: "toggle-server",
      name: "Start/stop the player server",
      callback: async () => (this.server.running ? this.server.stop() : this.server.start()),
    });
    this.addCommand({ id: "reload", name: "Reload scripts", callback: () => this.scriptsChanged() });

    // Theme, snippets or plugin styles changed: rebuild the CSS index used for phone pages.
    this.registerEvent(this.app.workspace.on("css-change", () => cssIndex.invalidate()));

    this.app.workspace.onLayoutReady(async () => {
      await this.hub.rebuildIndex();
      await this.ensurePlayerTemplate();
      this.registerVaultEvents();
      if (this.settings.autoStartServer) await this.server.start();
    });
  }

  async onunload() {
    removeVaultStyle();
    await this.server?.stop();
  }

  /** Code block languages drawn in notes: by global elements (vaultBlocks), and by block view scripts of older settings. */
  drawnLangs(): string[] {
    return [...new Set([...elementBlockLangs(this.settings.globalElements), ...this.scripts.defs("blocks").flatMap(langsOf)])];
  }

  /** A code block processor for each language drawn in notes: a global element draws it, else a block view script. */
  registerBlockViews() {
    for (const lang of this.drawnLangs()) {
      if (this.blockLangs.has(lang)) continue;
      this.blockLangs.add(lang);
      try {
        this.registerMarkdownCodeBlockProcessor(lang, (src, el, ctx) =>
          ctx.addChild(
            elementFor(this.settings.globalElements, lang) || !this.scripts.blockFor(lang)
              ? new PartBlock(el, this.hub, this.scripts, lang, src, ctx)
              : new ScriptBlock(el, this, lang, src, ctx),
          ),
        );
      } catch (e) {
        console.error(`Player Hub: can't draw "${lang}" blocks`, e);
      }
    }
  }

  /** Scripts were edited in the settings: blocks are drawn again and phones reload. */
  scriptsChanged() {
    this.registerBlockViews();
    this.hub.trigger("scripts");
    this.server.broadcast("refresh", {});
  }

  /** There is always a player page; its folder is where the characters are. */
  private async ensurePlayerTemplate() {
    const s = this.settings;
    let t = s.templates.find((x) => x.player) ?? s.templates.find((x) => x.visibility === "own");
    if (!t) {
      t = newPlayerTemplate(s.playersFolder);
      t.subfolders = s.includeSubfolders;
      s.templates.unshift(t);
    }
    if (!t.player) t.player = true;
    if (!t.folder && s.playersFolder) {
      t.folder = s.playersFolder;
      t.subfolders = s.includeSubfolders;
    }
    this.hub.syncPlayersFolder();
    await this.writeSettings(s);
  }

  /** Settings could not be read although data.json is there: nothing is saved over it. */
  private readFailed = false;

  /**
   * The saved settings: data.json, read again a few times if it can't be read at once (being
   * written?). A file that exists but can't be read is never replaced by a new install's settings:
   * saving is off until the plugin loads it. Each good read is copied to data.backup.json.
   */
  private async readSettings(): Promise<Record<string, unknown> | null> {
    const adapter = this.app.vault.adapter;
    const dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    const path = `${dir}/data.json`;
    if (!(await adapter.exists(path))) return null;
    let error: unknown = null;
    for (let i = 0; i < 5; i++) {
      try {
        const text = await adapter.read(path);
        const data = JSON.parse(text) as Record<string, unknown>;
        if (data && typeof data === "object") {
          await adapter.write(`${dir}/data.backup.json`, text).catch(() => undefined);
          return data;
        }
      } catch (e) {
        error = e;
      }
      await new Promise((r) => window.setTimeout(r, 300));
    }
    console.error("Player Hub: can't read data.json", error);
    this.readFailed = true;
    new Notice("Player Hub can't read its settings (data.json): they are not saved until it is reloaded. Its last good copy is data.backup.json.", 0);
    return null;
  }

  private async writeSettings(s: HubSettings) {
    if (this.readFailed) return;
    await this.saveData(s);
  }

  private registerVaultEvents() {
    const vault = this.app.vault;
    const touched = (path: string) => {
      this.queueRefresh(path);
      this.queueChanged();
      if (this.scripts.isScriptFile(path)) this.scriptsChanged();
    };
    this.registerEvent(
      vault.on("modify", (f) => {
        if (!(f instanceof TFile)) return;
        void this.hub.indexFile(f);
        touched(f.path);
        this.queueModified(f.path);
      }),
    );
    this.registerEvent(
      vault.on("create", (f) => {
        if (!(f instanceof TFile)) return;
        void this.hub.indexFile(f);
        touched(f.path);
      }),
    );
    this.registerEvent(vault.on("delete", (f) => touched(f.path)));
    this.registerEvent(
      vault.on("rename", (f, old) => {
        this.hub.renameIndexed(old, f.path);
        touched(f.path);
      }),
    );
    // Frontmatter is only known after the metadata cache updates.
    this.registerEvent(this.app.metadataCache.on("changed", () => this.queueChanged()));
  }

  /** Actions' onModify(path), once a note stops changing for a moment. */
  private queueModified(path: string) {
    window.clearTimeout(this.modifyTimers.get(path));
    this.modifyTimers.set(
      path,
      window.setTimeout(() => {
        this.modifyTimers.delete(path);
        void this.scripts.modified(path);
      }, 500),
    );
  }

  /** Notes changed: block views draw again (once for a burst of changes). */
  private queueChanged() {
    if (this.changedTimer !== null) window.clearTimeout(this.changedTimer);
    this.changedTimer = window.setTimeout(() => {
      this.changedTimer = null;
      this.hub.trigger("changed");
    }, 400);
  }

  /** Batches note changes and tells phones to reload what they show from them. */
  private queueRefresh(path: string) {
    if (!this.isRelevant(path)) return;
    this.changedPaths.set(path, Date.now());
    if (this.refreshTimer !== null) return;
    this.refreshTimer = window.setTimeout(() => {
      const changes = new Map(this.changedPaths);
      this.changedPaths.clear();
      this.refreshTimer = null;
      this.server.refresh(changes);
    }, 250);
  }

  /** Only notes the phones show: pages, shared notes, characters, and what scripts read for them. */
  private isRelevant(path: string): boolean {
    if (this.scripts.watched.has(path)) return true;
    if (this.hub.isVisible(path)) return true;
    if (this.pages.isScript(path) || this.scripts.isScriptFile(path)) return true;
    if (this.settings.templates.some((t) => this.pages.templateNotes(t).some((n) => n.path === path))) return true;
    return this.hub.characters().some((c) => c.path === path);
  }

  async openDmView() {
    const existing = this.app.workspace.getLeavesOfType(DM_VIEW)[0];
    if (existing) {
      void this.app.workspace.revealLeaf(existing);
      return;
    }
    const leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: DM_VIEW, active: true });
    void this.app.workspace.revealLeaf(leaf);
  }
}
