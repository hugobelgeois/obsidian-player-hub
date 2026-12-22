import { ItemView, Notice, Setting, ToggleComponent, setIcon, type WorkspaceLeaf } from "obsidian";
import qrcode from "qrcode-generator";
import { inFolder, noteName, vaultFolder, type Hub } from "../hub";
import type { HubServer } from "../server/server";
import type { Scripts } from "../scripts/runtime";
import type { SwitchButton, SwitchDef } from "../scripts/api";
import { actionMessage } from "../web/layout/render";

export const DM_VIEW = "player-hub-dm";

/** The parts of the view, drawn again on their own when what they show changes. */
type Section = "bar" | "server" | "devices" | "switches" | "log";

export class DmView extends ItemView {
  private redrawTimer: number | null = null;
  /** Sections to draw again at the next redraw (all: the whole view). */
  private stale = new Set<Section>();
  private all = false;
  /** Where each section of the open tab is drawn. */
  private sections = new Map<Section, HTMLElement>();
  /** Open tab: server and device linking, or the session (switches and recent actions). */
  private tab: "connection" | "session" = "connection";
  private wasRunning = false;

  constructor(leaf: WorkspaceLeaf, private hub: Hub, private scripts: Scripts, private server: HubServer) {
    super(leaf);
  }

  getViewType() {
    return DM_VIEW;
  }
  getDisplayText() {
    return "DM session";
  }
  getIcon() {
    return "users";
  }

  async onOpen() {
    this.wasRunning = this.server.running;
    if (this.wasRunning && this.hub.settings.sessionTabOnStart) this.tab = "session";
    // When the server starts, go to the Session tab if the DM asked for it.
    this.registerEvent(
      this.hub.on("server", () => {
        const before = this.tab;
        if (this.server.running && !this.wasRunning && this.hub.settings.sessionTabOnStart) this.tab = "session";
        this.wasRunning = this.server.running;
        if (this.tab !== before) this.schedule(null);
      }),
    );
    // Only what changed is drawn again (a log line does not redraw the devices, the QR code…).
    const on = (ev: string, sections: Section[] | null) => this.registerEvent(this.hub.on(ev, () => this.schedule(sections)));
    on("session", null);
    on("server", ["server"]);
    on("devices", ["bar", "devices"]);
    on("log", ["log"]);
    this.registerEvent(this.app.vault.on("create", () => this.schedule(["devices", "switches"])));
    this.registerEvent(this.app.vault.on("delete", () => this.schedule(["devices", "switches"])));
    this.registerEvent(this.app.vault.on("rename", () => this.schedule(["devices", "switches"])));
    this.draw();
  }

  /** Draws these sections again (null: the whole view) in a moment, once for a burst of changes. */
  private schedule(sections: Section[] | null) {
    if (sections) for (const x of sections) this.stale.add(x);
    else this.all = true;
    if (this.redrawTimer !== null) return;
    this.redrawTimer = window.setTimeout(() => {
      this.redrawTimer = null;
      const all = this.all;
      const stale = [...this.stale];
      this.all = false;
      this.stale.clear();
      if (all) return this.draw();
      for (const x of stale) this.drawSection(x);
    }, 100);
  }

  private async save() {
    await this.hub.saveSettings();
    this.hub.trigger("session");
  }

  draw() {
    const el = this.contentEl;
    el.empty();
    el.addClass("player-hub-dm");
    this.sections.clear();
    this.sections.set("bar", el.createDiv({ cls: "player-hub-dm-tabs" }));
    const order: Section[] = this.tab === "connection" ? ["server", "devices"] : ["switches", "log"];
    for (const x of order) this.sections.set(x, el.createDiv({ cls: "player-hub-section" }));
    for (const x of this.sections.keys()) this.drawSection(x);
  }

