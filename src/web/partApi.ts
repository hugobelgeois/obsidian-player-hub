/**
 * The tools a part script gets as `ctx.h` and `ctx.ui` (see PartHost.svelte for the rest of `ctx`).
 * The example parts (src/kit/parts/*.js) use only these, so a copied part can do everything they do.
 */
import { mount, unmount, type Component } from "svelte";
import type { Interaction } from "./api";
import { draggable as dnd } from "./dnd";
import HtmlPage from "./HtmlPage.svelte";
import PlayerPicker from "./PlayerPicker.svelte";
import Sheet from "./Sheet.svelte";
import type { SheetOptions } from "./types";

import { h } from "./h";

export { h };

/** Styles added by parts, shared when two parts add the same text. */
const styles = new Map<string, { el: HTMLStyleElement; n: number }>();
function addStyle(css: string): () => void {
  let s = styles.get(css);
  if (!s) {
    // Before the DM's global CSS, so it wins.
    const el = document.head.insertBefore(document.createElement("style"), document.getElementById("ph-global-css"));
    el.textContent = css;
    styles.set(css, (s = { el, n: 0 }));
  }
  s.n++;
  return () => {
    if (--s!.n > 0) return;
    s!.el.remove();
    styles.delete(css);
  };
}

/** Drop targets of every part on screen: a drag from one part can land in another. */
const targets = new Map<string, { el: HTMLElement; accept: (data: unknown) => unknown; drop: (data: unknown) => void }>();
let nextTarget = 0;

export interface UiDeps {
  /** The tab's rendered text and its CSS. */
  html: string;
  css: string;
  onInteract?: (i: Interaction) => Promise<void>;
}

/** `ctx.ui` for one run of a part; `dispose` removes everything it made. */
export function makeUi(deps: UiDeps) {
  const cleanups = new Set<() => void>();
  const track = (f: () => void) => {
    cleanups.add(f);
    return () => {
      if (cleanups.delete(f)) f();
    };
  };

  /** A Svelte component shown above the page (sheets); closed by itself or when the part reruns. */
  function overlay<P extends Record<string, unknown>>(C: Component<P>, props: Omit<P, "onClose">): () => void {
    const target = document.body.appendChild(document.createElement("div"));
    let app: Record<string, unknown> | null = null;
    const close = track(() => {
      if (app) void unmount(app);
      app = null;
      target.remove();
    });
    app = mount(C, { target, props: { ...props, onClose: close } as unknown as P });
    return close;
  }

  const ui = {
    /** Renders HTML (default: the tab's text) with Obsidian's CSS, tappable dice and live controls. */
    text(el: HTMLElement, html: string = deps.html, css: string = deps.css) {
      const app = mount(HtmlPage, { target: el, props: { html, css, onInteract: html === deps.html ? deps.onInteract : undefined } });
      return track(() => void unmount(app));
    },
    /**
     * A panel over the page: { title, icons?, text?, page?, fields?, pageFields?, list?, inputs?, actions?, notes? }.
     * page: () => Promise<{ html, css }> loads HTML to show (e.g. a note, through an action).
     * icons: [{ icon, label, badge?, run }]: small buttons right of the title (icon: SVG markup).
     * list: [{ label, text?, group?, dim?, indent?, run? }]: lines with an explanation; run makes a line tappable, group puts a title above.
     * inputs: [{ key, label?, type?: "number" | "text", value?, min?, max?, stepper? }].
     * actions: [{ label, cta?, ready?(values), run(values) }]; the sheet closes when run ends.
     */
    sheet(o: SheetOptions) {
      return overlay(Sheet, { opts: o });
    },
    /**
     * A menu (Settings → Menus): a panel like a sheet, whose body `draw` fills with the menu's
     * elements; what `draw` returns is called when it closes (✕, a tap outside, or an action closing it).
     */
    menu(o: { title: string; draw(body: HTMLElement, close: () => void): Promise<() => void> }) {
      const body = h("div", { class: "ph-group ph-menu-body" });
      const panel = h("div", { class: "ph-sheet ph-menu", role: "dialog", "aria-modal": "true" });
      const bg = h("div", { class: "ph-sheet-bg", role: "presentation" }, panel);
      let stop: (() => void) | null = null;
      let closed = false;
      const close = track(() => {
        closed = true;
        stop?.();
        bg.remove();
      });
      panel.append(h("div", { class: "ph-row" }, h("h2", { text: o.title }), h("span", { class: "ph-spacer" }), h("button", { class: "ph-btn ghost", "aria-label": "Close", text: "✕", onclick: close })), body);
      bg.addEventListener("click", (ev) => {
        if (ev.target === bg) close();
      });
      document.body.append(bg);
      o.draw(body, close)
        .then((f) => (closed ? f() : (stop = f)))
        .catch((e: Error) => body.append(h("div", { class: "ph-part-errors", text: e.message })));
      return close;
    },
    /** Adds CSS to the page while the part is shown. */
    style(css: string) {
      return track(addStyle(css));
    },
    /** Asks which of these players, then calls run(path). */
    pickPlayer(o: { title: string; run: (path: string) => Promise<unknown>; players?: { path: string; name: string }[] }) {
      return overlay(PlayerPicker, { title: o.title, players: o.players ?? [], onPick: o.run });
    },
    /** Hold (or drag with the mouse) to carry `data` to a drop target of any part. */
    draggable(el: HTMLElement, o: { data: unknown; label?: string }) {
      const label = o.label ?? ((o.data as { item?: { name?: string } })?.item?.name || "");
      const a = dnd<unknown>(el, {
        source: () => o.data,
        label: () => label,
        canDrop: (src, id) => {
          const t = targets.get(id);
          return !!t && t.el.isConnected && !!t.accept(src);
        },
        onDrop: (src, id) => targets.get(id)?.drop(src),
      });
      return track(() => a.destroy());
    },
    /** Where dragged things land: accept(data) lights it up, drop(data) runs on release. */
    dropTarget(el: HTMLElement, o: { accept: (data: unknown) => unknown; drop: (data: unknown) => void }) {
      const id = `t${++nextTarget}`;
      el.dataset.drop = id;
      targets.set(id, { el, accept: o.accept, drop: o.drop });
      return track(() => targets.delete(id));
    },
  };

  return {
    ui,
    dispose() {
      for (const f of [...cleanups]) f();
      cleanups.clear();
    },
  };
}

/** Values a part keeps on this phone (e.g. its open tab), per part and note. */
export function partStore(part: string, note: string) {
  const key = `player-hub-part:${part}:${note}`;
  const read = (): Record<string, unknown> => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  return {
    get: (k: string) => read()[k] ?? null,
    set(k: string, v: unknown) {
      const all = read();
      if (v === null || v === undefined) delete all[k];
      else all[k] = v;
      localStorage.setItem(key, JSON.stringify(all));
    },
  };
}
