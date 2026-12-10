/**
 * Draws a visual part on the phone: its data source, its setup script, then its elements (see
 * src/layout/model.ts). Element scripts get `ctx` (PartHost's) plus what concerns their element.
 * Uses only `h` and `ui` from `base` to make things, so tests can run it with a fake DOM.
 */
import { evaluate, fill, show, shown, type Scope } from "../../layout/expr";
import { formatCss, pathKeys, tableColumns, type ElementAction, type LayoutElement, type LayoutPart } from "../../layout/model";
import { readStatblock, writeStatblock } from "../../layout/statblock";
import { tabTables } from "../../vault/pieces";

type H = (tag: string, props?: Record<string, unknown> | null, ...children: unknown[]) => HTMLElement;

/** What PartHost gives a part (see PartHost.svelte). */
export interface BaseCtx {
  h: H;
  ui: {
    text(el: HTMLElement, html?: string): unknown;
    sheet(o: unknown): unknown;
    style(css: string): unknown;
    draggable(el: HTMLElement, o: { data: unknown; label?: string }): unknown;
    dropTarget(el: HTMLElement, o: { accept: (d: unknown) => unknown; drop: (d: unknown) => void }): unknown;
  };
  readonly markdown: string;
  note: string;
  tab: string;
  editable: boolean;
  store: { get(k: string): unknown; set(k: string, v: unknown): void };
  get(name: string, args?: unknown): Promise<unknown>;
  call(name: string, args?: unknown): Promise<unknown>;
  redraw(): void;
  setMarkdown(text: string): void;
  save(): Promise<void>;
  toast(text: string): void;
  /** Called with each element drawn and its node (the layout editor's live view uses it). */
  onElement?(e: LayoutElement, node: HTMLElement): void;
  /** Elements' actions do nothing and "hidden at first" elements stay shown (the layout editor). */
  noActions?: boolean;
  [k: string]: unknown;
}

/** A part as the phone gets it (script files already read). */
export type PartPayload = LayoutPart;

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<unknown>;

/** Style words with a look of their own; other words are classes of the part's CSS. */
const STYLES: Record<string, string> = {
  card: "ph-card",
  title: "ph-section-title",
  muted: "ph-muted",
  tag: "ph-tag",
  big: "ph-s-big",
  bold: "ph-s-bold",
  accent: "ph-s-accent",
  small: "ph-s-small",
  right: "ph-s-right",
  center: "ph-s-center",
  end: "ph-s-end",
  wide: "ph-s-wide",
  h1: "ph-s-h1",
  h2: "ph-s-h2",
  h3: "ph-s-h3",
};

