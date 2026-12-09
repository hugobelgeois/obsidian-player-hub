import { Notice, PluginSettingTab, Setting, TFile, TFolder, normalizePath, setIcon, type App, type Plugin } from "obsidian";
import { IconSuggestModal } from "./IconSuggestModal";
import { ModulesSettings } from "./ModulesSettings";
import type { Pages } from "../pages/registry";
import { DEFAULT_INVENTORY_PARTS, INVENTORY_PARTS, TAB_DISPLAYS, TAB_TYPES, newTemplate, type PageTemplate, type TabDisplay, type TabRule, type TabType } from "../settings";
import { sortChildren, type Hub } from "../hub";

export class HubSettingsTab extends PluginSettingTab {
  private modules: ModulesSettings;

  constructor(app: App, plugin: Plugin, private hub: Hub, private pages: Pages, private onChange: () => Promise<void>) {
    super(app, plugin);
    this.modules = new ModulesSettings(hub, onChange, () => this.display());
  }

  display() {
    const el = this.containerEl;
    el.empty();
    const s = this.hub.settings;
    const text = (name: string, desc: string, get: () => string, set: (v: string) => void, reload = false) =>
      new Setting(el)
        .setName(name)
        .setDesc(desc)
        .addText((t) =>
          t.setValue(get()).onChange(async (v) => {
            set(v.trim());
            await this.hub.saveSettings();
            if (reload) await this.onChange();
          }),
        );

    new Setting(el).setName("Notes").setHeading();
    text("Ignore notes containing", "Notes whose name contains this text are not characters (e.g. Template).", () => s.ignoreNames, (v) => (s.ignoreNames = v));
    text("Object folder", "Catalog notes (markdown tables) and item notes.", () => s.objectFolder, (v) => (s.objectFolder = v), true);
    text("Item data block", "Code block language of an item's data in its note (a note can hold several, one per item).", () => s.equipment.itemBlock, (v) => (s.equipment.itemBlock = v || "statblock"), true);
    text("Log note", "Every change is appended here. Empty = no log.", () => s.logPath, (v) => (s.logPath = v));
    new Setting(el)
      .setName("Reload the catalog")
      .setDesc("Reads the object folder again (it also updates by itself when its notes change).")
      .addButton((b) => b.setButtonText("Reload").onClick(() => void this.onChange().then(() => new Notice("Reloaded."))));

    this.drawVault(el);

    new Setting(el).setName("Server").setHeading();
    new Setting(el)
      .setName("Port")
      .setDesc("Restart the server after changing it.")
      .addText((t) =>
        t.setValue(String(s.port)).onChange(async (v) => {
          const n = parseInt(v, 10);
          if (n > 0 && n < 65536) {
            s.port = n;
            await this.hub.saveSettings();
          }
        }),
      );
    new Setting(el)
      .setName("Start the server with Obsidian")
      .addToggle((t) =>
        t.setValue(s.autoStartServer).onChange(async (v) => {
          s.autoStartServer = v;
          await this.hub.saveSettings();
        }),
      );
    new Setting(el)
      .setName("Forget all devices")
      .setDesc("Every phone will have to join again.")
      .addButton((b) =>
        b.setWarning().setButtonText("Forget").onClick(async () => {
          s.devices = {};
          await this.hub.saveSettings();
          this.hub.trigger("devices");
          new Notice("Devices forgotten.");
        }),
      );

    this.drawTemplates(el);
  }

  /** Page templates: folders whose notes are pages on the phone, with rules for their titles. */
  private drawTemplates(el: HTMLElement) {
    const s = this.hub.settings;
    new Setting(el)
      .setName("Phone pages")
      .setHeading()
      .setDesc(
        "Each template takes the notes of a folder as pages. Their titles (## by default) are the tabs of the page; players swipe between them. Rules change how a title is shown: as a tab, inside the tab before it, or hidden, and what the tab does (Player sheet, Inventory, a Page, or a .js Script run on the phone). Any tab can also run a .js hook after it is shown, and each template can restyle its pages with CSS. Templates with an icon are in the bottom bar, in this order. The player page holds the character notes and the game modules.",
      );
    const box = el.createDiv();
    const changed = async (redraw = false) => {
      await this.hub.saveSettings();
      this.hub.trigger("session");
      if (redraw) draw();
    };
    const draw = () => {
      box.empty();
      s.templates.forEach((t, i) => this.drawTemplate(box, t, i, changed));
      new Setting(box).addButton((b) =>
        b
          .setButtonText("Add a page template")
          .setCta()
          .onClick(async () => {
            s.templates.push(newTemplate());
            await changed(true);
          }),
      );
    };
    draw();
  }

