import { Component, FileSystemAdapter, MarkdownRenderer, TFile, type App } from "obsidian";
import type { Interaction, RenderedHtml } from "../protocol";
import { serialQueue } from "../queue";
import { splitSelectors } from "../ui/scopeCss";
import { pushTo } from "../maps";

export type { Interaction, RenderedHtml } from "../protocol";

/** Resolves a wiki link to a vault path the player may open, or null. */
export type LinkResolver = (linktext: string, sourcePath: string) => string | null;

/** Classes the phone wraps rendered HTML in (see HtmlPage.svelte). */
const WRAPPER_CLASSES = ["markdown-rendered", "markdown-preview-view"];

/** Elements whose use on the phone is forwarded to the live render. */
const CONTROLS = "input, select, textarea, button, [onclick]";

/** A render kept alive so the phone's checkboxes, inputs and buttons can drive it. */
interface LiveRender {
  app: App;
  host: HTMLElement;
  component: Component;
  sourcePath: string;
}

const live = new Map<string, LiveRender>();

/** Raised when the phone's page no longer matches the live render. */
export class StaleRender extends Error {}

/**
 * Renders markdown with Obsidian's renderer (so other plugins' code blocks, e.g. statblocks,
 * render too) and returns the HTML, with vault images rewritten to the hub's file route,
 * plus exactly the CSS rules that apply to it.
 *
 * With `liveKey`, the rendered DOM is kept (replacing the previous one under that key) and
 * its controls are numbered, so `interact()` can replay the phone's input on it: the scripts
 * of the rendered blocks (e.g. statblock layouts) then run as if used in Obsidian.
 * Without it, controls are disabled since nothing would handle them.
 *
 * `activeNote`: the note block scripts take as the open one (default: `sourcePath`), e.g. the
 * character whose stats an item's statblock calculates with.
 */
export function renderMarkdownToHtml(
  app: App,
  markdown: string,
  sourcePath: string,
  fileUrl: (vaultPath: string) => string,
  resolveLink?: LinkResolver,
  liveKey?: string,
  activeNote = sourcePath,
): Promise<RenderedHtml> {
  return serialized(() =>
    asActiveFile(app, activeNote, async () => {
      const host = offscreenHost();
      const component = new Component();
      component.load();
      let keep = false;
      try {
        await MarkdownRenderer.render(app, markdown, host, sourcePath, component);
        await settle(host, quietFor(markdown));
        prepare(app, host, sourcePath, fileUrl, resolveLink);
        if (liveKey) {
          dropLive(liveKey);
          live.set(liveKey, { app, host, component, sourcePath });
          keep = true;
        }
        return snapshot(host, !!liveKey);
      } finally {
        if (!keep) {
          component.unload();
          host.remove();
        }
      }
    }),
  );
}

/**
 * Several markdown texts of one note (e.g. the pieces Note text elements show) rendered in one go:
 * one turn of the render queue and one wait for async renderers, however many there are. Their
 * HTML and CSS, in order; controls disabled (nothing is kept live).
 */
export function renderManyToHtml(app: App, markdowns: string[], sourcePath: string, fileUrl: (vaultPath: string) => string, resolveLink?: LinkResolver): Promise<RenderedHtml[]> {
  if (!markdowns.length) return Promise.resolve([]);
  return serialized(() =>
    asActiveFile(app, sourcePath, async () => {
      const host = offscreenHost();
      const component = new Component();
      component.load();
      try {
        const boxes: HTMLElement[] = [];
        for (const md of markdowns) {
          const box = host.createDiv();
          boxes.push(box);
          await MarkdownRenderer.render(app, md, box, sourcePath, component);
        }
        await settle(host, quietFor(markdowns.join("\n")));
        prepare(app, host, sourcePath, fileUrl, resolveLink);
        return boxes.map((b) => snapshot(b, false));
      } finally {
        component.unload();
        host.remove();
      }
    }),
  );
}

/** Where a render is made: out of sight, as wide as a phone. */
function offscreenHost(): HTMLElement {
  const host = document.body.createDiv({ cls: "player-hub-offscreen markdown-rendered markdown-preview-view" });
  host.style.cssText = "position:fixed;left:-10000px;top:0;width:420px;visibility:hidden;pointer-events:none;";
  return host;
}

/**
 * How long a render must stay unchanged before it is taken (ms). Only code blocks (statblocks,
 * dataview…), inline code (inline queries), embeds and math are drawn later by other renderers:
 * markdown without them is done at once.
 */
