import { ItemView, Notice, Setting, ToggleComponent, setIcon, type WorkspaceLeaf } from "obsidian";
import qrcode from "qrcode-generator";
import type { Hub } from "../hub";
import type { Actions } from "../session/actions";
import type { HubServer } from "../server/server";
import type { Mode } from "../settings";

export const DM_VIEW = "player-hub-dm";

export class DmView extends ItemView {
  private redrawTimer: number | null = null;
  /** Open tab: server and device linking, or the session (modes and recent actions). */
  private tab: "connection" | "session" = "connection";
  private wasRunning = false;

  constructor(leaf: WorkspaceLeaf, private hub: Hub, private actions: Actions, private server: HubServer, private notify: () => void) {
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
        if (this.server.running && !this.wasRunning && this.hub.settings.sessionTabOnStart) this.tab = "session";
        this.wasRunning = this.server.running;
      }),
    );
    for (const ev of ["session", "server", "devices", "log"]) this.registerEvent(this.hub.on(ev, () => this.schedule()));
    this.registerEvent(this.app.vault.on("create", () => this.schedule()));
    this.registerEvent(this.app.vault.on("delete", () => this.schedule()));
    this.registerEvent(this.app.vault.on("rename", () => this.schedule()));
    this.draw();
  }

  private schedule() {
    if (this.redrawTimer !== null) return;
    this.redrawTimer = window.setTimeout(() => {
      this.redrawTimer = null;
      this.draw();
    }, 100);
  }

  private async save() {
    await this.hub.saveSettings();
    this.hub.trigger("session");
    this.notify();
  }

  draw() {
    const el = this.contentEl;
    el.empty();
    el.addClass("player-hub-dm");
    if (this.hub.rulesError) el.createDiv({ cls: "player-hub-error", text: this.hub.rulesError });
    const bar = el.createDiv({ cls: "player-hub-dm-tabs" });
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
    if (this.tab === "connection") {
      this.drawServer(el.createDiv({ cls: "player-hub-section" }));
      this.drawDevices(el.createDiv({ cls: "player-hub-section" }));
      this.drawPlayers(el.createDiv({ cls: "player-hub-section" }));
    } else {
      this.drawMode(el.createDiv({ cls: "player-hub-section" }));
      this.drawLog(el.createDiv({ cls: "player-hub-section" }));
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

  private drawPlayers(el: HTMLElement) {
    el.createEl("h4", { text: "Players" });
    const chars = this.hub.characters();
    if (!this.hub.settings.playersFolder) el.createDiv({ cls: "player-hub-muted", text: "Choose the player page's folder in the plugin settings (Phone pages)." });
    if (!chars.length) {
      el.createDiv({ cls: "player-hub-muted", text: "No character notes found." });
      return;
    }
    const s = this.hub.settings.session;
    for (const c of chars) {
      new Setting(el)
        .setName(c.name)
        .addExtraButton((b) => b.setIcon("file-text").setTooltip("Open note").onClick(() => void this.app.workspace.openLinkText(c.path, "", false)))
        .addToggle((t) =>
          t.setValue(s.activePlayers.includes(c.path)).onChange(async (v) => {
            s.activePlayers = v ? [...s.activePlayers, c.path] : s.activePlayers.filter((p) => p !== c.path);
            await this.save();
          }),
        );
    }
  }

  private drawDevices(el: HTMLElement) {
    el.createEl("h4", { text: "Devices" });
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
        if (d.characterPath && !chars.some((c) => c.path === d.characterPath)) dd.addOption(d.characterPath, this.hub.characterName(d.characterPath));
        dd.setValue(d.characterPath ?? "").onChange(async (v) => {
          d.characterPath = v || null;
          if (v && !this.hub.settings.session.activePlayers.includes(v)) this.hub.settings.session.activePlayers.push(v);
          await this.hub.saveSettings();
          this.server.broadcast("me", {}, d.token);
          this.hub.trigger("session");
          this.notify();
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

  private drawMode(el: HTMLElement) {
    el.createEl("h4", { text: "Mode" });
    const s = this.hub.settings.session;
    el.createDiv({ cls: "player-hub-muted", text: "Players always have their own inventory. Open more for them:" });

    /** One card per mode: the main switch, and its options inside when it is on. */
    const card = (mode: Mode, name: string, desc: string): HTMLElement | null => {
      const c = el.createDiv({ cls: "player-hub-mode" });
      new Setting(c)
        .setName(name)
        .setDesc(desc)
        .addToggle((t) =>
          t.setValue(s.modes.includes(mode)).onChange(async (v) => {
            s.modes = v ? [...s.modes.filter((m) => m !== mode), mode] : s.modes.filter((m) => m !== mode);
            await this.save();
            this.draw();
          }),
        );
      return s.modes.includes(mode) ? c.createDiv({ cls: "player-hub-subs" }) : null;
    };

    /** A one-line option: name (full path in the tooltip), optional icon buttons, and a switch. */
    const sub = (parent: HTMLElement, name: string, tooltip: string, on: boolean, change: (v: boolean) => Promise<void>, buttons: { icon: string; tip: string; run: () => void }[] = []) => {
      const row = parent.createDiv({ cls: "player-hub-sub" });
      row.createSpan({ cls: "player-hub-sub-name", text: name, attr: { title: tooltip } });
      for (const b of buttons) {
        const btn = row.createDiv({ cls: "clickable-icon", attr: { "aria-label": b.tip } });
        setIcon(btn, b.icon);
        btn.onclick = b.run;
      }
      new ToggleComponent(row).setValue(on).onChange(change);
    };
    const empty = (parent: HTMLElement, text: string) => parent.createDiv({ cls: "player-hub-sub player-hub-muted", text });

    const hasTrade = this.hub.has("trade");
    const hasBank = this.hub.has("bank");
    // Without trade, the bank is its own mode.
    if (hasBank && !hasTrade) card("bank", "Bank", "Players can deposit and withdraw at their bank.");
    const town = hasTrade ? card("town", "Town", hasBank ? "Players can trade with the open merchants, and use their bank if it is open." : "Players can trade with the open merchants.") : null;
    if (town) {
      if (hasBank)
        sub(town, "Bank", "Players can deposit and withdraw at their bank.", s.modes.includes("bank"), async (v) => {
          s.modes = v ? [...s.modes.filter((m) => m !== "bank"), "bank"] : s.modes.filter((m) => m !== "bank");
          await this.save();
        });
      const merchants = this.hub.notesWith("merchant");
      if (!merchants.length) empty(town, "No note has a merchant block yet.");
      for (const p of merchants) {
        const buttons = s.shops[p] ? [{ icon: "refresh-cw", tip: "Restock", run: () => void this.actions.restock(p) }] : [];
        sub(town, this.hub.characterName(p), p, s.merchants.includes(p), async (v) => {
          s.merchants = v ? [...s.merchants, p] : s.merchants.filter((x) => x !== p);
          if (v) await this.actions.shop(p).catch((e) => new Notice((e as Error).message));
          await this.save();
        }, buttons);
      }
      const h = this.hub.rules.trade.haggle;
      if (h)
        sub(town, "Haggling", `Players roll ${h.roll} vs ${h.dc}, once per merchant.`, s.haggle, async (v) => {
          s.haggle = v;
          await this.save();
        }, [{ icon: "rotate-ccw", tip: "Reset haggle results", run: () => void ((s.haggled = {}), this.save()) }]);
    }


    const stash = card("stash", "Stashes", "Players can use the open stashes they have access to.");
    if (stash) {
      const stashes = this.hub.notesWith("stash");
      if (!stashes.length) empty(stash, "No note has a stash block yet.");
      for (const p of stashes)
        sub(stash, this.hub.characterName(p), p, s.stashes.includes(p), async (v) => {
          s.stashes = v ? [...s.stashes, p] : s.stashes.filter((x) => x !== p);
          await this.save();
        });
    }
  }

  private drawLog(el: HTMLElement) {
    el.createEl("h4", { text: "Recent actions" });
    if (!this.actions.recent.length) {
      el.createDiv({ cls: "player-hub-muted", text: "Nothing yet." });
      return;
    }
    const ul = el.createEl("ul", { cls: "player-hub-log" });
    for (const l of this.actions.recent.slice(0, 20)) ul.createEl("li", { text: l });
  }
}
