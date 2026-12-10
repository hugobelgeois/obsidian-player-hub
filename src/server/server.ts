import * as http from "http";
import { iconSvg } from "../render/icon";
import * as os from "os";
import { randomBytes } from "crypto";
import { TFile } from "obsidian";
import { WEB_CSS, WEB_JS } from "virtual:webapp";
import type { Hub } from "../hub";
import { ScriptError } from "../scripts/api";
import type { Scripts } from "../scripts/runtime";
import { SaveConflict, type Pages } from "../pages/registry";
import { StaleRender, collectThemeVars, dropAllLive, interact } from "../render/html";
import type { Device } from "../settings";

const MEDIA: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  ogg: "audio/ogg",
  wav: "audio/wav",
};

const svg = (id: string) => iconSvg(id);

interface Client {
  token: string;
  res: http.ServerResponse;
}

/** Local web server the players' phones connect to. */
export class HubServer {
  private server: http.Server | null = null;
  private clients = new Set<Client>();
  private css: string | null = null;
  private pingTimer: number | null = null;
  error: string | null = null;

  constructor(private hub: Hub, private scripts: Scripts, private pages: Pages, private onDevicesChanged: () => void) {}

  get running() {
    return !!this.server?.listening;
  }

  get port() {
    return this.hub.settings.port;
  }