export function quietFor(markdown: string): number {
  return /`|~~~|!\[\[|\$/.test(markdown) ? 150 : 20;
}

/** Replays a control used on the phone on the live render, and returns the page as it is now. */
export function interact(liveKey: string, sourcePath: string, i: Interaction): Promise<RenderedHtml> {
  return serialized(async () => {
    const r = live.get(liveKey);
    if (!r || r.sourcePath !== sourcePath) throw new StaleRender("This page changed. Reloading…");
    const el = r.host.querySelector<HTMLElement>(`[data-ph-ctl="${Number(i.ctl)}"]`);
    if (!el || (i.tag && el.tagName.toLowerCase() !== i.tag)) throw new StaleRender("This page changed. Reloading…");
    if ((el as HTMLInputElement).disabled) throw new StaleRender("This control is disabled.");
    await asActiveFile(r.app, r.sourcePath, async () => {
      const fire = () => {
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      };
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
        if (i.click || i.checked === undefined) el.click();
        else if (el.checked !== !!i.checked) {
          el.checked = !!i.checked;
          fire();
        }
      } else if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement) {
        if (i.click) el.click();
        else {
          el.value = String(i.value ?? "");
          fire();
        }
      } else el.click();
      await settle(r.host, 150, 1500);
    });
    return snapshot(r.host, true);
  });
}

/** Forgets the live render kept under this key. */
export function dropLive(liveKey: string) {
  const r = live.get(liveKey);
  if (!r) return;
  live.delete(liveKey);
  r.component.unload();
  r.host.remove();
}

export function dropAllLive() {
  for (const k of [...live.keys()]) dropLive(k);
}

/** Renders one at a time: `asActiveFile` changes app state for the duration of a render. */
const serialized = serialQueue();

/** Obsidian's theme now: "theme-dark" or "theme-light" (the phones follow it). */
export function themeClass(): "theme-dark" | "theme-light" {
  return document.body.classList.contains("theme-dark") ? "theme-dark" : "theme-light";
}

/**
 * Block scripts (e.g. statblock layouts) find "their" note with `app.workspace.getActiveFile()`.
 * While rendering for a phone, that must be the rendered note (or the one asked for), not the one open in Obsidian.
 */
async function asActiveFile<T>(app: App, path: string, fn: () => Promise<T>): Promise<T> {
  const file = app.vault.getAbstractFileByPath(path);
  if (!(file instanceof TFile)) return fn();
  const ws = app.workspace as unknown as { getActiveFile: () => TFile | null };
  const own = Object.prototype.hasOwnProperty.call(ws, "getActiveFile");
  const prev = ws.getActiveFile;
  ws.getActiveFile = () => file;
  try {
    return await fn();
  } finally {
    if (own) ws.getActiveFile = prev;
    else delete (ws as { getActiveFile?: unknown }).getActiveFile;
  }
}

/** One-time rewrite of a fresh render: media URLs, links, Obsidian-only buttons. */
function prepare(app: App, host: HTMLElement, sourcePath: string, fileUrl: (p: string) => string, resolveLink?: LinkResolver) {
  rewriteMedia(app, host, fileUrl);
  // Links: tapped on the phone, the server says what they show (the "link" action, e.g. an item's
  // sheet, or the note when the player may see it). Links to no note are marked unresolved.
  host.querySelectorAll("a.internal-link").forEach((a) => {
    const link = a.getAttribute("data-href") ?? a.getAttribute("href") ?? "";
    a.removeAttribute("href");
    a.removeAttribute("target");
    a.removeAttribute("data-href");
    a.setAttribute("data-ph-link", link);
    a.setAttribute("data-ph-from", sourcePath);
    const dest = resolveLink?.(link, sourcePath);
    if (dest) a.setAttribute("data-ph-note", dest);
    else a.classList.add("is-unresolved");
  });
  host.querySelectorAll(".edit-block-button, .copy-code-button, .collapse-indicator").forEach((e) => e.remove());
}

/** The HTML and CSS of a render, with the state of its controls written into attributes. */
function snapshot(host: HTMLElement, interactive: boolean): RenderedHtml {
  // Scripts set `checked`, `value`... as properties, which innerHTML does not serialize.
  host.querySelectorAll("input").forEach((i) => {
    if (i.type === "checkbox" || i.type === "radio") i.toggleAttribute("checked", i.checked);
    else if (i.type !== "file" && i.type !== "password") i.setAttribute("value", i.value);
  });
  host.querySelectorAll("textarea").forEach((t) => (t.textContent = t.value));
  host.querySelectorAll("option").forEach((o) => o.toggleAttribute("selected", o.selected));
  host.querySelectorAll("[data-ph-ctl]").forEach((e) => e.removeAttribute("data-ph-ctl"));
  let n = 0;
  host.querySelectorAll<HTMLElement>("*").forEach((e) => {
    if (e.hasAttribute("data-ph-note") || e.hasAttribute("data-ph-link")) return;
    if (!e.matches(CONTROLS) && typeof e.onclick !== "function") return;
    if (interactive) e.setAttribute("data-ph-ctl", String(n++));
    else if (e.matches("input, select, textarea, button")) e.setAttribute("disabled", "");
  });
  const classes = new Set<string>(WRAPPER_CLASSES);
  host.querySelectorAll("[class]").forEach((e) => e.classList.forEach((c) => classes.add(c)));
  return { html: host.innerHTML, css: cssIndex.cssFor(classes) };
}

/** Waits until async renderers (statblocks, embeds) stop changing the DOM. */
function settle(el: HTMLElement, quiet = 150, max = 2000): Promise<void> {
  return new Promise((resolve) => {
    let timer = window.setTimeout(done, quiet);
    const stop = window.setTimeout(done, max);
    const obs = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(done, quiet);
    });
    obs.observe(el, { childList: true, subtree: true, attributes: true });
    function done() {
      obs.disconnect();
      window.clearTimeout(timer);
      window.clearTimeout(stop);
      resolve();
    }
  });
}

function rewriteMedia(app: App, root: HTMLElement, fileUrl: (p: string) => string) {
  const adapter = app.vault.adapter;
  const basePath = adapter instanceof FileSystemAdapter ? adapter.getBasePath().replace(/\\/g, "/") : "";
  root.querySelectorAll<HTMLElement>("img[src], video[src], audio[src], source[src]").forEach((el) => {
    const src = el.getAttribute("src") ?? "";
    if (!src.startsWith("app://")) return;
    try {
      const u = new URL(src);
      let p = decodeURIComponent(u.pathname).replace(/^\/+/, "");
      const base = basePath.replace(/^\/+/, "");
      if (base && p.toLowerCase().startsWith(base.toLowerCase())) p = p.slice(base.length).replace(/^\/+/, "");
      el.setAttribute("src", fileUrl(p));
    } catch {
      el.removeAttribute("src");
    }
  });
  root.querySelectorAll<HTMLElement>("[style*='app://']").forEach((el) => el.style.removeProperty("background-image"));
}

/**
 * The theme's CSS variables (colors, fonts, sizes) as resolved on Obsidian's <body>,
 * so the phone app follows the DM's theme, snippets and Style Settings.
 */
export function collectThemeVars(): string {
  const vars = new Map<string, string>();
  const cs = getComputedStyle(document.body);
  for (let i = 0; i < cs.length; i++) {
    const name = cs[i];
    if (name.startsWith("--")) vars.set(name, cs.getPropertyValue(name).trim());
  }
  // Fallback when the browser doesn't enumerate custom properties: read them from theme rules.
  if (vars.size === 0) {
    const themeSel = /^(:root|html|body|\.theme-(dark|light)|body\.theme-(dark|light))(\s*,\s*(:root|html|body|\.theme-(dark|light)|body\.theme-(dark|light)))*$/;
    const want = themeClass() === "theme-dark" ? "theme-light" : "theme-dark";
    forEachStyleRule((r) => {
      if (!themeSel.test(r.selectorText.trim()) || r.selectorText.includes(want)) return;
      for (let i = 0; i < r.style.length; i++) {
        const n = r.style[i];
        if (n.startsWith("--")) vars.set(n, r.style.getPropertyValue(n).trim());
      }
    });
  }
  const body = [...vars].filter(([, v]) => v && !v.includes("app://")).map(([k, v]) => `${k}: ${v};`).join("\n");
  return `body.player-hub-web {\n${body}\n}\n`;
}

/** The rules of each loaded style sheet (cross-origin sheets, whose rules can't be read, are skipped). */
function eachSheet(fn: (rules: CSSRuleList) => void) {
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      fn(sheet.cssRules);
    } catch {
      /* cross-origin sheet */
    }
  }
}

function forEachStyleRule(fn: (r: CSSStyleRule) => void) {
  const walk = (rules: CSSRuleList) => {
    for (const r of Array.from(rules)) {
      if (r instanceof CSSStyleRule) fn(r);
      else if (r instanceof CSSMediaRule || r instanceof CSSSupportsRule) walk(r.cssRules);
    }
  };
  eachSheet(walk);
}

interface IndexedRule {
  /** Each comma-separated selector with the classes it needs. */
  parts: { sel: string; classes: string[] }[];
  body: string;
  /** Enclosing @media / @supports, outermost first. */
  wrappers: string[];
}

const THEME_CLASSES = ["theme-dark", "theme-light"];

/** Classes a selector requires (ignoring those inside :not(), :is(), :where(), :has()). */
function requiredClasses(sel: string): string[] | null {
  if (sel.includes("#")) return null;
  let s = sel;
  let prev;
  do {
    prev = s;
    s = s.replace(/:[a-zA-Z-]+\([^()]*\)/g, "");
  } while (s !== prev);
  const out: string[] = [];
  const re = /\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push(m[1]);
  return out;
}

/**
 * Index of every style rule loaded in Obsidian. For a rendered page it returns only the
 * rules whose classes all appear in that page, so plugin styles (e.g. Fantasy Statblocks'
 * generated Svelte classes) come along while Obsidian's own UI rules stay out.
 */
class CssIndex {
  private rules: IndexedRule[] | null = null;
  /** Class -> the rules (their indexes, in order) with a selector needing it: a page only looks at the rules of its classes. */
  private byClass = new Map<string, number[]>();
  /** The style sheets the index was built from (their number and rules): built again when they change. */
  private builtFrom = "";

  invalidate() {
    this.rules = null;
  }

  /**
   * What the loaded style sheets are now. Plugins add styles while running: Fantasy Statblocks'
   * Svelte components put theirs in <head> when the first statblock is drawn, which may be after
   * the index was built (then statblocks reached the phone without their look).
   */
  private signature(): string {
    let n = 0;
    eachSheet((rules) => (n += rules.length));
    return `${document.styleSheets.length}:${n}`;
  }

  private build() {
    const rules: IndexedRule[] = [];
    const walk = (list: CSSRuleList, wrappers: string[]) => {
      for (const r of Array.from(list)) {
        if (r instanceof CSSStyleRule) {
          const parts: IndexedRule["parts"] = [];
          for (const sel of splitSelectors(r.selectorText)) {
            const classes = requiredClasses(sel);
            // Rules that need no class (tags, body, html) would restyle the phone app itself.
            if (classes && classes.some((c) => !THEME_CLASSES.includes(c))) parts.push({ sel, classes });
          }
          if (parts.length) rules.push({ parts, body: r.style.cssText, wrappers });
        } else if (r instanceof CSSMediaRule) {
          if (!/print/i.test(r.media.mediaText)) walk(r.cssRules, [...wrappers, `@media ${r.media.mediaText}`]);
        } else if (r instanceof CSSSupportsRule) {
          walk(r.cssRules, [...wrappers, `@supports ${r.conditionText}`]);
        }
      }
    };
    eachSheet((list) => walk(list, []));
    const byClass = new Map<string, number[]>();
    rules.forEach((r, i) => {
      // Each selector is filed under one class it needs (not a theme class): a page lacking it can't use it.
      for (const key of new Set(r.parts.map((p) => p.classes.find((c) => !THEME_CLASSES.includes(c))!))) {
        pushTo(byClass, key, i);
      }
    });
    this.rules = rules;
    this.byClass = byClass;
    this.builtFrom = this.signature();
    return rules;
  }

  cssFor(classes: Set<string>): string {
    const rules = this.rules && this.builtFrom === this.signature() ? this.rules : this.build();
    const theme = themeClass();
    const has = (c: string) => classes.has(c) || c === theme;
    // The rules filed under the page's classes, in their order in the style sheets (the cascade).
    const found = new Set<number>();
    for (const c of classes) for (const i of this.byClass.get(c) ?? []) found.add(i);
    const out: string[] = [];
    for (const i of [...found].sort((a, b) => a - b)) {
      const r = rules[i];
      const sels = r.parts.filter((p) => p.classes.every(has)).map((p) => p.sel);
      if (!sels.length) continue;
      let text = `${sels.join(", ")} { ${r.body} }`;
      for (let w = r.wrappers.length - 1; w >= 0; w--) text = `${r.wrappers[w]} {\n${text}\n}`;
      out.push(text);
    }
    return out.join("\n").replace(/url\((["']?)app:\/\/[^)]*\1\)/g, "none");
  }
}

export const cssIndex = new CssIndex();