/** [[links]] in a text: their target, and what is shown (the alias, else the last name of the path). */
const LINK = /\[\[([^\]]+?)\]\]/g;
function linkText(inner: string): string {
  const [target, alias] = inner.split("|");
  if (alias?.trim()) return alias.trim();
  const bare = target.trim().replace(/^["']+|["']+$/g, "");
  return (bare.split("#").pop() || bare).split("/").pop() || bare;
}

/**
 * Elements and parts drawn on the page, by id: what actions show, hide or scroll to. An element
 * drawn once per list entry is found by its entry first (`item`), so a tap acts on its own entry.
 */
interface Drawn {
  node: HTMLElement;
  item: unknown;
  parent?: unknown;
  value?: unknown;
  /** What its part's setup returned. */
  api?: unknown;
  /** Its part's ui (drop targets are registered with it, so they go with the part). */
  ui?: BaseCtx["ui"];
  /** Already a drop target of drag actions. */
  target?: boolean;
}
const drawn = new Map<string, Drawn[]>();
/** Ids that drag actions on screen can be dropped on (with how many actions want each). */
const wantDrop = new Map<string, number>();
type DropHandler = { accept: (d: unknown) => unknown; drop: (d: unknown) => void };
/** A node's drop handlers: drag actions and ctx.drop share one drop target. */
const dropLists = new WeakMap<object, DropHandler[]>();
/** What a drag action carries: its item, and how it is dropped on a layout id. */
interface ActionDrag {
  item: unknown;
  phDrag: { canDrop(id: string, t: Drawn): boolean; drop(id: string, t: Drawn): void };
}
const isActionDrag = (d: unknown): d is ActionDrag => !!d && typeof d === "object" && "phDrag" in d;

function addDrop(rec: Drawn, hd: DropHandler): () => void {
  let list = dropLists.get(rec.node);
  if (!list) {
    const l: DropHandler[] = [];
    dropLists.set(rec.node, (list = l));
    rec.ui?.dropTarget(rec.node, { accept: (d) => l.some((x) => !!x.accept(d)), drop: (d) => l.find((x) => !!x.accept(d))?.drop(d) });
  }
  list.push(hd);
  const l = list;
  return () => {
    const i = l.indexOf(hd);
    if (i >= 0) l.splice(i, 1);
  };
}

/** Makes a drawn element or part a place where drag actions naming its id can drop. */
function dropHere(id: string, rec: Drawn) {
  if (rec.target || !rec.ui) return;
  rec.target = true;
  addDrop(rec, { accept: (d) => isActionDrag(d) && d.phDrag.canDrop(id, rec), drop: (d) => isActionDrag(d) && d.phDrag.drop(id, rec) });
}
/** Shown or hidden by an action, by note + id (+ list entry): kept when the page is drawn again. */
const hiddenBy = new Map<string, boolean>();

function addDrawn(id: string, d: Drawn): () => void {
  const list = drawn.get(id) ?? [];
  list.push(d);
  drawn.set(id, list);
  return () => {
    const l = drawn.get(id);
    if (!l) return;
    const i = l.indexOf(d);
    if (i >= 0) l.splice(i, 1);
    if (!l.length) drawn.delete(id);
  };
}

function setHidden(node: HTMLElement, on: boolean) {
  const words = String(node.className || "").split(/\s+/).filter((w) => w && w !== "ph-hidden");
  if (on) words.push("ph-hidden");
  node.className = words.join(" ");
}
const isHidden = (node: HTMLElement | undefined) => !!node && String(node.className || "").split(/\s+/).includes("ph-hidden");

/** For tests: forget what actions hid or showed. */
export function resetActionState() {
  hiddenBy.clear();
}

const HOLD_MS = 500;
const DOUBLE_MS = 300;
const SWIPE_PX = 50;

const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/** Draws a part into `el`; returns what to call when it goes away (its scripts' cleanups). */
export async function renderPart(part: PartPayload, el: HTMLElement, base: BaseCtx, fileUrl: (link: string) => string): Promise<() => void> {
  const { h, ui } = base;
  const cleanups: (() => void)[] = [];
  const errors = new Set<string>();
  const onError = (e: Error) => errors.add(e.message);
  const done = () => cleanups.forEach((f) => f());

  if (part.ownOnly && !base.editable) return done;

  // ---------- data ----------
  let data: unknown = null;
  const lang = part.block?.trim() || "statblock";
  if (part.source === "block") {
    data = readStatblock(base.markdown, lang);
    if (!data) return done;
  } else if (part.source === "action" && part.action) {
    let args: unknown = {};
    try {
      args = part.args?.trim() ? JSON.parse(part.args) : {};
    } catch {
      throw new Error(`${part.name}: its action arguments are not valid JSON.`);
    }
    data = await base.get(part.action, args);
    if (data === null || data === undefined) return done;
  }
  const names = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  // `tables`: the tab's markdown tables, rows keyed by header (a name of the data wins over it).
  const tables = /\|/.test(base.markdown ?? "") ? tabTables(base.markdown).map((t) => t.rows) : [];
  const top: Scope = { tables, ...names, data, note: base.note, tab: base.tab, editable: base.editable };

  if (part.css?.trim()) ui.style(part.css);

  const partCtx = Object.assign(Object.create(base) as BaseCtx, { el, data });
  const run = async (code: string, ctx: object) => {
    const out = await new AsyncFunction("ctx", code)(ctx);
    if (typeof out === "function") cleanups.push(out as () => void);
    return out;
  };
  let api: unknown = {};
  if (part.setup?.trim()) {
    const out = await new AsyncFunction("ctx", part.setup)(partCtx);
    api = out ?? {};
  }
  top.part = api;
  if (part.id) {
    const rec: Drawn = { node: el, item: undefined, value: data, api, ui };
    cleanups.push(addDrawn(part.id, rec));
    if (wantDrop.has(part.id)) dropHere(part.id, rec);
  }
  if (!shown(part.when, top, onError)) return done;

  /** Writes a statblock field (the element's path) into the note. */
  const setter = (e: LayoutElement) => {
    const keys = part.source === "block" && e.path ? pathKeys(e.path) : null;
    if (!keys) return null;
    return async (v: unknown) => {
      if (!base.editable) return base.toast("This page is read-only.");
      base.setMarkdown(writeStatblock(base.markdown, keys, v, lang));
      await base.save();
      base.redraw();
    };
  };

  /** A text with its [[links]] as tappable links (what they show is up to the server: an item's sheet, a note…). */
  const linked = (text: string): (HTMLElement | string)[] => {
    if (!text.includes("[[")) return [text];
    const out: (HTMLElement | string)[] = [];
    let last = 0;
    for (const m of text.matchAll(LINK)) {
      out.push(text.slice(last, m.index));
      out.push(h("a", { class: "ph-link", "data-ph-link": m[1], "data-ph-from": base.note, text: linkText(m[1]) }));
      last = (m.index ?? 0) + m[0].length;
    }
    out.push(text.slice(last));
    return out.filter((x) => x !== "");
  };

  const classes = (e: LayoutElement, scope: Scope, own: string) =>
    [own, ...fill(e.style, scope, onError).split(/\s+/).filter(Boolean).map((w) => STYLES[w] ?? w)].filter(Boolean).join(" ");

  // ---------- elements ----------
  async function draw(e: LayoutElement, parent: HTMLElement, scope: Scope, noTitle = false): Promise<void> {
    if (!shown(e.when, scope, onError)) return;
    const value = e.path ? evaluate(e.path, scope, onError) : undefined;
    let node: HTMLElement;
    const kids = async (into: HTMLElement, s = scope) => {
      for (const c of e.children ?? []) await draw(c, into, s);
    };
    const title = !noTitle && e.label ? fill(e.label, scope, onError) : "";

    switch (e.type) {
      case "group":
        node = h("div", { class: classes(e, scope, "ph-group") }, title && h("div", { class: "ph-section-title", text: title }));
        await kids(node);
        break;
      case "row":
        node = h("div", { class: classes(e, scope, "ph-flex") });
        await kids(node);
        break;
      case "grid":
        node = h("div", { class: classes(e, scope, "ph-grid"), style: gridStyle(e.columns) });
        await kids(node);
        break;
      case "collapse": {
        node = h("details", { class: classes(e, scope, "ph-collapse"), open: !!e.open }, h("summary", { text: title || "More" }));
        const body = h("div", { class: "ph-group" });
        node.append(body);
        await kids(body);
        break;
      }
      case "tabs": {
        node = h("div", { class: classes(e, scope, "ph-group") });
        const tabs = (e.children ?? []).filter((c) => shown(c.when, scope, onError));
        const key = `tabs:${e.id}`;
        const body = h("div", { class: "ph-group" });
        const paint = async () => {
          let i = Number(base.store.get(key) ?? 0);
          if (!(i >= 0 && i < tabs.length)) i = 0;
          bar.replaceChildren();
          tabs.forEach((c, j) =>
            bar.append(h("button", { class: j === i ? "on" : "", text: fill(c.label, scope, onError) || `Tab ${j + 1}`, onclick: () => (base.store.set(key, j), void paint()) })),
          );
          body.replaceChildren();
          if (tabs[i]) await draw(tabs[i], body, scope, true);
        };
        const bar = h("div", { class: "ph-tabs" });
        if (tabs.length > 1) node.append(bar);
        node.append(body);
        await paint();
        break;
      }
      case "list":
        node = h("div", { class: classes(e, scope, "ph-group") }, title && h("div", { class: "ph-section-title", text: title }));
        await drawList(e, node, scope, value);
        break;
      case "text": {
        const text = fill(e.label, scope, onError);
        const props = { class: classes(e, scope, "ph-text"), style: formatCss(e.format) || undefined };
        node = text.includes("[[") ? h("div", props, ...linked(text)) : h("div", { ...props, text });
        break;
      }
      case "field": {
        const set = e.editable ? setter(e) : null;
        if (empty(value) && e.fallback === undefined && !set) return;
        node = h("div", { class: classes(e, scope, `ph-prop ph-prop-${e.display || "inline"}`), style: formatCss(e.format) || undefined });
        const label = e.display === "value" ? "" : fill(e.label, scope, onError);
        if (label) node.append(h(e.display === "stacked" ? "div" : "span", { class: "ph-prop-label", text: label }));
        const v = h(e.display === "stacked" ? "div" : "span", { class: "ph-prop-value" + (set ? " ph-editable" : "") });
        if (empty(value)) v.append(e.fallback ?? "—");
        else if (Array.isArray(value) && value.some((x) => x && typeof x === "object" && "name" in x))
          for (const x of value as Record<string, unknown>[])
            v.append(h("div", { class: "ph-trait" }, h("b", { text: show(x.name) }), "desc" in x ? ` ${show(x.desc)}` : ""));
        else v.append(...linked(show(value)));
        node.append(v);
        if (set)
          v.addEventListener("click", () =>
            ui.sheet({
              title: label || e.path || "Value",
              inputs: [{ key: "v", type: typeof value === "number" ? "number" : "text", value: empty(value) ? undefined : typeof value === "number" ? value : show(value), stepper: typeof value === "number" }],
              actions: [{ label: "Save", cta: true, run: (vals: Record<string, unknown>) => set(typeof value === "number" ? Number(vals.v) : parseScalar(String(vals.v ?? ""))) }],
            }),
          );
        break;
      }
      case "table":
        node = h("div", { class: classes(e, scope, "ph-table-wrap") });
        node.append(table(value, e));
        break;
      case "bar": {
        const max = Number(evaluate(e.max, scope, onError));
        const n = Number(value);
        const pct = max > 0 && Number.isFinite(n) ? Math.min(100, Math.max(0, (n / max) * 100)) : 0;
        node = h("div", { class: classes(e, scope, "ph-meter" + (max > 0 && n > max ? " full" : "")) }, h("div", { style: `width:${pct}%` }));
        break;
      }
      case "image": {
        if (empty(value)) return;
        const link = String(value).replace(/^!?\[\[|\]\]$/g, "").split("|")[0];
        node = h("img", { class: classes(e, scope, "ph-image"), src: /^https?:/.test(link) ? link : fileUrl(link), alt: "" });
        break;
      }
      case "icon":
        if (empty(value)) return;
        node = h("span", { class: classes(e, scope, "ph-icon-el"), html: String(value) });
        break;
      case "button":
        node = h("button", { class: classes(e, scope, "ph-btn"), text: fill(e.label, scope, onError) || "Button", style: formatCss(e.format) || undefined });
        break;
      case "note":
        // One piece of the tab's text (rendered by the server), or all of it.
        if (e.piece && !e.html) return;
        node = h("div", { class: classes(e, scope, e.hideStatblocks ? "ph-note ph-no-statblock" : "ph-note") });
        ui.text(node, e.piece ? e.html : undefined);
        break;
      case "script":
        node = h("div", { class: classes(e, scope, "") });
        break;
      default:
        return;
    }
    parent.append(node);
    if (node.setAttribute) node.setAttribute("data-ph-el", e.id);
    const rec: Drawn = { node, item: scope.item, parent: scope.parent, value, api, ui };
    cleanups.push(addDrawn(e.id, rec));
    if (wantDrop.has(e.id)) dropHere(e.id, rec);
    const wasHidden = hiddenBy.get(stateKey(e.id, scope.item)) ?? hiddenBy.get(stateKey(e.id));
    if (base.noActions) {
      if (e.startHidden) node.className += " ph-start-hidden";
    } else if (wasHidden ?? !!e.startHidden) setHidden(node, true);
    base.onElement?.(e, node);
    if (e.actions?.length && !base.noActions) attach(e, rec, scope);
    if (e.script?.trim()) {
      try {
        await run(e.script, elementCtx(e, rec, scope));
      } catch (err) {
        errors.add(`${e.label || e.type}: ${(err as Error).message}`);
        console.error(err);
      }
    }
  }

  /** What an element's script (and its actions' scripts) get as `ctx`. */
  function elementCtx(e: LayoutElement, rec: Drawn, scope: Scope): Record<string, unknown> {
    const { node, value } = rec;
    const set = setter(e);
    return Object.assign(Object.create(partCtx) as Record<string, unknown>, {
      el: node,
      value,
      item: scope.item,
      parent: scope.parent,
      index: scope.index,
      part: api,
      tap(fn: (ev: Event) => void) {
        node.className += " ph-tap";
        node.addEventListener("click", (ev: Event) => fn(ev));
      },
      drag(d: unknown, label?: string) {
        ui.draggable(node, { data: d, label });
      },
      drop(o: DropHandler) {
        cleanups.push(addDrop(rec, o));
      },
      set: set ?? (async () => base.toast("Only statblock fields can be set.")),
    });
  }

  /** The key of what an action showed or hid: per list entry when the target is drawn in it. */
  function stateKey(id: string, item?: unknown): string {
    return `${base.note}|${id}|${item === undefined ? "" : keyOf(item)}`;
  }

  /** The nodes an action acts on: those of the same list entry when there are, else all. */
  function targetsOf(id: string, item: unknown): { nodes: HTMLElement[]; local: boolean } {
    const all = drawn.get(id) ?? [];
    const own = item === undefined ? [] : all.filter((d) => d.item === item);
    return own.length ? { nodes: own.map((d) => d.node), local: true } : { nodes: all.map((d) => d.node), local: false };
  }

  /** Does one action: its effect, then its script (`extra`: what a drag was dropped on). */
  async function fire(a: ElementAction, ev: Event | null, e: LayoutElement, rec: Drawn, scope: Scope, extra: Scope = {}) {
    const { node, value } = rec;
    const at: Scope = { ...scope, value, ...extra };
    const { nodes, local } = a.target ? targetsOf(a.target, scope.item) : { nodes: [] as HTMLElement[], local: false };
    const hide = (on: boolean) => {
      if (!a.target) return;
      nodes.forEach((n) => setHidden(n, on));
      hiddenBy.set(stateKey(a.target, local ? scope.item : undefined), on);
    };
    try {
      switch (a.effect) {
        case "show":
          hide(false);
          break;
        case "hide":
          hide(true);
          break;
        case "toggle":
          hide(!isHidden(nodes[0]));
          break;
        case "scroll":
          hide(false);
          (nodes[0] as HTMLElement & { scrollIntoView?: (o: unknown) => void })?.scrollIntoView?.({ behavior: "smooth", block: "start" });
          break;
        case "link": {
          const target = fill(a.link, at, onError).trim().replace(/^!?\[\[|\]\]$/g, "");
          if (!target) break;
          // The page opens [[links]] from their taps (see App.svelte): a hidden one is tapped.
          const link = h("a", { class: "ph-link ph-hidden", "data-ph-link": target, "data-ph-from": base.note });
          node.append(link);
          (link as HTMLElement & { click?: () => void }).click?.();
          (link as HTMLElement & { remove?: () => void }).remove?.();
          break;
        }
        case "action":
          if (a.action?.trim()) await base.call(a.action.trim(), a.args?.trim() ? evaluate(a.args, at, onError) : {});
          break;
        case "part": {
          const name = a.fn?.trim() ?? "";
          const owner = (a.fnOf === "target" ? extra.targetPart : api) as Record<string, unknown> | undefined;
          const f = name ? owner?.[name] : undefined;
          if (typeof f !== "function") throw new Error(`${a.fnOf === "target" ? "the part it was dropped on" : "the part"} has no function "${name}".`);
          const v = a.args?.trim() ? evaluate(a.args, at, onError) : undefined;
          await (f as (...x: unknown[]) => unknown).apply(owner, Array.isArray(v) ? v : v === undefined ? [] : [v]);
          break;
        }
      }
      if (a.script?.trim()) await run(a.script, Object.assign(elementCtx(e, rec, scope), extra, { event: ev, trigger: a.trigger, targets: nodes }));
    } catch (err) {
      base.toast(`${e.label || e.type}: ${(err as Error).message}`);
      console.error(err);
    }
  }

  /** Listens for the element's triggers (tap, double tap, hold, hover, swipes). */
  function attach(e: LayoutElement, rec: Drawn, scope: Scope) {
    const { node, value } = rec;
    const of = (t: string) => (e.actions ?? []).filter((a) => a.trigger === t);
    const go = (t: string, ev: Event) => of(t).forEach((a) => void fire(a, ev, e, rec, scope));
    const has = (t: string) => of(t).length > 0;
    let held = false;
    let start: { x: number; y: number } | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | undefined;
    let tapTimer: ReturnType<typeof setTimeout> | undefined;

    if (has("tap") || has("double")) {
      node.className += " ph-tap";
      node.addEventListener("click", (ev: Event) => {
        if (held) return void (held = false);
        ev.stopPropagation();
        if (!has("double")) return go("tap", ev);
        if (tapTimer !== undefined) {
          clearTimeout(tapTimer);
          tapTimer = undefined;
          return go("double", ev);
        }
        tapTimer = setTimeout(() => {
          tapTimer = undefined;
          go("tap", ev);
        }, DOUBLE_MS);
      });
    }
    if (has("hold") || has("swipe-left") || has("swipe-right")) {
      if (has("swipe-left") || has("swipe-right")) node.setAttribute?.("style", `${node.getAttribute?.("style") ?? ""};touch-action:pan-y`);
      const stop = () => {
        if (holdTimer !== undefined) clearTimeout(holdTimer);
        holdTimer = undefined;
      };
      node.addEventListener("pointerdown", (ev: Event) => {
        const p = ev as PointerEvent;
        start = { x: p.clientX, y: p.clientY };
        held = false;
        if (has("hold"))
          holdTimer = setTimeout(() => {
            holdTimer = undefined;
            held = true;
            go("hold", ev);
          }, HOLD_MS);
      });
      node.addEventListener("pointermove", (ev: Event) => {
        const p = ev as PointerEvent;
        if (start && Math.hypot(p.clientX - start.x, p.clientY - start.y) > 10) stop();
      });
      node.addEventListener("pointerup", (ev: Event) => {
        stop();
        const p = ev as PointerEvent;
        if (!start) return;
        const dx = p.clientX - start.x;
        const dy = p.clientY - start.y;
        start = null;
        if (Math.abs(dx) >= SWIPE_PX && Math.abs(dx) > Math.abs(dy) * 2) {
          held = true; // no tap after a swipe
          go(dx < 0 ? "swipe-left" : "swipe-right", ev);
        }
      });
      node.addEventListener("pointercancel", () => {
        stop();
        start = null;
      });
      if (has("hold")) node.addEventListener("contextmenu", (ev: Event) => ev.preventDefault());
    }
    if (has("drag")) {
      const drags = of("drag");
      // What it is dropped on, as the action's names.
      const on = (t: Drawn): Scope => ({ target: t.item, targetParent: t.parent, targetValue: t.value, targetPart: t.api });
      const fits = (a: ElementAction, id: string, t: Drawn) => !!a.dropOn?.includes(id) && (!a.when?.trim() || !!evaluate(a.when, { ...scope, value, ...on(t) }, onError));
      for (const id of new Set(drags.flatMap((a) => a.dropOn ?? []))) {
        wantDrop.set(id, (wantDrop.get(id) ?? 0) + 1);
        cleanups.push(() => {
          const n = (wantDrop.get(id) ?? 1) - 1;
          if (n > 0) wantDrop.set(id, n);
          else wantDrop.delete(id);
        });
        for (const t of drawn.get(id) ?? []) dropHere(id, t);
      }
      const carried: ActionDrag = {
        item: scope.item,
        phDrag: {
          canDrop: (id, t) => t.node !== node && drags.some((a) => fits(a, id, t)),
          drop: (id, t) => drags.filter((a) => fits(a, id, t)).forEach((a) => void fire(a, null, e, rec, scope, on(t))),
        },
      };
      const name = (scope.item as { name?: unknown } | undefined)?.name;
      ui.draggable(node, { data: carried, label: name === undefined ? fill(e.label, scope, onError) : show(name) });
    }
    if (has("hover"))
      node.addEventListener("pointerenter", (ev: Event) => {
        if ((ev as PointerEvent).pointerType !== "touch") go("hover", ev);
      });
  }

  /** A list's entries (with tabs when they have tabsBy), drawn again when another tab is chosen. */
  async function drawList(e: LayoutElement, node: HTMLElement, scope: Scope, value: unknown) {
    const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
    // `index` is the entry's place in the whole list (filtered or not).
    const at = (item: unknown, index: number): Scope => ({ ...scope, item, parent: scope.item, index });
    let entries = list.map((x, i) => ({ x, i }));
    if (e.filter?.trim()) entries = entries.filter(({ x, i }) => !!evaluate(e.filter, at(x, i), onError));
    const tabOf = (x: unknown, i: number) => (e.tabsBy?.trim() ? show(evaluate(e.tabsBy, at(x, i), onError)) : "");
    const found = [...new Set(entries.map(({ x, i }) => tabOf(x, i)).filter(Boolean))];
    const order = e.tabOrder?.trim() ? evaluate(e.tabOrder, scope, onError) : null;
    const names = Array.isArray(order) ? order.map(show).filter((n) => found.includes(n)).concat(found.filter((n) => !order.map(show).includes(n))) : found;
    const tabs: (string | null)[] = names.length > 1 ? (e.tabAll !== false ? [null, ...names] : names) : [];
    const key = `list:${e.id}:${keyOf(scope.item)}`;
    const body = h("div", { class: "ph-group" });
    node.append(body);

    const paint = async () => {
      body.replaceChildren();
      let tab = base.store.get(key) as string | null;
      if (!tabs.includes(tab)) tab = tabs[0] ?? null;
      if (tabs.length) {
        const bar = h("div", { class: "ph-tabs" });
        for (const n of tabs) bar.append(h("button", { class: tab === n ? "on" : "", text: n ?? "All", onclick: () => (base.store.set(key, n), void paint()) }));
        const info = e.tabInfo?.trim() ? show(evaluate(e.tabInfo, { ...scope, tab }, onError)) : "";
        if (info) bar.append(h("span", { class: "ph-tabs-info", text: info }));
        body.append(bar);
      }
      const shownEntries = entries.filter(({ x, i }) => !tabs.length || tab === null || tabOf(x, i) === tab);
      if (!shownEntries.length) {
        if (e.empty !== "") body.append(h("p", { class: "ph-empty", text: e.empty ?? "Empty" }));
        return;
      }
      const mode = e.layout || "lines";
      const box = mode === "lines" ? h("ul", { class: "ph-lines" }) : h("div", { class: mode === "grid" ? "ph-grid" : "ph-group", style: mode === "grid" ? gridStyle(e.columns) : undefined });
      body.append(box);
      for (const { x, i } of shownEntries) {
        const cell = h(mode === "lines" ? "li" : "div", { class: "ph-entry" });
        box.append(cell);
        for (const c of e.children ?? []) await draw(c, cell, at(x, i));
      }
    };
    await paint();
  }

  function table(value: unknown, e: LayoutElement): HTMLElement {
    const cols = tableColumns(e);
    const headers = cols.map((c) => c.name);
    let rows: unknown[][];
    if (empty(value)) rows = [[e.fallback ?? "—"]];
    else if (!Array.isArray(value)) rows = [[value]];
    else if (value.every((r) => Array.isArray(r))) rows = value as unknown[][];
    else if (value.every((r) => r && typeof r === "object")) {
      const keys = cols.length ? cols.map((c) => c.key?.trim() || c.name) : Object.keys(value[0] as object);
      rows = (value as Record<string, unknown>[]).map((r) => keys.map((c) => r[c] ?? r[c.toLowerCase()] ?? Object.entries(r).find(([k]) => k.toLowerCase() === c.toLowerCase())?.[1]));
    } else rows = [value];
    return h(
      "table",
      { class: "ph-table" },
      headers.length && !e.hideHeader ? h("thead", {}, h("tr", {}, ...headers.map((x) => h("th", { text: x, style: formatCss(e.headerFormat) || undefined })))) : null,
      h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((c, j) => h("td", { style: formatCss(cols[j]?.format) || undefined }, ...linked(show(c))))))),
    );
  }

  for (const e of part.elements ?? []) await draw(e, el, top);
  if (errors.size) el.append(h("details", { class: "ph-part-errors" }, h("summary", { text: `${errors.size} problem(s) in ${part.name}` }), ...[...errors].map((m) => h("div", { text: m }))));
  return done;
}

const gridStyle = (n?: number) => (n && n > 0 ? `grid-template-columns:repeat(${n},minmax(0,1fr))` : "grid-template-columns:repeat(auto-fill,minmax(140px,1fr))");

/** What tells list entries apart in the phone's memory (an open tab per entry of an outer list). */
function keyOf(item: unknown): string {
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    return String(o.id ?? o.key ?? o.path ?? o.name ?? "");
  }
  return item === undefined ? "" : String(item);
}

/** Text typed in a field: a number when it is one. */
function parseScalar(s: string): unknown {
  const t = s.trim();
  return t !== "" && /^[+-]?\d+(\.\d+)?$/.test(t) ? Number(t) : s;
}
