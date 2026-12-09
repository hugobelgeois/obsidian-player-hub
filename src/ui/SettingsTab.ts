import { Notice, PluginSettingTab, Setting, TFile, TFolder, normalizePath, setIcon, type App, type Plugin } from "obsidian";
import { IconSuggestModal } from "./IconSuggestModal";
import type { Pages } from "../pages/registry";
import { EMPTY_PART_CODE, PART_STARTERS, newPartId, newTemplate, partFromStarter, type LayoutPart, type PageTemplate, type TabLayout, type TabRule } from "../settings";
import { matchRule } from "../pages/tabs";
import { normHeading } from "../vault/markdown";
import { sortChildren, type Hub } from "../hub";
import { langsOf, type Scripts, type ScriptKind } from "../scripts/runtime";
import type { ScriptDef, SwitchDef } from "../scripts/api";
import { ACTION_STARTERS, BLOCK_STARTERS, DEFAULT_SWITCHES, LIB_STARTERS, type Starter } from "../kit";

/** Code of a new empty script, by kind. */
const EMPTY_SCRIPT: Record<ScriptKind, string> = {
  libs: ['// A library: other scripts get what it exports with require("its name").', "exports.hello = (name) => \"Hello \" + name;", ""].join("\n"),
  actions: [
    "// An action: phone parts call it with ctx.call(name, args) or ctx.get(name, args).",
    "// player is the character note of who asks (null: the DM). What it returns goes back to the phone.",
    "exports.run = async (args, player) => {",
    "  if (!player) throw hub.error(\"Players only.\", 403);",
    "  const text = await hub.read(player);",
    "  return { message: hub.name(player) + \" has \" + text.length + \" characters.\" };",
    "};",
    "",
  ].join("\n"),
  blocks: [
    "// A block view: draws code blocks of its languages (the name above) in Obsidian.",
    "// info: { lang, path, save(text) }.",
    "exports.render = async (el, source, info) => {",
    "  el.createDiv({ text: info.lang + \" block, \" + source.split(\"\\n\").length + \" lines\" });",
    "};",
    "",
  ].join("\n"),
};

export class HubSettingsTab extends PluginSettingTab {
  constructor(app: App, plugin: Plugin, private hub: Hub, private pages: Pages, private scripts: Scripts, private onScriptsChanged: () => void) {
    super(app, plugin);
  }

  /** Parts drawn after reading the notes; the scroll position is restored once they are in. */
  private pending: Promise<unknown>[] = [];

  display() {
    const el = this.containerEl;
    // A redraw keeps the scroll position: the old height is held until everything is drawn again.
    const top = el.scrollTop;
    const oldHeight = el.scrollHeight;
    el.empty();
    this.pending = [];
    this.drawAll(el);
    // Until the notes are read, a spacer makes up for what is not drawn yet.
    const spacer = el.createDiv();
    const missing = oldHeight - el.scrollHeight;
    if (missing > 0) spacer.style.height = `${missing}px`;
    el.scrollTop = top;
    const pending = this.pending;
    void Promise.allSettled(pending).then(() => {
      if (this.pending !== pending) return;
      spacer.remove();
      el.scrollTop = top;
    });
  }