  private drawTemplate(box: HTMLElement, t: PageTemplate, i: number, changed: (redraw?: boolean) => Promise<void>) {
    const s = this.hub.settings;
    const card = box.createDiv({ cls: "player-hub-template" + (t.player ? " is-player" : "") });
    if (t.player) card.createDiv({ cls: "player-hub-template-badge", text: "Player page: each player's own character note" });

    // Name, icon, bar, order, delete.
    const head = new Setting(card).setClass("player-hub-template-head").addText((x) =>
      x
        .setPlaceholder("Name")
        .setValue(t.name)
        .onChange(async (v) => {
          t.name = v.trim() || "Pages";
          await changed();
        }),
    );
    head.addButton((b) => {
      b.setTooltip(t.icon ? `Icon: ${t.icon} (click to change)` : "Choose an icon").onClick(() =>
        new IconSuggestModal(this.app, async (id) => {
          t.icon = id;
          await changed(true);
        }).open(),
      );
      b.buttonEl.addClass("player-hub-icon-button");
      if (t.icon) setIcon(b.buttonEl, t.icon);
      else b.setButtonText("Icon");
    });
    head.addExtraButton((b) =>
      b
        .setIcon("x")
        .setTooltip("Remove the icon")
        .setDisabled(!t.icon)
        .onClick(async () => {
          t.icon = "";
          await changed(true);
        }),
    );
    const bar = head.controlEl.createEl("input", { type: "checkbox", cls: "player-hub-bar-check" });
    bar.checked = !!t.icon && t.inBar !== false;
    bar.disabled = !t.icon;
    bar.setAttr("aria-label", t.icon ? "Show in the bottom bar" : "Set an icon to show it in the bottom bar");
    bar.onchange = async () => {
      t.inBar = bar.checked;
      await changed();
    };
    head
      .addExtraButton((b) =>
        b
          .setIcon("arrow-up")
          .setTooltip("Move up (bottom bar order)")
          .setDisabled(i === 0)
          .onClick(async () => {
            [s.templates[i - 1], s.templates[i]] = [s.templates[i], s.templates[i - 1]];
            await changed(true);
          }),
      )
      .addExtraButton((b) =>
        b
          .setIcon("trash")
          .setTooltip(t.player ? "The player page can't be deleted" : "Delete this template")
          .setDisabled(!!t.player)
          .onClick(async () => {
            if (t.player) return;
            s.templates.splice(i, 1);
            await changed(true);
          }),
      );

    const folders = this.app.vault
      .getAllLoadedFiles()
      .filter((f): f is TFolder => f instanceof TFolder && !f.isRoot())
      .map((f) => f.path)
      .sort((a, b) => a.localeCompare(b));
    new Setting(card)
      .setName("Folder")
      .setDesc(`${this.pages.templateNotes(t).length} notes`)
      .addDropdown((d) => {
        d.addOption("", "Choose a folder…");
        for (const f of folders) d.addOption(f, f);
        if (t.folder && !folders.includes(t.folder)) d.addOption(t.folder, `${t.folder} (missing)`);
        d.setValue(t.folder).onChange(async (v) => {
          if (!t.player && (!t.name || t.name === "Pages" || t.name === t.folder.split("/").pop())) t.name = v.split("/").pop() || "Pages";
          t.folder = v;
          this.hub.syncPlayersFolder();
          await changed(true);
        });
      })
      .addToggle((x) =>
        x
          .setTooltip("Include subfolders")
          .setValue(t.subfolders)
          .onChange(async (v) => {
            t.subfolders = v;
            this.hub.syncPlayersFolder();
            await changed(true);
          }),
      );
    if (!t.player)
    new Setting(card)
      .setName("Who sees its notes")
      .addDropdown((d) =>
        d
          .addOptions({ own: "Each player: only their own linked note", all: "Every player: all its notes" })
          .setValue(t.visibility)
          .onChange(async (v) => {
            t.visibility = v as PageTemplate["visibility"];
            await changed();
          }),
      );
    new Setting(card)
      .setName("Tabs")
      .setDesc("Titles of this level are tabs; titles no rule matches are shown as chosen here.")
      .addDropdown((d) =>
        d
          .addOptions({ "1": "#", "2": "##", "3": "###" })
          .setValue(String(t.tabLevel || 2))
          .onChange(async (v) => {
            t.tabLevel = Number(v);
            await changed(true);
          }),
      )
      .addDropdown((d) =>
        d
          .addOptions(TAB_DISPLAYS)
          .setValue(t.otherTitles)
          .onChange(async (v) => {
            t.otherTitles = v as TabDisplay;
            await changed();
          }),
      );

    // Rules
    const rulesBox = card.createDiv({ cls: "player-hub-rules" });
    const listId = `player-hub-titles-${t.id}`;
    const datalist = rulesBox.createEl("datalist", { attr: { id: listId } });
    void this.pages.titles(t).then((found) => {
      for (const f of found) datalist.createEl("option", { value: f.title, text: f.count < f.of ? `in ${f.count} of ${f.of} notes` : "" });
    });
    t.rules.forEach((r, j) => this.drawRule(rulesBox, t, r, j, listId, changed));
    new Setting(rulesBox).addButton((b) =>
      b.setButtonText("Add a rule").onClick(async () => {
        t.rules.push({ match: "", display: "tab", type: "page" });
        await changed(true);
      }),
    );

    if (t.rules.some((r) => r.type === "inventory" && r.display !== "hidden")) this.section(card, `inv:${t.id}`, "Inventory layout", (b) => this.drawParts(b, t, changed));
    this.section(card, `css:${t.id}`, "Custom CSS", (b) => {
      b.createDiv({ cls: "setting-item-description", text: "Applied on the phone while a page of this template is open. The page is inside .ph-main; inventory parts are .ph-part-equipment, .ph-part-bag, .ph-part-places, .ph-part-notes." });
      const ta = b.createEl("textarea", { cls: "player-hub-css", attr: { rows: "6", placeholder: ".ph-main h2 { color: var(--text-accent); }", spellcheck: "false" } });
      ta.value = t.css ?? "";
      ta.oninput = async () => {
        t.css = ta.value || undefined;
        await changed();
      };
    });
    if (t.player) {
      this.section(card, `heads:${t.id}`, "Block headings", (b) => this.modules.headings(b));
      this.section(card, `mods:${t.id}`, "Modules", (b) => this.modules.draw(b), true);
    }
  }

