import { Notice, PluginSettingTab, Setting, TFile, TFolder, normalizePath, setIcon, type App, type Plugin } from "obsidian";
import { IconSuggestModal } from "./IconSuggestModal";
import type { Pages } from "../pages/registry";
import { newTemplate, type PageTemplate, type TabLayout, type TabRule } from "../settings";
import { elementLangs, newElement, newId, newPart, type LayoutElement, type LayoutPart } from "../layout/model";
import { elementLists, globalElementName, holdsElement, unlinkElement } from "../layout/globals";
import { LayoutEditor } from "./LayoutEditor";
import { matchRule } from "../pages/tabs";
import { normHeading } from "../vault/markdown";
import { sortChildren, type Hub } from "../hub";
import { langsOf, type Scripts, type ScriptKind } from "../scripts/runtime";
import type { ScriptDef } from "../scripts/api";
import { ACTION_STARTERS, BLOCK_STARTERS, LIB_STARTERS, type Starter } from "../kit";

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
    new Setting(el)
      .setName("Developer mode")
      .setDesc("Shows the scripts and CSS: the Scripts settings, the phone's global CSS, and in the layout editor the setup scripts, CSS, element scripts and Script elements. Off, they are hidden but still run.")
      .addToggle((t) =>
        t.setValue(s.developer).onChange(async (v) => {
          s.developer = v;
          await this.hub.saveSettings();
          this.display();
        }),
      );
    // General: notes, vault browser and server, one titled part each.
    const general = fold("g:general", "General", s.developer ? "Notes, vault browser, phone (global CSS), server" : "Notes, vault browser, phone, server");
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
    if (s.developer) {
      new Setting(box)
        .setName("Global CSS")
        .setDesc("Added to every phone page, after the plugin's and the parts' CSS. Phones pick it up at once. Classes of elements: write them in an element's Style.")
        .setClass("phle-code-setting");
      const css = box.createEl("textarea", { cls: "player-hub-code phle-code", attr: { rows: "8", spellcheck: "false", placeholder: ".ph-card { border-radius: 16px; }" } });
      css.value = s.globalCss;
      css.oninput = () => {
        s.globalCss = css.value;
        this.saveSoon();
      };
    }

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

    if (s.developer) this.drawScripts(fold("g:scripts", "Scripts", "Libraries, actions and block views, run in Obsidian"));
    this.drawGlobalElements(fold("g:parts", "Global elements", s.globalElements.length ? `${s.globalElements.length} global element(s), shared by parts and tabs` : "Elements shared by several parts and tabs"));

    this.drawTemplates(el);
  }

  /** Global elements: made with "Make it global" on an element; parts hold them linked (the same object). */
  private drawGlobalElements(el: HTMLElement) {
    const s = this.hub.settings;
    const draw = () => {
      el.empty();
      el.createDiv({
        cls: "setting-item-description",
        text: "In the layout editor, \"Make it global\" on an element saves it here, with what is inside it; the left column lists them to put them in any part (several times if you like). Linked: editing one anywhere changes it everywhere (the link icon unlinks it). Parts are never global. A global element can also draw code blocks in your notes (its \"Draws code blocks in notes\" setting): the kit's inventory, bank, stash, merchant and loot blocks are drawn this way.",
      });
      new Setting(el)
        .setName("Add a global element")
        .setDesc("An empty group, edited on its own: put it in parts from the layout editor's left column, or let it draw code blocks in notes.")
        .addButton((b) =>
          b.setIcon("plus").onClick(() => {
            const g = newElement("group");
            g.global = g.id;
            g.globalName = `Element ${s.globalElements.length + 1}`;
            s.globalElements.push(g);
            this.saveSoon();
            draw();
            void this.editGlobalElement(g, draw);
          }),
        );
      for (const g of s.globalElements) {
        const uses = this.elementUses(g);
        const langs = elementLangs(g);
        new Setting(el)
          .setName(globalElementName(g))
          .setDesc(
            [uses.length ? `In: ${uses.map((u) => u.label).join(", ")}` : langs.length ? "" : "In no tab", langs.length ? `Draws ${langs.map((l) => `\`${l}\``).join(", ")} code blocks in notes` : ""]
              .filter(Boolean)
              .join(" · "),
          )
          .addText((t) =>
            t.setValue(g.globalName ?? "").setPlaceholder(globalElementName({ ...g, globalName: undefined })).onChange((v) => {
              g.globalName = v.trim() || undefined;
              this.saveSoon();
            }),
          )
          .addExtraButton((b) =>
            b
              .setIcon("pencil")
              .setTooltip("Edit")
              .onClick(() => void this.editGlobalElement(g, draw)),
          )
          .addExtraButton((b) =>
            b
              .setIcon("trash")
              .setTooltip("Delete: the parts holding it keep their own copy")
              .onClick(async () => {
                const others = s.globalElements.filter((x) => x !== g);
                unlinkElement([...this.allLists(), ...others.map((o) => o.children ?? [])], g, s.globalElements);
                s.globalElements = others;
                await this.hub.saveSettings();
                this.hub.trigger("session");
                new Notice(`"${globalElementName(g)}" is no longer global${uses.length ? `; ${uses.length} tab(s) keep their own copy` : ""}.`);
                draw();
              }),
          );
      }
    };
    draw();
  }

  /** Every element list of the tabs' layouts. */
  private allLists() {
    const s = this.hub.settings;
    return elementLists(s.templates.flatMap((t) => t.rules.flatMap((r) => (r.layout ? [r.layout] : []))));
  }

  /** The tabs holding a global element, with the part around it there. */
  private elementUses(g: LayoutElement): { label: string; t: PageTemplate; r: TabRule; part: LayoutPart }[] {
    const out: { label: string; t: PageTemplate; r: TabRule; part: LayoutPart }[] = [];
    for (const t of this.hub.settings.templates)
      for (const r of t.rules) {
        const part = r.layout?.parts.find((p) => holdsElement([p.elements], g));
        if (part) out.push({ label: `${t.name} → ${r.match || "Top of the note"}`, t, r, part });
      }
    return out;
  }

  /**
   * Edits a global element on its own, in the part around it in the first tab holding it (for the
   * live view). One drawing code blocks in notes (and in no tab) is drawn with the vault's blocks.
   */
  private async editGlobalElement(g: LayoutElement, redraw: () => void) {
    const use = this.elementUses(g)[0];
    const s = this.hub.settings;
    const title = use ? use.r.match : "";
    // The frame: the part's settings (data, setup, CSS) without its other elements; not saved.
    const { elements: _, ...around } = use?.part ?? { id: "frame", name: "", source: "none" as const, elements: [] };
    const frame: LayoutPart = { ...structuredClone(around), elements: [g] };
    const blocks = !use && elementLangs(g).length ? await this.blocksOf(elementLangs(g)) : [];
    const get = async (name: string, args: unknown, player: string | null) => (await this.scripts.call(name, args, player)).result;
    const preview = use
      ? {
          notes: this.pages.templateNotes(use.t).map((n) => ({ path: n.path, title: n.group ? `${n.group}/${n.title}` : n.title })),
          load: (path: string) => this.pages.previewOf(use.t, title, path),
          get,
          globalCss: s.globalCss,
        }
      : blocks.length
        ? {
            notes: blocks.map((b, i) => ({ path: String(i), title: `${b.note.replace(/\.md$/, "")} (${b.lang})` })),
            load: async (i: string) => {
              const b = blocks[Number(i)];
              if (!b) return null;
              const md = "```" + b.lang + "\n" + b.source + "\n```";
              return { path: b.note, markdown: md, text: "", tabText: md, player: null, editable: true, block: b };
            },
            get: (name: string, args: unknown) => get(name, args, null),
            globalCss: s.globalCss,
          }
        : undefined;
    new LayoutEditor(this.app, {
      title: `Global element "${globalElementName(g)}"${use ? ` (drawn on ${use.label}, in "${use.part.name}")` : blocks.length ? " (drawn with the code blocks of your notes)" : ""}`,
      layout: { parts: [frame] },
      globalOnly: true,
      globalElement: g,
      others: [],
      actions: s.scripts.actions.map((a) => a.name).filter(Boolean),
      developer: s.developer,
      globalElements: s.globalElements,
      preview,
      select: frame,
      onChange: () => this.saveSoon(),
      onDone: async () => {
        await this.hub.saveSettings();
        this.hub.trigger("session");
        redraw();
      },
    }).open();
  }

  /** Code blocks of these languages in the vault's notes (the first 50), to draw a block part with. */
  private async blocksOf(langs: string[]): Promise<{ lang: string; note: string; source: string }[]> {
    const out: { lang: string; note: string; source: string }[] = [];
    const want = new Set(langs);
    for (const f of this.app.vault.getMarkdownFiles()) {
      const sections = this.app.metadataCache.getFileCache(f)?.sections?.filter((x) => x.type === "code") ?? [];
      if (!sections.length) continue;
      const text = await this.app.vault.cachedRead(f);
      for (const sec of sections) {
        const lines = text.split("\n").slice(sec.position.start.line, sec.position.end.line + 1);
        const lang = lines[0]?.replace(/^\s*[`~]{3,}/, "").trim().split(/\s/)[0] ?? "";
        if (!want.has(lang)) continue;
        out.push({ lang, note: f.path, source: lines.slice(1, -1).join("\n") });
        if (out.length >= 50) return out;
      }
    }
    return out;
  }

  /** Page templates: folders whose notes are pages on the phone, with rules for their titles. */
  private drawTemplates(el: HTMLElement) {
    const s = this.hub.settings;
    new Setting(el)
      .setName("Phone pages")
      .setHeading()
      .setDesc(
        "Each template takes the notes of a folder as pages. Their titles (## by default) are the tabs of the page; players swipe between them. Each title can be hidden, or given a layout (Edit) that says what the tab shows. Templates with an icon are in the bottom bar, in this order. The player page holds the character notes.",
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
      .setDesc("Every title of this level in the template's notes is a tab, found by itself below. Hide a title, or edit its tab's layout; without one, the tab shows its text as in the vault.")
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

  /**
   * One row per title found in the template's notes (and the top of the note): visible or hidden,
   * and its layout (Edit opens the layout editor). Rules for titles no note has any more can be deleted.
   */
  private drawTabRows(box: HTMLElement, t: PageTemplate, found: { title: string; count: number; of: number }[], changed: (redraw?: boolean) => Promise<void>) {
    /** The rule set for exactly this title (rules written with a /regex/ are kept but not shown per title). */
    const ruleOf = (title: string) => t.rules.find((r) => normHeading(r.match) === normHeading(title));
    /** Changes the title's rule (made when needed); a rule that changes nothing is dropped. */
    const edit = (title: string, change: (r: TabRule) => void) => {
      let r = ruleOf(title);
      if (!r) {
        r = { match: title, display: "tab" };
        // Before any /regex/ rule, so it wins.
        t.rules.unshift(r);
      }
      change(r);
      if (r.layout && !r.layout.parts.length) delete r.layout;
      if (r.display !== "hidden" && !r.layout) t.rules = t.rules.filter((x) => x !== r);
    };
    /** Layouts of every other tab of every template, to copy parts from. */
    const others = (title: string) => {
      const out: { label: string; layout: TabLayout }[] = [];
      for (const tt of this.hub.settings.templates)
        for (const r of tt.rules)
          if (r.layout?.parts.length && !(tt === t && normHeading(r.match) === normHeading(title))) out.push({ label: `${tt.name} → ${r.match || "Top of the note"}`, layout: r.layout });
      return out;
    };
    const openEditor = (title: string) => {
      const layout: TabLayout = ruleOf(title)?.layout ?? { parts: [] };
      new LayoutEditor(this.app, {
        title: `${t.name} → ${title || "Top of the note"}`,
        layout,
        others: others(title),
        actions: this.hub.settings.scripts.actions.map((a) => a.name).filter(Boolean),
        developer: this.hub.settings.developer,
        globalElements: this.hub.settings.globalElements,
        preview: {
          notes: this.pages.templateNotes(t).map((n) => ({ path: n.path, title: n.group ? `${n.group}/${n.title}` : n.title })),
          load: (path) => this.pages.previewOf(t, title, path),
          get: async (name, args, player) => (await this.scripts.call(name, args, player)).result,
          globalCss: this.hub.settings.globalCss,
        },
        onChange: () => {
          edit(title, (r) => (r.layout = layout));
          this.saveSoon();
        },
        onDone: () => {
          void changed(true);
          this.display();
        },
      }).open();
    };
    const row = (title: string, desc: string, gone = false) => {
      const r = ruleOf(title) ?? (title === "" ? undefined : matchRule(t.rules, title));
      const visible = r?.display !== "hidden";
      const parts = r?.layout?.parts ?? [];
      const s = new Setting(box)
        .setClass("player-hub-tab-row")
        .setName(title === "" ? "Top of the note" : title)
        .setDesc([desc, parts.length ? `Layout: ${parts.map((p) => p.name || "(unnamed)").join(" · ")}` : "As in the vault"].filter(Boolean).join(" — "));
      if (!visible) s.settingEl.addClass("is-hidden");
      s.addToggle((x) =>
        x
          .setTooltip("Visible")
          .setValue(visible)
          .onChange(async (v) => {
            edit(title, (rr) => (rr.display = v ? "tab" : "hidden"));
            await changed();
            s.settingEl.toggleClass("is-hidden", !v);
          }),
      );
      s.addButton((b) => b.setButtonText("Edit").setTooltip("Edit what this tab shows on the phone").onClick(() => openEditor(title)));
      s.addExtraButton((b) =>
        b
          .setIcon("eraser")
          .setTooltip("Remove the layout: the tab shows its text as in the vault")
          .setDisabled(!parts.length)
          .onClick(async () => {
            if (!window.confirm(`Remove the layout of "${title || "Top of the note"}"? The tab will show its text as in the vault.`)) return;
            edit(title, (rr) => delete rr.layout);
            await changed(true);
          }),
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
      text: "Everything the game does is a script here; the plugin only runs them. Libraries are shared code (require(\"name\")). Actions run when a phone part calls them (ctx.call / ctx.get) and know which player asks. Code blocks in your notes are drawn by global elements (Settings → Global elements). Each script gets `hub` (notes, players, the DM's session switches as hub.values, log…). Session switches are set in a tab's layout: a part or element made \"Toggleable by the DM\". The ones shipped with the plugin are examples: change them, copy them, or delete them.",
    });
    const kinds: { kind: ScriptKind; title: string; desc: string; starters: Starter[]; nameHelp: string }[] = [
      { kind: "libs", title: "Libraries", desc: "Shared code, loaded with require(\"name\").", starters: LIB_STARTERS, nameHelp: "The name require() uses." },
      { kind: "actions", title: "Actions", desc: "export function run(args, player): called by phone parts with ctx.call(name, args), or by scripts with hub.call. player is the character note (null: the DM). export function onModify(path) runs after a note changes.", starters: ACTION_STARTERS, nameHelp: "The name parts call it by." },
    ];
    // Older settings: block views drawn by scripts (global elements draw code blocks now; an element wins for a language).
    if (this.scripts.defs("blocks").length)
      kinds.push({
        kind: "blocks",
        title: "Block views (old)",
        desc: "export function render(el, source, info): draws a code block of a note in Obsidian. info: { lang, path, save(text) }. Global elements now draw code blocks (their \"Draws code blocks in notes\" setting); a global element drawing the same language wins.",
        starters: BLOCK_STARTERS,
        nameHelp: "The block languages it draws, comma-separated.",
      });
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
          const id = newId();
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