  private drawAll(el: HTMLElement) {
    const s = this.hub.settings;
    // General settings: folded until opened (and kept open across redraws).
    const fold = (id: string, title: string, desc: string): HTMLElement => {
      const d = el.createEl("details", { cls: "player-hub-fold" });
      d.open = this.openSections.has(id);
      d.ontoggle = () => (d.open ? this.openSections.add(id) : this.openSections.delete(id));
      const sum = d.createEl("summary");
      sum.createSpan({ cls: "player-hub-fold-title", text: title });
      sum.createSpan({ cls: "player-hub-fold-desc", text: desc });
      return d.createDiv({ cls: "player-hub-fold-body" });
    };
    // General: notes, vault browser and server, one titled part each.
    const general = fold("g:general", "General", "Notes, vault browser, phone, server");
    const part = (title: string, desc: string): HTMLElement => {
      new Setting(general).setName(title).setDesc(desc).setHeading();
      return general.createDiv();
    };
    let box = part("Notes", "Ignored notes, log");
    const text = (name: string, desc: string, get: () => string, set: (v: string) => void) =>
      new Setting(box)
        .setName(name)
        .setDesc(desc)
        .addText((t) =>
          t.setValue(get()).onChange(async (v) => {
            set(v.trim());
            await this.hub.saveSettings();
          }),
        );

    text("Ignore notes containing", "Notes whose name contains this text are not characters (e.g. Template).", () => s.ignoreNames, (v) => (s.ignoreNames = v));
    text("Log note", "What scripts log (hub.log) is appended here. Empty = no log note.", () => s.logPath, (v) => (s.logPath = v));

    this.drawVault(part("Vault browser", "What players can read from the ☰ button"));

    box = part("Phone", "How notes behave on the phone");
    new Setting(box)
      .setName("Tap dice in text")
      .setDesc('Dice written in notes ("1d8+5") can be tapped to roll them. Phones pick this up when they reload.')
      .addToggle((t) =>
        t.setValue(s.diceInText).onChange(async (v) => {
          s.diceInText = v;
          await this.hub.saveSettings();
        }),
      );

    box = part("Server", "Port, start, devices");
    new Setting(box)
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
    new Setting(box)
      .setName("Start the server with Obsidian")
      .addToggle((t) =>
        t.setValue(s.autoStartServer).onChange(async (v) => {
          s.autoStartServer = v;
          await this.hub.saveSettings();
        }),
      );
    new Setting(box)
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

    this.drawScripts(fold("g:scripts", "Scripts", "Libraries, actions and block views, run in Obsidian"));
    this.drawSwitches(fold("g:switches", "Session switches", "What the DM opens during a session (DM view → Session)"));

    this.drawTemplates(el);
  }

