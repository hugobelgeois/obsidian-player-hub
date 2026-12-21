import * as http from "http";
import { iconSvg } from "../render/icon";
import * as os from "os";
import { randomBytes } from "crypto";
import { TFile } from "obsidian";
import { WEB_CSS, WEB_JS } from "virtual:webapp";
import { noteName, type Hub } from "../hub";
import { ScriptError } from "../scripts/api";
import type { Scripts } from "../scripts/runtime";
import { SaveConflict, type Pages } from "../pages/registry";
import { StaleRender, collectThemeVars, dropAllLive, interact, themeClass } from "../render/html";
import type { Device } from "../settings";
import { unwrapLink } from "../layout/links";

/** A request being answered (see HubServer's routes). */
interface Request {
  req: http.IncomingMessage;
  res: http.ServerResponse;
  url: URL;
}
interface DeviceRequest extends Request {
  device: Device;
}
interface PlayerRequest extends DeviceRequest {
  /** The player's character note. */
  me: string;
  fileUrl: (path: string) => string;
  resolveLink: (link: string, source: string) => string | null;
}
type Route<R> = (r: R) => unknown;
/** A server-sent event as written to a phone's event stream. */
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** A route's handler (own keys only: "GET /constructor" is not one). */
const routeOf = <R>(routes: Record<string, Route<R>>, key: string): Route<R> | undefined => (Object.prototype.hasOwnProperty.call(routes, key) ? routes[key] : undefined);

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

interface Client {
  token: string;
  res: http.ServerResponse;
}

