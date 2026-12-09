import { Notice, Plugin, TFile, type WorkspaceLeaf } from "obsidian";
import { Hub } from "./hub";
import { Actions } from "./session/actions";
import { Pages } from "./pages/registry";
import { HubServer } from "./server/server";
import { parseRuleset, DEFAULT_RULESET } from "./model/ruleset";
import { DEFAULT_EQUIPMENT, DEFAULT_SETTINGS, MODES, MODULE_IDS, newPlayerTemplate, newTemplate, type HubSettings, type Mode } from "./settings";
import { registerBlocks } from "./ui/blocks";
import { DmView, DM_VIEW } from "./ui/DmView";
import { HubSettingsTab } from "./ui/SettingsTab";
import { MigrationModal } from "./ui/Migration";
import { cssIndex } from "./render/html";
import { normHeading } from "./vault/markdown";

export default class PlayerHubPlugin extends Plugin {
  settings!: HubSettings;
  hub!: Hub;
  actions!: Actions;
  server!: HubServer;
  pages!: Pages;
  private refreshTimer: number | null = null;
  /** Changed note paths and when they last changed, sent to phones in one batch. */
  private changedPaths = new Map<string, number>();

  async onload() {
    const saved = (await this.loadData()) as Partial<HubSettings> | null;
    this.settings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      devices: saved?.devices ?? {},
      templates: saved?.templates ?? [],
      equipment: { ...structuredClone(DEFAULT_EQUIPMENT), ...(saved?.equipment ?? {}) },
      vaultAccess: saved?.vaultAccess ?? {},
      categoryTabs: saved?.categoryTabs ?? [],
      rules: structuredClone(DEFAULT_RULESET),
      // Before modules, every feature was on.
      modules: saved ? (saved.modules ?? [...MODULE_IDS]) : [],
      session: { ...structuredClone(DEFAULT_SETTINGS.session), ...(saved?.session ?? {}) },
    };
    // "Bank" tabs are now part of the Inventory tab.
    for (const t of this.settings.templates) for (const r of t.rules) if ((r.type as string) === "bank") r.type = "inventory";
    // Older settings had a single `mode`.
    const legacy = (saved?.session as { mode?: string } | undefined)?.mode;
    if (!Array.isArray(this.settings.session.modes)) this.settings.session.modes = [];
    if (legacy && MODES.includes(legacy as Mode) && !saved?.session?.modes) this.settings.session.modes = [legacy as Mode];
    delete (this.settings.session as { mode?: string }).mode;

    // Rules: filled in with any value added since they were saved.
    try {
      if (saved?.rules) this.settings.rules = parseRuleset(saved.rules);
    } catch {
      this.settings.rules = saved!.rules as never;
    }

    this.hub = new Hub(this.app, this.settings, () => this.saveData(this.settings));
    this.actions = new Actions(this.hub);
    const pages = new Pages(this.hub, this.actions);
    this.pages = pages;
    this.server = new HubServer(this.hub, this.actions, pages, () => this.hub.trigger("devices"));

    registerBlocks(this, this.hub, this.actions);
    this.registerView(DM_VIEW, (leaf: WorkspaceLeaf) => new DmView(leaf, this.hub, this.actions, this.server, () => this.server.broadcast("me", {})));
    this.addSettingTab(new HubSettingsTab(this.app, this, this.hub, pages, () => this.reload()));