  /** LAN URLs where phones can reach the server. */
  urls(): string[] {
    const VIRTUAL = /vEthernet|WSL|Hyper-V|VirtualBox|VMware|Docker|Loopback|Bluetooth|vboxnet|veth|br-|tailscale|zerotier/i;
    const rank = (iface: string, ip: string) => {
      if (ip.startsWith("169.254.")) return 9; // no network (APIPA)
      if (VIRTUAL.test(iface)) return 8; // virtual machines, WSL, VPNs
      if (ip.startsWith("192.168.")) return 0;
      if (ip.startsWith("10.")) return 1;
      if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return 2;
      return 3;
    };
    const found: { url: string; rank: number }[] = [];
    for (const [iface, list] of Object.entries(os.networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family === "IPv4" && !a.internal) found.push({ url: `http://${a.address}:${this.port}`, rank: rank(iface, a.address) });
      }
    }
    found.sort((a, b) => a.rank - b.rank);
    const usable = found.filter((f) => f.rank < 9);
    const list = (usable.length ? usable : found).map((f) => f.url);
    return list.length ? list : [`http://localhost:${this.port}`];
  }

  start(): Promise<void> {
    if (this.server) return Promise.resolve();
    this.css = null;
    this.error = null;
    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => {
        this.handle(req, res).catch((e) => this.fail(res, e));
      });
      srv.on("error", (e: NodeJS.ErrnoException) => {
        this.error = e.code === "EADDRINUSE" ? `Port ${this.port} is already in use.` : e.message;
        this.server = null;
        this.hub.trigger("server");
        resolve();
      });
      srv.listen(this.port, "0.0.0.0", () => {
        this.server = srv;
        this.pingTimer = window.setInterval(() => this.broadcast("ping", {}), 25000);
        this.hub.trigger("server");
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = null;
    for (const c of this.clients) c.res.end();
    this.clients.clear();
    dropAllLive();
    const srv = this.server;
    this.server = null;
    if (srv) await new Promise<void>((r) => srv.close(() => r()));
    this.hub.trigger("server");
  }

  /** Tells phones to reload what they show. */
  broadcast(event: string, data: unknown, onlyToken?: string) {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const c of this.clients) if (!onlyToken || c.token === onlyToken) c.res.write(msg);
  }

  /**
   * Phones handling a tap (token -> note changes held meanwhile, path -> time). Their reply
   * carries the page re-rendered, so only changes made after that render are sent afterwards.
   */
  private held = new Map<string, Map<string, number>>();
  /** Phones that just got a page re-rendered from `path` at `at` (until `until`): earlier changes are already shown. */
  private recent = new Map<string, { path: string; at: number; until: number }>();

  /** Tells phones that notes changed (path -> time of the change). */
  refresh(changes: Map<string, number>) {
    for (const c of this.clients) {
      const hold = this.held.get(c.token);
      if (hold) {
        for (const [p, t] of changes) hold.set(p, Math.max(t, hold.get(p) ?? 0));
        continue;
      }
      const r = this.recent.get(c.token);
      const paths = [...changes].filter(([p, t]) => !(r && r.until > Date.now() && p === r.path && t <= r.at)).map(([p]) => p);
      if (paths.length) c.res.write(this.refreshMsg(paths));
    }
  }

  private refreshMsg(paths: string[]) {
    return `event: refresh
data: ${JSON.stringify({ paths })}

`;
  }

  /** Ends holding refreshes for a phone; sends what its page (rendered at `renderedAt` from `path`) lacks. */
  private release(token: string, path: string | null, renderedAt: number) {
    const hold = this.held.get(token);
    this.held.delete(token);
    if (path) this.recent.set(token, { path, at: renderedAt, until: Date.now() + 2000 });
    if (!hold) return;
    const missing = [...hold].filter(([p, t]) => p !== path || t > renderedAt).map(([p]) => p);
    if (missing.length) for (const c of this.clients) if (c.token === token) c.res.write(this.refreshMsg(missing));
  }

  connectedTokens(): Set<string> {
    return new Set([...this.clients].map((c) => c.token));
  }

  // ---------- routing ----------

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://x");
    const p = url.pathname;
    if (req.method === "GET" && (p === "/" || p === "/index.html")) return this.send(res, 200, this.shell(), "text/html; charset=utf-8");
    if (req.method === "GET" && p === "/theme.css") return this.send(res, 200, collectThemeVars(), "text/css; charset=utf-8");
    if (req.method === "GET" && p === "/manifest.webmanifest")
      return this.json(res, 200, { name: "Player Hub", short_name: "Player Hub", display: "standalone", start_url: "/" });

    if (req.method === "POST" && p === "/api/hello") {
      const body = await this.body(req);
      return this.json(res, 200, await this.hello(String(body.token ?? ""), String(body.name ?? "").slice(0, 40)));
    }

    const device = this.device(req, url);
    if (!device) return this.json(res, 401, { error: "Unknown device. Reload the page." });
    device.lastSeen = Date.now();

    if (req.method === "GET" && p === "/api/events") return this.events(req, res, device);
    if (req.method === "GET" && p === "/api/me") return this.json(res, 200, await this.me(device));

    const me = device.characterPath;
    if (!me) return this.json(res, 403, { error: "Waiting for the DM to link you to a character." });
    const fileUrl = (vp: string) => `/api/file?p=${encodeURIComponent(vp)}&t=${encodeURIComponent(device.token)}`;

    const resolveLink = (link: string, source: string) => {
      const target = link.split("|")[0].split("#")[0];
      const dest = target ? this.hub.app.metadataCache.getFirstLinkpathDest(target, source) : null;
      return dest && dest.extension === "md" && this.hub.isVisible(dest.path) ? dest.path : null;
    };

    if (req.method === "GET" && p === "/api/page") {
      const view = await this.pages.page(url.searchParams.get("path") ?? "", url.searchParams.get("tab"), me, fileUrl, resolveLink, device.token);
      return this.json(res, 200, view);
    }
    // A checkbox, input or button used on the phone, replayed on the live render of the player's page.
    if (req.method === "POST" && p === "/api/interact") {
      const body = await this.body(req);
      const note = this.hub.file(me);
      const before = note.stat.mtime;
      this.held.set(device.token, new Map());
      let rendered: string | null = null;
      let at = 0;
      try {
        const html = await interact(device.token, me, body as never);
        // The page's script saved to the note: render the page again (derived values, limits...)
        // and send it with this reply, rather than through a refresh round trip.
        if (note.stat.mtime !== before && body.path === me) {
          at = Date.now();
          const view = await this.pages.page(me, typeof body.tab === "string" ? body.tab : null, me, fileUrl, resolveLink, device.token);
          rendered = me;
          return this.json(res, 200, { view });
        }
        return this.json(res, 200, html);
      } catch (e) {
        if (e instanceof StaleRender) return this.json(res, 409, { error: e.message });
        throw e;
      } finally {
        this.release(device.token, rendered, at);
      }
    }
    // Text changed by a script tab on the phone.
    if (req.method === "POST" && p === "/api/save") {
      const body = await this.body(req);
      try {
        await this.pages.saveTab(String(body.path ?? ""), String(body.tab ?? ""), String(body.base ?? ""), String(body.text ?? ""), me);
        return this.json(res, 200, { ok: true });
      } catch (e) {
        if (e instanceof SaveConflict) return this.json(res, 409, { error: e.message });
        return this.json(res, 400, { error: (e as Error).message });
      }
    }
    if (req.method === "GET" && p === "/api/tree") return this.json(res, 200, this.hub.visibleTree());
    if (req.method === "GET" && p === "/api/note") {
      const path = url.searchParams.get("path") ?? "";
      const f = this.hub.app.vault.getAbstractFileByPath(path);
      if (f instanceof TFile && this.pages.templateOf(path, me)) return this.json(res, 200, { path, title: f.basename, asPage: true });
      if (!(f instanceof TFile) || f.extension !== "md" || !this.hub.isVisible(path)) return this.json(res, 403, { error: "This note is not shared." });
      return this.json(res, 200, { path, title: f.basename, ...(await this.pages.note(path, fileUrl, resolveLink)) });
    }
    if (req.method === "GET" && p === "/api/file") {
      // By path, or by a link as written in a note (e.g. a statblock's image field).
      const link = url.searchParams.get("l");
      if (link === null) return this.file(res, url.searchParams.get("p") ?? "");
      const dest = this.hub.app.metadataCache.getFirstLinkpathDest(link.split("|")[0].split("#")[0].trim(), url.searchParams.get("from") ?? "");
      return this.file(res, dest?.path ?? "");
    }
    /*
     * A tapped link ([[...]] anywhere on the phone): the "link" action says what it shows (e.g. an
     * item's sheet); else a note the player may see opens in the vault browser.
     */
    if (req.method === "POST" && p === "/api/link") {
      const body = await this.body(req);
      const link = String(body.link ?? "").trim().replace(/^!?\[\[|\]\]$/g, "").trim();
      const from = String(body.from ?? "");
      if (link && this.scripts.defs("actions").some((d) => d.name === "link")) {
        try {
          const out = await this.scripts.call("link", { link, from }, me, { fileUrl, resolveLink });
          if (out.result) return this.json(res, 200, { sheet: out.result });
        } catch (e) {
          console.error("Player Hub: the link action failed", e);
        }
      }
      const note = link ? resolveLink(link.split("|")[0].trim().replace(/^["']+|["']+$/g, ""), from) : null;
      return this.json(res, 200, note ? { note } : {});
    }
    // An action of the settings (Settings → Scripts → Actions), run for this player.
    if (req.method === "POST" && p === "/api/call") {
      const body = await this.body(req);
      const out = await this.scripts.call(String(body.name ?? ""), body.args ?? {}, me, { fileUrl, resolveLink });
      return this.json(res, 200, out);
    }
    return this.json(res, 404, { error: "Not found" });
  }

  private async hello(token: string, name: string) {
    const devices = this.hub.settings.devices;
    let d = token ? devices[token] : undefined;
    if (!d) {
      const t = randomBytes(18).toString("base64url");
      d = { token: t, name: name || "Player", characterPath: null, lastSeen: Date.now() };
      devices[t] = d;
      void this.hub.saveSettings();
      this.onDevicesChanged();
    } else if (name && d.name !== name) {
      d.name = name;
      void this.hub.saveSettings();
      this.onDevicesChanged();
    }
    return { token: d.token, ...(await this.me(d)) };
  }

  private async me(d: Device) {
    const linked = !!d.characterPath && !!this.hub.app.vault.getAbstractFileByPath(d.characterPath);
    const templates = linked ? this.pages.templatesFor(d.characterPath!) : [];
    return {
      name: d.name,
      status: linked ? "linked" : "pending",
      character: linked ? this.hub.characterName(d.characterPath!) : null,
      templates: templates.map((t) => ({ ...t, ...this.iconFor(t.id) })),
      vault: linked && this.hub.visibleTree().length > 0,
      menuIcon: svg("menu"),
      diceInText: this.hub.settings.diceInText,
      css: this.hub.settings.globalCss,
      theme: document.body.classList.contains("theme-dark") ? "theme-dark" : "theme-light",
    };
  }

  /** A template's icon as SVG markup; iconOrder >= 0 puts it in the bottom bar (in settings order). */
  private iconFor(id: string): { icon: string | null; iconOrder: number } {
    const list = this.hub.settings.templates;
    const i = list.findIndex((t) => t.id === id);
    const t = list[i];
    const icon = t?.icon ? svg(t.icon) : null;
    return { icon, iconOrder: icon && t.inBar !== false ? i : -1 };
  }

  private device(req: http.IncomingMessage, url: URL): Device | undefined {
    const token = (req.headers["x-hub-token"] as string | undefined) ?? url.searchParams.get("t") ?? "";
    return token ? this.hub.settings.devices[token] : undefined;
  }

  private events(req: http.IncomingMessage, res: http.ServerResponse, d: Device) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`event: hello\ndata: {}\n\n`);
    const client = { token: d.token, res };
    this.clients.add(client);
    this.onDevicesChanged();
    req.on("close", () => {
      this.clients.delete(client);
      this.onDevicesChanged();
    });
  }

  private async file(res: http.ServerResponse, vaultPath: string) {
    const f = this.hub.app.vault.getAbstractFileByPath(vaultPath);
    const type = f instanceof TFile ? MEDIA[f.extension.toLowerCase()] : undefined;
    if (!(f instanceof TFile) || !type) return this.json(res, 404, { error: "Not found" });
    const data = await this.hub.app.vault.readBinary(f);
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "max-age=3600" });
    res.end(Buffer.from(data));
  }

  // ---------- helpers ----------

  private shell(): string {
    return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#1e1e1e">
<link rel="manifest" href="/manifest.webmanifest">
<title>Player Hub</title>
<link rel="stylesheet" href="/theme.css">
<style>${WEB_CSS}</style>
</head><body class="${document.body.classList.contains("theme-dark") ? "theme-dark" : "theme-light"} player-hub-web">
<div id="app"></div>
<script>${WEB_JS.replace(/<\/script/gi, "<\\/script")}</script>
</body></html>`;
  }

  private body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (c: Buffer) => {
        data += c.toString("utf8");
        if (data.length > 1e6) {
          reject(new ScriptError("Request too large", 413));
          req.destroy();
        }
      });
      req.on("end", () => {
        try {
          resolve(data ? JSON.parse(data) : {});
        } catch {
          reject(new ScriptError("Invalid JSON"));
        }
      });
      req.on("error", reject);
    });
  }

  private send(res: http.ServerResponse, status: number, body: string, type: string, cache = "no-store") {
    res.writeHead(status, { "Content-Type": type, "Cache-Control": cache });
    res.end(body);
  }

  private json(res: http.ServerResponse, status: number, data: unknown) {
    this.send(res, status, JSON.stringify(data), "application/json; charset=utf-8");
  }

  private fail(res: http.ServerResponse, e: unknown) {
    const status = e instanceof ScriptError ? e.status : 500;
    if (status === 500) console.error("Player Hub server:", e);
    if (!res.headersSent) this.json(res, status, { error: (e as Error).message ?? String(e) });
    else res.end();
  }
}