  /** Draws one section again, when the open tab shows it. */
  private drawSection(x: Section) {
    const el = this.sections.get(x);
    if (!el) return;
    el.empty();
    if (x === "bar") this.drawBar(el);
    else if (x === "server") this.drawServer(el);
    else if (x === "devices") this.drawDevices(el);
    else if (x === "switches") this.drawSwitches(el);
    else this.drawLog(el);
  }

  private drawBar(bar: HTMLElement) {
    const waiting = Object.values(this.hub.settings.devices).filter((d) => !d.characterPath).length;
    const tabs: { id: "connection" | "session"; label: string; icon: string }[] = [
      { id: "connection", label: waiting ? `Connection (${waiting})` : "Connection", icon: "wifi" },
      { id: "session", label: "Session", icon: "swords" },
    ];
    for (const tb of tabs) {
      const b = bar.createEl("button", { cls: tb.id === this.tab ? "is-active" : "" });
      setIcon(b.createSpan({ cls: "player-hub-dm-tab-icon" }), tb.icon);
      b.createSpan({ text: tb.label });
      b.onclick = () => {
        this.tab = tb.id;
        this.draw();
      };
    }
  }

  private drawServer(el: HTMLElement) {
    el.createEl("h4", { text: "Server" });
    const s = new Setting(el).setName(this.server.running ? "Running" : "Stopped");
    if (this.server.error) s.setDesc(this.server.error);
    s.addButton((b) =>
      b
        .setButtonText(this.server.running ? "Stop" : "Start")
        .setCta()
        .onClick(async () => {
          if (this.server.running) await this.server.stop();
          else await this.server.start();
        }),
    );
    new Setting(el)
      .setName("Open the Session tab on start")
      .setDesc("When the server starts, switch to the Session tab.")
      .addToggle((t) =>
        t.setValue(this.hub.settings.sessionTabOnStart).onChange(async (v) => {
          this.hub.settings.sessionTabOnStart = v;
          await this.hub.saveSettings();
        }),
      );
    if (!this.server.running) return;
    const [main, ...others] = this.server.urls();
    const qr = qrcode(0, "M");
    qr.addData(main);
    qr.make();
    const box = el.createDiv({ cls: "player-hub-url" });
    box.createDiv({ cls: "player-hub-qr" }).innerHTML = qr.createSvgTag({ cellSize: 3, margin: 2, scalable: true });
    const copy = (code: HTMLElement, url: string) => {
      code.setAttr("title", "Click to copy");
      code.onclick = () => {
        void navigator.clipboard.writeText(url);
        new Notice("Address copied");
      };
    };
    copy(box.createEl("code", { text: main.replace(/^http:\/\//, "") }), main);
    el.createDiv({ cls: "player-hub-muted", text: "Phones must be on the same Wi-Fi. Scan the code, enter a name, then link the device below." });
    el.createDiv({
      cls: "player-hub-muted",
      text: "Phone can't connect? Windows Firewall must allow Obsidian on this network (set the Wi-Fi to Private and allow Obsidian when Windows asks).",
    });
    if (others.length) {
      const d = el.createEl("details", { cls: "player-hub-muted" });
      d.createEl("summary", { text: "Other addresses" });
      for (const u of others) copy(d.createDiv().createEl("code", { text: u }), u);
    }
  }

  private drawDevices(el: HTMLElement) {
    el.createEl("h4", { text: "Devices" });
    if (!this.hub.playerTemplate()?.folder) el.createDiv({ cls: "player-hub-muted", text: "Choose the player page's folder in the plugin settings (Phone pages)." });
    const devices = Object.values(this.hub.settings.devices).sort((a, b) => Number(!!a.characterPath) - Number(!!b.characterPath) || b.lastSeen - a.lastSeen);
    if (!devices.length) {
      el.createDiv({ cls: "player-hub-muted", text: "No phone has connected yet." });
      return;
    }
    const online = this.server.connectedTokens();
    const chars = this.hub.characters();
    for (const d of devices) {
      const s = new Setting(el).setName(`${online.has(d.token) ? "● " : "○ "}${d.name}`).setDesc(d.characterPath ? "" : "Waiting to be linked");
      s.addDropdown((dd) => {
        dd.addOption("", "— not linked —");
        for (const c of chars) dd.addOption(c.path, c.name);
        if (d.characterPath && !chars.some((c) => c.path === d.characterPath)) dd.addOption(d.characterPath, noteName(d.characterPath));
        dd.setValue(d.characterPath ?? "").onChange(async (v) => {
          d.characterPath = v || null;
          // ("session" tells every phone, this one too, to reload its menu and page)
          await this.save();
        });
      });
      s.addExtraButton((b) =>
        b
          .setIcon("trash")
          .setTooltip("Forget this device")
          .onClick(async () => {
            delete this.hub.settings.devices[d.token];
            await this.hub.saveSettings();
            this.server.broadcast("me", {}, d.token);
            this.hub.trigger("devices");
          }),
      );
    }
  }

  /** The session switches (parts and elements of tab layouts toggleable by the DM): scripts read their values. */
  /** The buttons actions add (`exports.dmButton`): each runs its action as the DM. */
  private drawTools(el: HTMLElement) {
    let buttons: ReturnType<Scripts["dmButtons"]>;
    try {
      buttons = this.scripts.dmButtons();
    } catch {
      return;
    }
    if (!buttons.length) return;
    const row = el.createDiv({ cls: "player-hub-dm-tools" });
    for (const b of buttons) {
      // An icon; its label shows on hover.
      const btn = row.createEl("button", { cls: "clickable-icon", attr: { "aria-label": b.label } });
      setIcon(btn, b.icon);
      btn.onclick = async () => {
        try {
          const msg = actionMessage((await this.scripts.call(b.action, b.args ?? {}, null)).result);
          if (msg) new Notice(msg);
        } catch (e) {
          new Notice((e as Error).message);
        }
      };
    }
  }

  private drawSwitches(el: HTMLElement) {
    el.createEl("h4", { text: "Session" });
    this.drawTools(el);
    const all = this.hub.switches();
    if (!all.length) {
      el.createDiv({ cls: "player-hub-muted", text: "No session switches. In a tab's layout (Settings → Phone pages → Edit), set a part or element to \"Toggleable by the DM\"." });
      return;
    }
    const values = this.hub.settings.session.values;
    const keys = new Set(all.map((s) => s.key));
    const set = async (key: string, v: unknown) => {
      values[key] = v;
      await this.save();
      this.draw();
    };
    const run = async (b: SwitchButton, note?: string) => {
      try {
        const msg = actionMessage((await this.scripts.call(b.action, { ...(b.args ?? {}), ...(note ? { note } : {}) }, null)).result);
        if (msg) new Notice(msg);
      } catch (e) {
        new Notice((e as Error).message);
      }
    };
    const iconButtons = (row: HTMLElement, buttons: SwitchButton[] | undefined, note?: string) => {
      for (const b of buttons ?? []) {
        const btn = row.createDiv({ cls: "clickable-icon", attr: { "aria-label": b.tip } });
        setIcon(btn, b.icon || "play");
        btn.onclick = () => void run(b, note);
      }
    };
    /** The notes a notes switch picks from. */
    const notesOf = (sw: SwitchDef): string[] => {
      const folder = vaultFolder(sw.folder);
      const list = sw.block ? this.hub.notesWith(sw.block) : this.app.vault.getMarkdownFiles().map((f) => f.path).sort();
      return list.filter((p) => inFolder(p, folder, true));
    };
    /** One switch; the switches under a toggle are drawn inside it while it is on. */
    const draw = (parent: HTMLElement, sw: SwitchDef, nested: boolean, seen: Set<string>) => {
      if (seen.has(sw.key)) return;
      seen = new Set([...seen, sw.key]);
      const children = all.filter((c) => c.parent === sw.key);
      if (sw.kind === "notes") {
        const box = nested ? parent : parent.createDiv({ cls: "player-hub-mode" });
        if (!nested) new Setting(box).setName(sw.label).setDesc(sw.desc ?? "");
        const subs = nested ? box : box.createDiv({ cls: "player-hub-subs" });
        const picked = Array.isArray(values[sw.key]) ? (values[sw.key] as string[]) : [];
        const notes = notesOf(sw);
        if (!notes.length) subs.createDiv({ cls: "player-hub-sub player-hub-muted", text: `${sw.label}: no note${sw.block ? ` has a ${sw.block} block` : " found"} yet.` });
        for (const p of notes) {
          const row = subs.createDiv({ cls: "player-hub-sub" });
          row.createSpan({ cls: "player-hub-sub-name", text: noteName(p), attr: { title: `${sw.label}: ${p}` } });
          if (picked.includes(p)) iconButtons(row, sw.buttons, p);
          new ToggleComponent(row).setValue(picked.includes(p)).onChange((v) => void set(sw.key, v ? [...picked, p] : picked.filter((x) => x !== p)));
        }
        return;
      }
      if (sw.kind === "text") {
        const row = nested ? parent.createDiv({ cls: "player-hub-sub" }) : parent.createDiv({ cls: "player-hub-mode" });
        const s = new Setting(row).setName(sw.label).setDesc(sw.desc ?? "");
        s.addText((tx) => tx.setValue(String(values[sw.key] ?? "")).onChange(async (v) => {
          values[sw.key] = v;
          await this.save();
        }));
        iconButtons(s.controlEl, sw.buttons);
        return;
      }
      if (sw.kind === "choice") {
        const picked = String(values[sw.key] ?? "");
        const list = sw.choices ?? [];
        const s = new Setting(parent.createDiv({ cls: nested ? "player-hub-sub" : "player-hub-mode" })).setName(sw.label).setDesc(sw.desc ?? "");
        iconButtons(s.controlEl, sw.buttons);
        s.addDropdown((d) =>
          d
            .addOptions(Object.fromEntries(list.map((c) => [c, c])))
            .setValue(list.includes(picked) ? picked : (list[0] ?? ""))
            .onChange((v) => void set(sw.key, v)),
        );
        return;
      }
      const on = values[sw.key] === true;
      if (nested) {
        const row = parent.createDiv({ cls: "player-hub-sub" });
        row.createSpan({ cls: "player-hub-sub-name", text: sw.label, attr: { title: sw.desc ?? sw.label } });
        iconButtons(row, sw.buttons);
        new ToggleComponent(row).setValue(on).onChange((v) => void set(sw.key, v));
        if (on && children.length) {
          const inner = parent.createDiv({ cls: "player-hub-subs" });
          for (const c of children) draw(inner, c, true, seen);
        }
        return;
      }
      const card = parent.createDiv({ cls: "player-hub-mode" });
      const s = new Setting(card).setName(sw.label).setDesc(sw.desc ?? "");
      iconButtons(s.controlEl, sw.buttons);
      s.addToggle((tg) => tg.setValue(on).onChange((v) => void set(sw.key, v)));
      if (on && children.length) {
        const subs = card.createDiv({ cls: "player-hub-subs" });
        for (const c of children) draw(subs, c, true, seen);
      }
    };
    // The DM's choices (values, e.g. where the characters are) first, then the switches.
    const top = all.filter((sw) => !sw.parent || !keys.has(sw.parent));
    for (const sw of [...top.filter((s) => s.kind === "choice"), ...top.filter((s) => s.kind !== "choice")]) draw(el, sw, false, new Set());
  }

  private drawLog(el: HTMLElement) {
    el.createEl("h4", { text: "Recent actions" });
    if (!this.hub.recent.length) {
      el.createDiv({ cls: "player-hub-muted", text: "Nothing yet." });
      return;
    }
    const ul = el.createEl("ul", { cls: "player-hub-log" });
    for (const l of this.hub.recent.slice(0, 20)) ul.createEl("li", { text: l });
  }
}