    // Session changes (mode, merchants, links): phones reload their menu and page.
    this.registerEvent(
      this.hub.on("session", () => {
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
    this.addCommand({ id: "reload", name: "Reload rules and catalog", callback: () => void this.reload() });
    this.addCommand({ id: "migrate", name: "Migrate player notes", callback: () => new MigrationModal(this.hub).open() });
    this.addCommand({
      id: "update-sheets",
      name: "Update character sheets from equipment",
      callback: async () => {
        for (const c of this.hub.characters()) await this.hub.equipment.applySheet(c.path).catch((e) => console.error(e));
        new Notice("Character sheets updated.");
      },
    });

    // Theme, snippets or plugin styles changed: rebuild the CSS index used for phone pages.
    this.registerEvent(this.app.workspace.on("css-change", () => cssIndex.invalidate()));

    this.app.workspace.onLayoutReady(async () => {
      // The rules used to be a ruleset file: import it once.
      if (!saved?.rules) {
        const path = saved?.rulesetPath ?? "Player Hub/ruleset.yaml";
        try {
          await this.hub.importRules(path);
          new Notice(`Player Hub: rules imported from ${path}. They are now edited in the plugin settings; the file is no longer used.`, 10000);
        } catch {
          /* no ruleset file: default rules */
        }
        delete this.settings.rulesetPath;
        await this.saveData(this.settings);
      }
      await this.reload();
      await this.hub.rebuildIndex();
      await this.migrateToTemplates();
      await this.ensurePlayerTemplate();
      this.registerVaultEvents();
      if (this.settings.autoStartServer) await this.server.start();
    });
  }

  async onunload() {
    await this.server?.stop();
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
    await this.saveData(s);
  }

  private async reload() {
    await this.hub.loadRuleset();
    await this.hub.rebuildCatalog();
    this.hub.trigger("session");
  }

  private registerVaultEvents() {
    const vault = this.app.vault;
    const touched = (path: string) => {
      if (this.hub.catalog.inFolder(path, this.settings.objectFolder)) this.hub.scheduleCatalog();
      this.queueRefresh(path);
    };
    this.registerEvent(
      vault.on("modify", (f) => {
        if (!(f instanceof TFile)) return;
        void this.hub.indexFile(f);
        touched(f.path);
        // Stats or equipment edited by hand: the equipment fields of the sheet follow.
        if (this.hub.characters().some((c) => c.path === f.path)) this.queueSheet(f.path);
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
    // Frontmatter of item notes is only known after the metadata cache updates.
    this.registerEvent(
      this.app.metadataCache.on("changed", (f) => {
        if (this.hub.catalog.inFolder(f.path, this.settings.objectFolder)) this.hub.scheduleCatalog();
      }),
    );
  }

  private sheetTimers = new Map<string, number>();
  private queueSheet(path: string) {
    if (!this.settings.equipment.mappings.length) return;
    window.clearTimeout(this.sheetTimers.get(path));
    this.sheetTimers.set(
      path,
      window.setTimeout(() => {
        this.sheetTimers.delete(path);
        void this.hub.equipment.applySheet(path).catch((e) => console.error("Player Hub: sheet update failed", e));
      }, 1000),
    );
  }

  /** Batches note changes and tells phones to reload their page. */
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

  /**
   * The phone menu used to be one page per `##` heading of the player notes. It becomes a
   * "Character" template on the players folder: the headings are now its tabs, and those the
   * ruleset or the old menu made inventory/bank pages keep that type.
   */
  private async migrateToTemplates() {
    const s = this.settings;
    const legacy = s.pageIcons ?? [];
    if (s.templates.length || !s.playersFolder) {
      if (s.pageIcons) {
        delete s.pageIcons;
        await this.saveData(s);
      }
      return;
    }
    const t = newTemplate(s.playersFolder);
    t.name = "Character";
    t.visibility = "own";
    t.subfolders = s.includeSubfolders;
    t.icon = legacy.find((e) => e.icon)?.icon ?? "user";
    const titles = (await this.pages.titles(t)).map((x) => x.title);
    for (const title of titles) {
      const old = legacy.find((e) => normHeading(e.title) === normHeading(title));
      const cfg = this.hub.rules.pages.find((p) => p.headings.some((h) => h && normHeading(h) === normHeading(title)));
      const type = old?.type === "inventory" ? "inventory" : old?.type === "page" ? "page" : cfg?.type === "inventory" || cfg?.type === "bank" ? "inventory" : cfg?.type === "character" ? "player" : "page";
      if (type !== "page" || old?.label) t.rules.push({ match: title, display: "tab", type, label: old?.label || undefined });
    }
    s.templates = [t];
    delete s.pageIcons;
    await this.saveData(s);
  }

  /** Only notes the phones can show: characters, open stashes/merchants, and the object folder. */
  private isRelevant(path: string): boolean {
    const s = this.settings.session;
    if (this.hub.catalog.inFolder(path, this.settings.objectFolder) && this.settings.objectFolder) return true;
    if (s.stashes.includes(path) || s.merchants.includes(path)) return true;
    if (this.hub.isVisible(path)) return true;
    if (this.settings.templates.some((t) => t.rules.some((r) => r.script === path))) return true;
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