  private openSections = new Set<string>();

  /** A collapsible part of a template card. */
  private section(card: HTMLElement, id: string, title: string, fill: (box: HTMLElement) => void, wide = false) {
    const d = card.createEl("details", { cls: "player-hub-template-section" + (wide ? " is-wide" : "") });
    d.open = this.openSections.has(id);
    d.ontoggle = () => (d.open ? this.openSections.add(id) : this.openSections.delete(id));
    d.createEl("summary", { text: title });
    fill(d.createDiv());
  }

  /** Order and visibility of the parts of the template's Inventory tabs. */
  private drawParts(box: HTMLElement, t: PageTemplate, changed: (redraw?: boolean) => Promise<void>) {
    const parts = (t.inventoryParts ??= structuredClone(DEFAULT_INVENTORY_PARTS));
    // Parts added in later versions.
    for (const d of DEFAULT_INVENTORY_PARTS) if (!parts.some((p) => p.id === d.id)) parts.push({ ...d });
    const draw = () => {
      box.empty();
      box.createDiv({ cls: "setting-item-description", text: "What the Inventory tab shows on the phone, top to bottom." });
      parts.forEach((p, i) => {
        new Setting(box)
          .setName(INVENTORY_PARTS[p.id])
          .addExtraButton((b) =>
            b
              .setIcon("arrow-up")
              .setTooltip("Move up")
              .setDisabled(i === 0)
              .onClick(async () => {
                [parts[i - 1], parts[i]] = [parts[i], parts[i - 1]];
                await changed();
                draw();
              }),
          )
          .addToggle((x) =>
            x.setValue(p.show).onChange(async (v) => {
              p.show = v;
              await changed();
            }),
          );
      });
    };
    draw();
  }