  /** Page templates: folders whose notes are pages on the phone, with rules for their titles. */
  private drawTemplates(el: HTMLElement) {
    const s = this.hub.settings;
    new Setting(el)
      .setName("Phone pages")
      .setHeading()
      .setDesc(
        "Each template takes the notes of a folder as pages. Their titles (## by default) are the tabs of the page; players swipe between them. Each title can be hidden or given a layout (below). Templates with an icon are in the bottom bar, in this order. The player page holds the character notes.",
      );
    this.section(el, "layouts", "Tab layouts", (b) => this.drawLayouts(b), true);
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
    // Each page folds; its open state survives redraws.
    const fold = box.createEl("details", { cls: "player-hub-template" + (t.player ? " is-player" : "") });
    const key = `page:${t.id}`;
    fold.open = this.openSections.has(key);
    fold.ontoggle = () => (fold.open ? this.openSections.add(key) : this.openSections.delete(key));
    const sum = fold.createEl("summary", { cls: "player-hub-template-summary" });
    if (t.icon) setIcon(sum.createSpan({ cls: "player-hub-template-icon" }), t.icon);
    sum.createSpan({ cls: "player-hub-fold-title", text: t.name || "Pages" });
    sum.createSpan({ cls: "player-hub-fold-desc", text: t.player ? "Player page: each player's own character note" : t.folder || "No folder" });
    const card = fold.createDiv({ cls: "player-hub-fold-body" });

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
      .setDesc("Every title of this level in the template's notes is a tab, found by itself below. Hide a title, or give its tab a layout; without one, the tab shows its text as in the vault.")
      .addDropdown((d) =>
        d
          .addOptions({ "1": "#", "2": "##", "3": "###" })
          .setValue(String(t.tabLevel || 2))
          .onChange(async (v) => {
            t.tabLevel = Number(v);
            await changed(true);
          }),
      );
    const rulesBox = card.createDiv({ cls: "player-hub-rules" });
    rulesBox.createDiv({ cls: "player-hub-muted", text: "Reading the notes…" });
    this.pending.push(
      this.pages.titles(t).then((found) => {
        rulesBox.empty();
        this.drawTabRows(rulesBox, t, found, changed);
      }),
    );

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

  /**
   * One row per title found in the template's notes (and the top of the note): visible or hidden,
   * its layout, and the label players see. Rules for titles no note has any more can be deleted.
   */
  private drawTabRows(box: HTMLElement, t: PageTemplate, found: { title: string; count: number; of: number }[], changed: (redraw?: boolean) => Promise<void>) {
    const layouts = this.hub.settings.layouts;
    /** The rule set for exactly this title (rules written with a /regex/ are kept but not shown per title). */
    const ruleOf = (title: string) => t.rules.find((r) => normHeading(r.match) === normHeading(title));
    const edit = async (title: string, change: (r: TabRule) => void) => {
      let r = ruleOf(title);
      if (!r) {
        r = { match: title, display: "tab" };
        // Before any /regex/ rule, so it wins.
        t.rules.unshift(r);
      }
      change(r);
      // A rule that changes nothing is dropped.
      if (r.display !== "hidden" && !r.layout && !r.label) t.rules = t.rules.filter((x) => x !== r);
      await changed();
    };
    const row = (title: string, desc: string, gone = false) => {
      const r = ruleOf(title) ?? (title === "" ? undefined : matchRule(t.rules, title));
      const visible = r?.display !== "hidden";
      const s = new Setting(box)
        .setClass("player-hub-tab-row")
        .setName(title === "" ? "Top of the note" : title)
        .setDesc(desc);
      if (!visible) s.settingEl.addClass("is-hidden");
      s.addToggle((x) =>
        x
          .setTooltip("Visible")
          .setValue(visible)
          .onChange(async (v) => {
            await edit(title, (rr) => (rr.display = v ? "tab" : "hidden"));
            s.settingEl.toggleClass("is-hidden", !v);
          }),
      );
      s.addDropdown((d) => {
        d.addOption("", "As in the vault");
        for (const l of layouts) d.addOption(l.id, l.name || "(unnamed layout)");
        if (r?.layout && !layouts.some((l) => l.id === r.layout)) d.addOption(r.layout, "(deleted layout)");
        d.setValue(r?.layout ?? "").onChange((v) => void edit(title, (rr) => (rr.layout = v || undefined)));
      });
      s.addText((x) =>
        x
          .setPlaceholder("Label")
          .setValue(r?.label ?? "")
          .onChange((v) => void edit(title, (rr) => (rr.label = v.trim() || undefined))),
      );
      if (gone)
        s.addExtraButton((b) =>
          b
            .setIcon("x")
            .setTooltip("Forget this title")
            .onClick(async () => {
              t.rules = t.rules.filter((x) => x !== ruleOf(title));
              await changed(true);
            }),
        );
    };
    row("", "The text before the first title");
    for (const f of found) row(f.title, f.count < f.of ? `In ${f.count} of ${f.of} notes` : f.of > 1 ? "In every note" : "");
    const known = new Set(["", ...found.map((f) => normHeading(f.title))]);
    for (const r of t.rules) if (!known.has(normHeading(r.match)) && !/^\/.+\/[a-z]*$/.test(r.match.trim())) row(r.match, "No note has this title now", true);
    if (!found.length && !t.folder) box.createDiv({ cls: "player-hub-muted", text: "Choose a folder to list its titles." });
  }

  /** Saves, and refreshes the phones, a moment after the last keystroke. */
  private saveSoon = (() => {
    let timer: number | undefined;
    return () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        await this.hub.saveSettings();
        this.hub.trigger("session");
      }, 600);
    };
  })();

  /** A foldable card whose open state survives redraws. */
  private card(el: HTMLElement, cls: string, key: string, title: string, desc: string): HTMLElement {
    const fold = el.createEl("details", { cls });
    fold.open = this.openSections.has(key);
    fold.ontoggle = () => (fold.open ? this.openSections.add(key) : this.openSections.delete(key));
    const sum = fold.createEl("summary");
    sum.createSpan({ cls: "player-hub-fold-title", text: title });
    sum.createSpan({ cls: "player-hub-fold-desc", text: desc });
    return fold.createDiv({ cls: "player-hub-fold-body" });
  }

  /** Tab layouts, shared by every page template: each is a list of parts (scripts), top to bottom. */
  private drawLayouts(el: HTMLElement) {
    const s = this.hub.settings;
    const changed = async (redraw = false) => {
      await this.hub.saveSettings();
      this.hub.trigger("session");
      if (redraw) this.display();
    };
    el.createDiv({
      cls: "setting-item-description",
      text: "What a tab shows on the phone: its parts, stacked top to bottom. Each part is a script you can change. Start one from an example, from a part of another layout, or from nothing. A tab without a layout shows its text as in the vault.",
    });
    s.layouts.forEach((l, i) => {
      const used = s.templates.filter((t) => t.rules.some((r) => r.layout === l.id)).map((t) => t.name);
      const desc = (l.parts.length ? l.parts.map((p) => p.name || "(unnamed part)").join(" · ") : "No parts") + (used.length ? ` — used by ${used.join(", ")}` : "");
      const card = this.card(el, "player-hub-layout", `layout:${l.id}`, l.name || "(unnamed layout)", desc);
      new Setting(card)
        .setName("Name")
        .addText((x) =>
          x
            .setPlaceholder("Layout name")
            .setValue(l.name)
            .onChange((v) => {
              l.name = v.trim();
              this.saveSoon();
            }),
        )
        .addExtraButton((b) =>
          b
            .setIcon("trash")
            .setTooltip(used.length ? `Delete (used by ${used.join(", ")}: those tabs will show as in the vault)` : "Delete this layout")
            .onClick(async () => {
              s.layouts.splice(i, 1);
              await changed(true);
            }),
        );
      this.drawLayoutParts(card.createDiv({ cls: "player-hub-parts" }), l, changed);
    });
    new Setting(el).addButton((b) =>
      b.setButtonText("Add a layout").onClick(async () => {
        const id = newPartId();
        s.layouts.push({ id, name: "New layout", parts: [] });
        this.openSections.add(`layout:${id}`);
        await changed(true);
      }),
    );
  }

  /** The parts of a layout: each a script, with its order; a part is in a layout only once. */
  private drawLayoutParts(box: HTMLElement, l: TabLayout, changed: (redraw?: boolean) => Promise<void>) {
    const s = this.hub.settings;
    /** What a part is a copy of (itself for one written from nothing). */
    const kin = (p: LayoutPart) => p.origin ?? p.id;
    const draw = () => {
      box.empty();
      l.parts.forEach((p, i) => {
        const starter = PART_STARTERS.find((x) => x.id === p.origin);
        const body = this.card(box, "player-hub-part", `part:${l.id}:${p.id}`, p.name || "(unnamed part)", p.file ? `File: ${p.file}` : starter && starter.code === p.code ? "Example, unchanged" : "Script");
        new Setting(body)
          .setName("Name")
          .addText((x) =>
            x.setValue(p.name).onChange((v) => {
              p.name = v.trim();
              this.saveSoon();
            }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("arrow-up")
              .setTooltip("Move up")
              .setDisabled(i === 0)
              .onClick(async () => {
                [l.parts[i - 1], l.parts[i]] = [l.parts[i], l.parts[i - 1]];
                await changed();
                draw();
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("arrow-down")
              .setTooltip("Move down")
              .setDisabled(i === l.parts.length - 1)
              .onClick(async () => {
                [l.parts[i + 1], l.parts[i]] = [l.parts[i], l.parts[i + 1]];
                await changed();
                draw();
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("rotate-ccw")
              .setTooltip(starter ? `Reset the code to the "${starter.name}" example` : "Only parts started from an example can be reset")
              .setDisabled(!starter || starter.code === p.code)
              .onClick(async () => {
                if (!starter) return;
                p.code = starter.code;
                await changed();
                draw();
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("trash")
              .setTooltip("Remove this part")
              .onClick(async () => {
                l.parts.splice(i, 1);
                await changed();
                draw();
              }),
          );
        new Setting(body)
          .setName("Vault file")
          .setDesc("Optional: run a .js file of the vault instead of the code below (to edit it in your own editor).")
          .addText((x) => {
            const bad = () => !!p.file && !(this.app.vault.getAbstractFileByPath(p.file) instanceof TFile);
            x.setPlaceholder("Scripts/part.js")
              .setValue(p.file ?? "")
              .onChange((v) => {
                p.file = v.trim() ? normalizePath(v.trim()) : undefined;
                x.inputEl.toggleClass("player-hub-invalid", bad());
                code.disabled = !!p.file;
                this.saveSoon();
              });
            x.inputEl.toggleClass("player-hub-invalid", bad());
          });
        const code = this.codeBox(body, p.code, !!p.file, (v) => {
          p.code = v;
          this.saveSoon();
        });
      });
      if (!l.parts.length) box.createDiv({ cls: "player-hub-muted", text: "No parts: the tab is empty on the phone." });

      // New parts: from nothing, an example, or a copy of another layout's part. Each only once here.
      const here = new Set(l.parts.map(kin));
      new Setting(box).setName("Add a part").addDropdown((d) => {
        d.addOption("", "Choose…");
        d.addOption("new", "Empty part");
        for (const st of PART_STARTERS) if (!here.has(st.id)) d.addOption(`starter:${st.id}`, `Example: ${st.name}`);
        for (const other of s.layouts)
          if (other !== l)
            for (const p of other.parts) if (!here.has(kin(p))) d.addOption(`copy:${other.id}:${p.id}`, `Copy of ${p.name || "(unnamed part)"} (from ${other.name || "(unnamed layout)"})`);
        d.onChange(async (v) => {
          if (!v) return;
          let part: LayoutPart;
          if (v === "new") part = { id: newPartId(), name: "New part", code: EMPTY_PART_CODE };
          else if (v.startsWith("starter:")) part = partFromStarter(v.slice(8));
          else {
            const [, lid, pid] = v.split(":");
            const src = s.layouts.find((x) => x.id === lid)?.parts.find((x) => x.id === pid);
            if (!src) return;
            part = { ...structuredClone(src), id: newPartId(), origin: kin(src) };
          }
          l.parts.push(part);
          this.openSections.add(`part:${l.id}:${part.id}`);
          await changed();
          draw();
        });
      });
    };
    draw();
  }

  /** A code field (Tab indents). */
  private codeBox(body: HTMLElement, value: string, disabled: boolean, onInput: (v: string) => void): HTMLTextAreaElement {
    const code = body.createEl("textarea", { cls: "player-hub-code", attr: { rows: "16", spellcheck: "false" } });
    code.value = value;
    code.disabled = disabled;
    code.onkeydown = (e) => {
      // Tab indents instead of leaving the field.
      if (e.key !== "Tab") return;
      e.preventDefault();
      code.setRangeText("  ", code.selectionStart, code.selectionEnd, "end");
      code.dispatchEvent(new Event("input"));
    };
    code.oninput = () => onInput(code.value);
    return code;
  }

  /** Saves the scripts and runs them again (blocks redrawn, phones reloaded) a moment after the last keystroke. */
  private scriptsSoon = (() => {
    let timer: number | undefined;
    return () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        await this.hub.saveSettings();
        this.onScriptsChanged();
      }, 800);
    };
  })();

  /** Libraries, actions and block views: scripts run in Obsidian (see src/scripts/api.ts for `hub`). */
  private drawScripts(el: HTMLElement) {
    el.createDiv({
      cls: "setting-item-description",
      text: "Everything the game does is a script here; the plugin only runs them. Libraries are shared code (require(\"name\")). Actions run when a phone part calls them (ctx.call / ctx.get) and know which player asks. Block views draw code blocks in your notes. Each script gets `hub` (notes, players, session switches, log…). The ones shipped with the plugin are examples: change them, copy them, or delete them.",
    });
    const kinds: { kind: ScriptKind; title: string; desc: string; starters: Starter[]; nameHelp: string }[] = [
      { kind: "libs", title: "Libraries", desc: "Shared code, loaded with require(\"name\").", starters: LIB_STARTERS, nameHelp: "The name require() uses." },
      { kind: "actions", title: "Actions", desc: "export function run(args, player): called by phone parts with ctx.call(name, args), or by scripts with hub.call. player is the character note (null: the DM). export function onModify(path) runs after a note changes.", starters: ACTION_STARTERS, nameHelp: "The name parts call it by." },
      { kind: "blocks", title: "Block views", desc: "export function render(el, source, info): draws a code block of a note in Obsidian. info: { lang, path, save(text) }.", starters: BLOCK_STARTERS, nameHelp: "The block languages it draws, comma-separated." },
    ];
    for (const k of kinds) {
      const box = this.card(el, "player-hub-layout", `scripts:${k.kind}`, k.title, `${this.scripts.defs(k.kind).length} · ${k.desc.split(".")[0]}.`);
      box.createDiv({ cls: "setting-item-description", text: k.desc });
      this.drawScriptList(box.createDiv({ cls: "player-hub-parts" }), k.kind, k.starters, k.nameHelp);
    }
  }

  private drawScriptList(box: HTMLElement, kind: ScriptKind, starters: Starter[], nameHelp: string) {
    const list = this.hub.settings.scripts[kind];
    const changed = async () => {
      await this.hub.saveSettings();
      this.onScriptsChanged();
    };
    const draw = () => {
      box.empty();
      list.forEach((d, i) => {
        const starter = starters.find((x) => x.id === d.origin);
        const label = kind === "blocks" ? langsOf(d).map((l) => "```" + l).join(", ") || "(no language)" : d.name || "(unnamed)";
        const body = this.card(box, "player-hub-part", `script:${kind}:${d.id}`, label, d.file ? `File: ${d.file}` : d.desc || (starter && starter.code === d.code ? "Example, unchanged" : "Script"));
        new Setting(body)
          .setName("Name")
          .setDesc(nameHelp)
          .addText((x) =>
            x.setValue(d.name).onChange((v) => {
              d.name = v.trim();
              this.scriptsSoon();
            }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("rotate-ccw")
              .setTooltip(starter ? `Reset the code to the "${starter.name}" example` : "Only scripts started from an example can be reset")
              .setDisabled(!starter || starter.code === d.code)
              .onClick(async () => {
                if (!starter) return;
                d.code = starter.code;
                await changed();
                draw();
              }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("trash")
              .setTooltip("Delete this script")
              .onClick(async () => {
                list.splice(i, 1);
                await changed();
                draw();
              }),
          );
        new Setting(body).setName("Description").addText((x) =>
          x.setValue(d.desc ?? "").onChange((v) => {
            d.desc = v.trim() || undefined;
            this.saveSoon();
          }),
        );
        new Setting(body)
          .setName("Vault file")
          .setDesc("Optional: run a .js file of the vault instead of the code below (to edit it in your own editor).")
          .addText((x) => {
            const bad = () => !!d.file && !(this.app.vault.getAbstractFileByPath(d.file) instanceof TFile);
            x.setPlaceholder("Scripts/my-script.js")
              .setValue(d.file ?? "")
              .onChange((v) => {
                d.file = v.trim() ? normalizePath(v.trim()) : undefined;
                x.inputEl.toggleClass("player-hub-invalid", bad());
                code.disabled = !!d.file;
                this.scriptsSoon();
              });
            x.inputEl.toggleClass("player-hub-invalid", bad());
          });
        const code = this.codeBox(body, d.code, !!d.file, (v) => {
          d.code = v;
          this.scriptsSoon();
        });
      });
      if (!list.length) box.createDiv({ cls: "player-hub-muted", text: "None." });

      // New scripts: from nothing, an example (one not in the list), or a copy of another.
      new Setting(box).setName("Add").addDropdown((dd) => {
        dd.addOption("", "Choose…");
        dd.addOption("new", "Empty script");
        const here = new Set(list.map((d) => d.origin));
        for (const st of starters) if (!here.has(st.id)) dd.addOption(`starter:${st.id}`, `Example: ${st.name}`);
        for (const d of list) dd.addOption(`copy:${d.id}`, `Copy of ${d.name || "(unnamed)"}`);
        dd.onChange(async (v) => {
          if (!v) return;
          const id = newPartId();
          let def: ScriptDef;
          if (v === "new") def = { id, name: kind === "blocks" ? "my-block" : "new", code: EMPTY_SCRIPT[kind] };
          else if (v.startsWith("starter:")) {
            const st = starters.find((x) => x.id === v.slice(8));
            if (!st) return;
            def = { id, name: st.name, desc: st.desc, code: st.code, origin: st.id };
          } else {
            const src = list.find((x) => x.id === v.slice(5));
            if (!src) return;
            def = { ...structuredClone(src), id, name: `${src.name}-copy` };
          }
          list.push(def);
          this.openSections.add(`script:${kind}:${id}`);
          await changed();
          draw();
        });
      });
    };
    draw();
  }

  /** The switches of the DM view's Session tab; scripts read their values (hub.values). */
  private drawSwitches(el: HTMLElement) {
    const s = this.hub.settings;
    const changed = async (redraw = false) => {
      await this.hub.saveSettings();
      this.hub.trigger("session");
      if (redraw) this.display();
    };
    el.createDiv({
      cls: "setting-item-description",
      text: "Switches the DM sets during a session (DM view → Session). Scripts read them as hub.values[key]: a toggle is true or false, a notes switch is a list of note paths, a text switch is text. A switch under a toggle is shown inside it, and reads as off while that toggle is off.",
    });
    s.switches.forEach((sw, i) => {
      const body = this.card(el, "player-hub-part", `switch:${i}:${sw.key}`, sw.label || sw.key || "(unnamed)", `${sw.kind}${sw.parent ? ` · under ${sw.parent}` : ""} · hub.values.${sw.key}`);
      new Setting(body)
        .setName("Key")
        .setDesc("What scripts read: hub.values[key].")
        .addText((x) =>
          x.setValue(sw.key).onChange((v) => {
            sw.key = v.trim();
            this.saveSoon();
          }),
        )
        .addExtraButton((b) =>
          b
            .setIcon("arrow-up")
            .setTooltip("Move up")
            .setDisabled(i === 0)
            .onClick(async () => {
              [s.switches[i - 1], s.switches[i]] = [s.switches[i], s.switches[i - 1]];
              await changed(true);
            }),
        )
        .addExtraButton((b) =>
          b
            .setIcon("trash")
            .setTooltip("Delete this switch")
            .onClick(async () => {
              s.switches.splice(i, 1);
              await changed(true);
            }),
        );
      new Setting(body).setName("Label").addText((x) =>
        x.setValue(sw.label).onChange((v) => {
          sw.label = v;
          this.saveSoon();
        }),
      );
      new Setting(body).setName("Description").addText((x) =>
        x.setValue(sw.desc ?? "").onChange((v) => {
          sw.desc = v.trim() || undefined;
          this.saveSoon();
        }),
      );
      new Setting(body).setName("Kind").addDropdown((d) =>
        d
          .addOptions({ toggle: "On / off", notes: "Notes to pick", text: "Text" })
          .setValue(sw.kind)
          .onChange(async (v) => {
            sw.kind = v as SwitchDef["kind"];
            await changed(true);
          }),
      );
      new Setting(body)
        .setName("Under")
        .setDesc("Shown inside this toggle, and off while it is off.")
        .addDropdown((d) => {
          d.addOption("", "— top level —");
          for (const o of s.switches) if (o !== sw && o.kind === "toggle" && o.key) d.addOption(o.key, o.label || o.key);
          d.setValue(sw.parent ?? "").onChange(async (v) => {
            sw.parent = v || undefined;
            await changed();
          });
        });
      if (sw.kind === "notes") {
        new Setting(body)
          .setName("Notes with a block")
          .setDesc("Only notes holding a code block of this language (empty: any note).")
          .addText((x) =>
            x.setValue(sw.block ?? "").onChange((v) => {
              sw.block = v.trim() || undefined;
              this.saveSoon();
            }),
          );
        new Setting(body)
          .setName("In folder")
          .setDesc("Only notes of this folder (empty: the whole vault).")
          .addText((x) =>
            x.setValue(sw.folder ?? "").onChange((v) => {
              sw.folder = v.trim() ? normalizePath(v.trim()) : undefined;
              this.saveSoon();
            }),
          );
      }
      new Setting(body)
        .setName("Buttons")
        .setDesc('Buttons next to the switch, each running an action as the DM. One per line: icon | tooltip | action | args as JSON (optional), e.g. refresh-cw | Restock | restock. On notes, the action also gets { note }.')
        .addTextArea((x) => {
          x.setValue((sw.buttons ?? []).map((b) => [b.icon, b.tip, b.action, b.args ? JSON.stringify(b.args) : ""].join(" | ").replace(/ \| $/, "")).join("\n")).onChange((v) => {
            const out: NonNullable<SwitchDef["buttons"]> = [];
            let bad = false;
            for (const line of v.split("\n").map((l) => l.trim()).filter(Boolean)) {
              const [icon, tip, action, ...rest] = line.split("|").map((p) => p.trim());
              let args: Record<string, unknown> | undefined;
              try {
                args = rest.join("|").trim() ? (JSON.parse(rest.join("|")) as Record<string, unknown>) : undefined;
              } catch {
                bad = true;
              }
              if (action) out.push({ icon: icon ?? "", tip: tip ?? action, action, ...(args ? { args } : {}) });
            }
            x.inputEl.toggleClass("player-hub-invalid", bad);
            sw.buttons = out.length ? out : undefined;
            this.saveSoon();
          });
          x.inputEl.rows = 2;
        });
    });
    new Setting(el)
      .addButton((b) =>
        b.setButtonText("Add a switch").onClick(async () => {
          s.switches.push({ key: `switch${s.switches.length + 1}`, label: "New switch", kind: "toggle" });
          this.openSections.add(`switch:${s.switches.length - 1}:switch${s.switches.length}`);
          await changed(true);
        }),
      )
      .addButton((b) =>
        b.setButtonText("Add the examples' switches").onClick(async () => {
          for (const d of DEFAULT_SWITCHES) if (!s.switches.some((x) => x.key === d.key)) s.switches.push(structuredClone(d));
          await changed(true);
        }),
      );
  }

  private expanded = new Set<string>();

  /** Folder tree with checkboxes: what players can open from the vault browser. */
  private drawVault(el: HTMLElement) {
    el.createDiv({ cls: "setting-item-description", text: "Tick the folders and notes players can read from the ☰ button at the top of their phone. A folder shares everything inside it; untick a note or subfolder inside to hide it." });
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