/** Local web server the players' phones connect to. */
export class HubServer {
  private server: http.Server | null = null;
  private clients = new Set<Client>();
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
    const msg = sse(event, data);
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
    const now = Date.now();
    for (const [token, r] of this.recent) if (r.until <= now) this.recent.delete(token);
    for (const c of this.clients) {
      const hold = this.held.get(c.token);
      if (hold) {
        for (const [p, t] of changes) hold.set(p, Math.max(t, hold.get(p) ?? 0));
        continue;
      }
      const r = this.recent.get(c.token);
      const paths = [...changes].filter(([p, t]) => !(r && p === r.path && t <= r.at)).map(([p]) => p);
      if (paths.length) c.res.write(sse("refresh", { paths }));
    }
  }

  /** Ends holding refreshes for a phone; sends what its page (rendered at `renderedAt` from `path`) lacks. */
  private release(token: string, path: string | null, renderedAt: number) {
    const hold = this.held.get(token);
    this.held.delete(token);
    if (path) this.recent.set(token, { path, at: renderedAt, until: Date.now() + 2000 });
    if (!hold) return;
    const missing = [...hold].filter(([p, t]) => p !== path || t > renderedAt).map(([p]) => p);
    if (missing.length) for (const c of this.clients) if (c.token === token) c.res.write(sse("refresh", { paths: missing }));
  }

  connectedTokens(): Set<string> {
    return new Set([...this.clients].map((c) => c.token));
  }

  // ---------- routing ----------

  /**
   * Routes ("METHOD /path" -> handler), by who may use them: anyone, a known device, a device
   * linked to a character. An unknown device gets 401 and an unlinked one 403 before any 404.
   */
  private readonly openRoutes: Record<string, Route<Request>> = {
    "GET /": ({ res }) => this.sendShell(res),
    "GET /index.html": ({ res }) => this.sendShell(res),
    "GET /theme.css": ({ res }) => this.send(res, 200, collectThemeVars(), "text/css; charset=utf-8"),
    "GET /manifest.webmanifest": ({ res }) => this.json(res, 200, { name: "Player Hub", short_name: "Player Hub", display: "standalone", start_url: "/" }),
    "POST /api/hello": async ({ req, res }) => {
      const body = await this.body(req);
      return this.json(res, 200, await this.hello(String(body.token ?? ""), String(body.name ?? "").slice(0, 40)));
    },
  };

  private readonly deviceRoutes: Record<string, Route<DeviceRequest>> = {
    "GET /api/events": ({ req, res, device }) => this.events(req, res, device),
    "GET /api/me": async ({ res, device }) => this.json(res, 200, await this.me(device)),
  };

  private readonly playerRoutes: Record<string, Route<PlayerRequest>> = {
    "GET /api/page": async ({ res, url, device, me, fileUrl, resolveLink }) => {
      const view = await this.pages.page(url.searchParams.get("path") ?? "", url.searchParams.get("tab"), me, fileUrl, resolveLink, device.token, url.searchParams.get("template"));
      return this.json(res, 200, view);
    },
    // A checkbox, input or button used on the phone, replayed on the live render of the player's page.
    "POST /api/interact": async ({ req, res, device, me, fileUrl, resolveLink }) => {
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
          const view = await this.pages.page(me, typeof body.tab === "string" ? body.tab : null, me, fileUrl, resolveLink, device.token, String(body.template ?? ""));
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
    },
    // Text changed by a script tab on the phone.
    "POST /api/save": async ({ req, res, me }) => {
      const body = await this.body(req);
      try {
        await this.pages.saveTab(String(body.path ?? ""), String(body.tab ?? ""), String(body.base ?? ""), String(body.text ?? ""), me, String(body.template ?? ""));
        return this.json(res, 200, { ok: true });
      } catch (e) {
        if (e instanceof SaveConflict) return this.json(res, 409, { error: e.message });
        return this.json(res, 400, { error: (e as Error).message });
      }
    },
    "GET /api/tree": ({ res }) => this.json(res, 200, this.hub.visibleTree()),
    "GET /api/note": async ({ res, url, me, fileUrl, resolveLink }) => {
      const path = url.searchParams.get("path") ?? "";
      const f = this.hub.app.vault.getAbstractFileByPath(path);
      if (f instanceof TFile && this.pages.templateOf(path, me)) return this.json(res, 200, { path, title: f.basename, asPage: true });
      if (!(f instanceof TFile) || f.extension !== "md" || !this.hub.isVisible(path)) return this.json(res, 403, { error: "This note is not shared." });
      return this.json(res, 200, { path, title: f.basename, ...(await this.pages.note(path, fileUrl, resolveLink)) });
    },
    "GET /api/file": ({ res, url }) => {
      // By path, or by a link as written in a note (e.g. a statblock's image field).
      const link = url.searchParams.get("l");
      if (link === null) return this.file(res, url.searchParams.get("p") ?? "");
      return this.file(res, this.hub.linkDest(link, url.searchParams.get("from") ?? "")?.path ?? "");
    },
    /*
     * A tapped link ([[...]] anywhere on the phone): the "link" action says what it shows (e.g. an
     * item's sheet); else a note the player may see opens in the vault browser.
     */
    "POST /api/link": async ({ req, res, me, fileUrl, resolveLink }) => {
      const body = await this.body(req);
      const link = unwrapLink(String(body.link ?? ""));
      const from = String(body.from ?? "");
      if (link && this.scripts.defs("actions").some((d) => d.name === "link")) {
        try {
          const out = await this.scripts.call("link", { link, from }, me, { fileUrl, resolveLink });
          if (out.result) return this.json(res, 200, { sheet: out.result });
        } catch (e) {
          console.error("Player Hub: the link action failed", e);
        }
      }
      const note = link ? resolveLink(link, from) : null;
      return this.json(res, 200, note ? { note } : {});
    },
    // An action of the settings (Settings → Scripts → Actions), run for this player.
    "POST /api/call": async ({ req, res, me, fileUrl, resolveLink }) => {
      const body = await this.body(req);
      const out = await this.scripts.call(String(body.name ?? ""), body.args ?? {}, me, { fileUrl, resolveLink });
      return this.json(res, 200, out);
    },
  };

  private async handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? "/", "http://x");
    const route = `${req.method} ${url.pathname}`;
    const open = routeOf(this.openRoutes, route);
    if (open) return open({ req, res, url });

    const device = this.device(req, url);
    if (!device) return this.json(res, 401, { error: "Unknown device. Reload the page." });
    device.lastSeen = Date.now();
    const forDevice = routeOf(this.deviceRoutes, route);
    if (forDevice) return forDevice({ req, res, url, device });

    const me = device.characterPath;
    if (!me) return this.json(res, 403, { error: "Waiting for the DM to link you to a character." });
    const forPlayer = routeOf(this.playerRoutes, route);
    if (!forPlayer) return this.json(res, 404, { error: "Not found" });
    const fileUrl = (vp: string) => `/api/file?p=${encodeURIComponent(vp)}&t=${encodeURIComponent(device.token)}`;
    const resolveLink = (link: string, source: string) => {
      const dest = this.hub.linkDest(link, source);
      return dest && dest.extension === "md" && this.hub.isVisible(dest.path) ? dest.path : null;
    };
    return forPlayer({ req, res, url, device, me, fileUrl, resolveLink });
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
      character: linked ? noteName(d.characterPath!) : null,
      templates: templates.map((t) => ({ ...t, ...this.iconFor(t.id) })),
      vault: linked && this.hub.hasVisibleNote(),
      menuIcon: iconSvg("menu"),
      diceInText: this.hub.settings.diceInText,
      css: this.hub.settings.globalCss,
      theme: themeClass(),
    };
  }

  /** A template's icon as SVG markup; iconOrder >= 0 puts it in the bottom bar (in settings order). */
  private iconFor(id: string): { icon: string | null; iconOrder: number } {
    const list = this.hub.settings.templates;
    const i = list.findIndex((t) => t.id === id);
    const t = list[i];
    const icon = t?.icon ? iconSvg(t.icon) : null;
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
    res.write(sse("hello", {}));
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

  /** The page phones load (the app's code inlined), built once per theme and language. */
  private shellCache: { key: string; html: string } | null = null;
  private sendShell(res: http.ServerResponse) {
    const theme = themeClass();
    const lang = langTag(this.hub.settings.language);
    const key = `${theme}|${lang}`;
    if (this.shellCache?.key !== key) this.shellCache = { key, html: shellHtml(theme, lang) };
    this.send(res, 200, this.shellCache.html, "text/html; charset=utf-8");
  }

  private body(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      // Chunks are joined before decoding: a character may be split between two chunks.
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (c: Buffer) => {
        chunks.push(c);
        size += c.length;
        if (size > 1e6) {
          reject(new ScriptError("Request too large", 413));
          req.destroy();
        }
      });
      req.on("end", () => {
        try {
          const data = Buffer.concat(chunks).toString("utf8");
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

/** A language setting as an `<html lang>` value ("en" when it isn't a language tag). */
export function langTag(lang: string | undefined): string {
  const t = (lang ?? "").trim();
  return /^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(t) ? t : "en";
}

/** The page phones load: the app's CSS and code inlined. */
function shellHtml(theme: string, lang: string): string {
  return `<!doctype html>
<html lang="${lang}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#1e1e1e">
<link rel="manifest" href="/manifest.webmanifest">
<title>Player Hub</title>
<link rel="stylesheet" href="/theme.css">
<style>${WEB_CSS}</style>
</head><body class="${theme} player-hub-web">
<div id="app"></div>
<script>${WEB_JS.replace(/<\/script/gi, "<\\/script")}</script>
</body></html>`;
}