  private drawRule(box: HTMLElement, t: PageTemplate, r: TabRule, j: number, listId: string, changed: (redraw?: boolean) => Promise<void>) {
    const row = new Setting(box).setClass("player-hub-rule");
    row.addText((x) => {
      x.setPlaceholder("Top of the note")
        .setValue(r.match)
        .onChange(async (v) => {
          r.match = v;
          await changed();
        });
      x.inputEl.setAttr("list", listId);
      x.inputEl.setAttr("aria-label", "Title (or /regex/); empty = the top of the note");
    });
    row.addDropdown((d) =>
      d
        .addOptions(TAB_DISPLAYS)
        .setValue(r.display)
        .onChange(async (v) => {
          r.display = v as TabDisplay;
          await changed(true);
        }),
    );
    if (r.display !== "hidden") {
      row.addDropdown((d) =>
        d
          .addOptions(TAB_TYPES)
          .setValue(r.type)
          .onChange(async (v) => {
            r.type = v as TabType;
            await changed(true);
          }),
      );
      row.addText((x) =>
        x
          .setPlaceholder("Label")
          .setValue(r.label ?? "")
          .onChange(async (v) => {
            r.label = v.trim() || undefined;
            await changed();
          }),
      );
    }
    if (r.display !== "hidden" && r.type !== "script") {
      row.addText((x) => {
        x.setPlaceholder("Hook .js (optional)")
          .setValue(r.hook ?? "")
          .onChange(async (v) => {
            r.hook = normalizePath(v.trim()) || undefined;
            await changed();
          });
        x.inputEl.setAttr("aria-label", "Vault path of a .js file run on the phone after this tab is shown");
        if (r.hook && !(this.app.vault.getAbstractFileByPath(r.hook) instanceof TFile)) x.inputEl.addClass("player-hub-invalid");
      });
    }
    if (r.display !== "hidden" && r.type === "script") {
      row.addText((x) => {
        x.setPlaceholder("Scripts/tab.js")
          .setValue(r.script ?? "")
          .onChange(async (v) => {
            r.script = normalizePath(v.trim()) || undefined;
            await changed();
          });
        x.inputEl.setAttr("aria-label", "Vault path of the .js file");
        const ok = r.script && this.app.vault.getAbstractFileByPath(r.script) instanceof TFile;
        if (r.script && !ok) x.inputEl.addClass("player-hub-invalid");
      });
    }
    row
      .addExtraButton((b) =>
        b
          .setIcon("arrow-up")
          .setTooltip("Move up (the first matching rule wins)")
          .setDisabled(j === 0)
          .onClick(async () => {
            [t.rules[j - 1], t.rules[j]] = [t.rules[j], t.rules[j - 1]];
            await changed(true);
          }),
      )
      .addExtraButton((b) =>
        b
          .setIcon("x")
          .setTooltip("Delete the rule")
          .onClick(async () => {
            t.rules.splice(j, 1);
            await changed(true);
          }),
      );
  }

  private expanded = new Set<string>();

  /** Folder tree with checkboxes: what players can open from the vault browser. */
  private drawVault(el: HTMLElement) {
    new Setting(el)
      .setName("Vault browser")
      .setHeading()
      .setDesc("Tick the folders and notes players can read from the ☰ button at the top of their phone. A folder shares everything inside it; untick a note or subfolder inside to hide it.");
    const box = el.createDiv({ cls: "player-hub-vault-tree" });
    const draw = () => {
      box.empty();
      this.vaultRow(box, null, 0, draw);
    };
    draw();
  }

  private vaultRow(parent: HTMLElement, item: TFolder | TFile | null, depth: number, redraw: () => void) {
    const hub = this.hub;
    const rules = hub.settings.vaultAccess;
    const path = item ? item.path : "/";
    const isFolder = !item || item instanceof TFolder;
    const row = parent.createDiv({ cls: "player-hub-vault-row" });
    row.style.paddingLeft = `${depth * 16}px`;

    const chevron = row.createSpan({ cls: "player-hub-vault-chevron" });
    const open = !item || this.expanded.has(path);
    if (isFolder && item) {
      setIcon(chevron, open ? "chevron-down" : "chevron-right");
      chevron.onclick = () => {
        if (open) this.expanded.delete(path);
        else this.expanded.add(path);
        redraw();
      };
    }

    const box = row.createEl("input", { type: "checkbox" });
    const checked = item ? hub.isVisible(path) : rules["/"] ?? false;
    box.checked = checked;
    // A folder with different rules inside shows as partly shared.
    const prefix = item ? path + "/" : "";
    box.indeterminate = isFolder && Object.entries(rules).some(([k, v]) => k !== "/" && k.startsWith(prefix) && k !== path && v !== checked);
    box.onchange = async () => {
      const v = box.checked;
      if (isFolder) for (const k of Object.keys(rules)) if (k !== "/" && (k.startsWith(prefix) || !item)) delete rules[k];
      rules[path] = v;
      // Drop rules that change nothing.
      if (item) {
        delete rules[path];
        if (hub.isVisible(path) !== v) rules[path] = v;
      } else if (!v) delete rules["/"];
      await hub.saveSettings();
      hub.trigger("session");
      redraw();
    };

    const label = row.createSpan({ cls: "player-hub-vault-name", text: item ? (item instanceof TFile ? item.basename : item.name) : "Whole vault" });
    if (isFolder && item) label.onclick = () => chevron.click();

    if (isFolder && open) {
      const folder = item ?? hub.app.vault.getRoot();
      for (const child of sortChildren(folder.children)) {
        if (child instanceof TFolder || (child instanceof TFile && child.extension === "md")) this.vaultRow(parent, child as TFolder | TFile, depth + 1, redraw);
      }
    }
  }
}
