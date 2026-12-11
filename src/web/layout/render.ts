/**
 * Draws a visual part on the phone: its data source, its setup script, then its elements (see
 * src/layout/model.ts). Element scripts get `ctx` (PartHost's) plus what concerns their element.
 * Uses only `h` and `ui` from `base` to make things, so tests can run it with a fake DOM.
 */
import { evaluate, fill, show, shown, type Scope } from "../../layout/expr";
import { formatCss, langList, pathKeys, tableColumns, type DataSource, type ElementAction, type LayoutElement, type LayoutPart } from "../../layout/model";
import { findBlocks } from "../../vault/markdown";
import { linksIn, withLinks } from "../../layout/links";
import { parse as parseYaml } from "yaml";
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
  /** Drawing a code block of a note (a part with vaultBlocks, in Obsidian): the block. */
  block?: { lang: string; note: string; source: string };
  /** Which use of the part this is, when the tab holds the same (global) part more than once ("", "#2"…). */
  instance?: string;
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
  /**
   * Where it is drawn: its part's use, then each global element around it (with its place). An
   * action aims first at the targets drawn closest to it (the same use of a global element).
   */
  inst: string[];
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
  // In a note, a part drawing code blocks reads the block it draws.
  const lang = base.block?.lang ?? (part.block?.trim() || "statblock");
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
    // Drawing a code block: the action gets it too.
    data = await base.get(part.action, base.block ? { ...(args as object), block: base.block } : args);
    if (data === null || data === undefined) return done;
  }
  const names = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  // `tables`: the tab's markdown tables, rows keyed by header (a name of the data wins over it).
  const tables = /\|/.test(base.markdown ?? "") ? tabTables(base.markdown).map((t) => t.rows) : [];
  const top: Scope = { tables, ...names, data, here: data, note: base.note, tab: base.tab, editable: base.editable, ...(base.block ? { block: base.block } : {}) };

  if (part.css?.trim()) ui.style(part.css);
  /** This use of the part ("" unless the page says otherwise). */
  const partInst = [`${part.id}${base.instance ?? ""}`];
  /** What tells uses apart in remembered state (open tabs…): nothing for the first use of the part and outside global elements. */
  const instKey = (inst: string[]) => [base.instance ?? "", ...inst.slice(1)].filter(Boolean).join("/");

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
    const rec: Drawn = { node: el, item: undefined, value: data, api, ui, inst: partInst };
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
  const sourced = new Map<string, Promise<unknown>>();
  async function draw(e: LayoutElement, parent: HTMLElement, scope: Scope, at: Place, noTitle = false): Promise<void> {
    if (!shown(e.when, scope, onError)) return;
    let value: unknown;
    let from = scope;
    if (e.source?.lang?.trim()) {
      // Its own data: a code block (of this tab, the note or other notes); its path reads inside it.
      const key = JSON.stringify(e.source);
      if (!sourced.has(key)) sourced.set(key, readSource(e.source, base).catch((err: Error) => (onError(err), null)));
      const got = await sourced.get(key);
      if (got === null || got === undefined) return;
      // (marked: its fields are not the part's statblock, so they are not written back there)
      // Like a list's only entry: its data is `item` (what a drop on it targets), the outer entry `parent`.
      from = { ...inside(scope, got), item: got, parent: scope.item, $sourced: true };
      value = e.path ? evaluate(e.path, from, onError) : got;
    } else value = e.path ? evaluate(e.path, scope, onError) : undefined;
    // A leaf element with its own source: its texts read in it too.
    if (from !== scope && !INHERIT.has(e.type) && e.type !== "list") scope = from;
    let node: HTMLElement;
    // A global element: a use of its own (the same one may be drawn elsewhere in the tab).
    const inst = e.global ? [...at.inst, `${e.global}@${at.pos}`] : at.inst;
    const sub = (i: number): Place => ({ inst, pos: `${at.pos}.${i}` });
    // A container with a value passes it down: its elements read its fields by name (and `here`).
    const inner = (e.path || from !== scope) && INHERIT.has(e.type) ? inside(from, value) : scope;
    const kids = async (into: HTMLElement, s = inner) => {
      for (const [i, c] of (e.children ?? []).entries()) await draw(c, into, s, sub(i));
    };
    const ik = instKey(inst);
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
        const tabs = (e.children ?? []).filter((c) => shown(c.when, inner, onError));
        const key = `tabs:${e.id}${ik ? `:${ik}` : ""}`;
        const body = h("div", { class: "ph-group" });
        const paint = async () => {
          let i = Number(base.store.get(key) ?? 0);
          if (!(i >= 0 && i < tabs.length)) i = 0;
          bar.replaceChildren();
          tabs.forEach((c, j) =>
            bar.append(h("button", { class: j === i ? "on" : "", text: fill(c.label, inner, onError) || `Tab ${j + 1}`, onclick: () => (base.store.set(key, j), void paint()) })),
          );
          body.replaceChildren();
          if (tabs[i]) await draw(tabs[i], body, inner, sub((e.children ?? []).indexOf(tabs[i])), true);
        };
        const bar = h("div", { class: "ph-tabs" });
        if (tabs.length > 1) node.append(bar);
        node.append(body);
        await paint();
        break;
      }
      case "list":
        node = h("div", { class: classes(e, scope, "ph-group") }, title && h("div", { class: "ph-section-title", text: title }));
        // No value: the list lists what its parent passes down.
        await drawList(e, node, from, e.path?.trim() || from !== scope ? value : scope.here, inst, sub);
        break;
      case "text": {
        const text = fill(e.label, scope, onError);
        const props = { class: classes(e, scope, "ph-text"), style: formatCss(e.format) || undefined };
        node = text.includes("[[") ? h("div", props, ...linked(text)) : h("div", { ...props, text });
        break;
      }
      case "field": {
        const set = e.editable && !from.$sourced ? setter(e) : null;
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
    const rec: Drawn = { node, item: from.item, parent: from.parent, value, api, ui, inst };
    cleanups.push(addDrawn(e.id, rec));
    if (wantDrop.has(e.id)) dropHere(e.id, rec);
    const wasHidden = hiddenBy.get(stateKey(e.id, inst, scope.item)) ?? hiddenBy.get(stateKey(e.id, inst));
    if (base.noActions) {
      if (e.startHidden) node.className += " ph-start-hidden";
    } else if (wasHidden ?? !!e.startHidden) setHidden(node, true);
    base.onElement?.(e, node);
    // (its own actions and script see its data as `item` too)
    const own = from === scope ? scope : { ...scope, item: from.item, parent: from.parent, $sourced: true };
    if (e.actions?.length && !base.noActions) attach(e, rec, own);
    if (e.script?.trim()) {
      try {
        await run(e.script, elementCtx(e, rec, own));
      } catch (err) {
        errors.add(`${e.label || e.type}: ${(err as Error).message}`);
        console.error(err);
      }
    }
  }

  /** What an element's script (and its actions' scripts) get as `ctx`. */
  function elementCtx(e: LayoutElement, rec: Drawn, scope: Scope): Record<string, unknown> {
    const { node, value } = rec;
    const set = scope.$sourced || e.source ? null : setter(e);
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

  /** The key of what an action showed or hid: per use (of a global element) and per list entry when the target is drawn in it. */
  function stateKey(id: string, inst: string[], item?: unknown): string {
    return `${base.note}|${instKey(inst)}|${id}|${item === undefined ? "" : keyOf(item)}`;
  }

  /**
   * What an action acts on: those drawn closest to it (the same use of a global element),
   * and among them those of the same list entry when there are.
   */
  function targetsOf(id: string, item: unknown, inst: string[]): { recs: Drawn[]; local: boolean } {
    let all = drawn.get(id) ?? [];
    const near = (d: Drawn) => {
      let n = 0;
      while (n < d.inst.length && n < inst.length && d.inst[n] === inst[n]) n++;
      return n;
    };
    const best = Math.max(0, ...all.map(near));
    all = all.filter((d) => near(d) === best);
    const own = item === undefined ? [] : all.filter((d) => d.item === item);
    return own.length ? { recs: own, local: true } : { recs: all, local: false };
  }

  /** Does one action: its effect, then its script (`extra`: what a drag was dropped on). */
  async function fire(a: ElementAction, ev: Event | null, e: LayoutElement, rec: Drawn, scope: Scope, extra: Scope = {}) {
    const { node, value } = rec;
    const at: Scope = { ...scope, value, ...extra };
    const { recs, local } = a.target ? targetsOf(a.target, scope.item, rec.inst) : { recs: [] as Drawn[], local: false };
    const nodes = recs.map((d) => d.node);
    const hide = (on: boolean) => {
      if (!a.target) return;
      nodes.forEach((n) => setHidden(n, on));
      for (const k of new Set(recs.map((d) => stateKey(a.target!, d.inst, local ? scope.item : undefined)))) hiddenBy.set(k, on);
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
  async function drawList(e: LayoutElement, node: HTMLElement, scope: Scope, value: unknown, inst: string[], sub: (i: number) => Place) {
    const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
    // `index` is the entry's place in the whole list (filtered or not).
    // An entry: its fields by name (and `here`), as `item`; the outer entry is `parent`.
    const at = (item: unknown, index: number): Scope => ({ ...inside(scope, item), item, parent: scope.item, index });
    let entries = list.map((x, i) => ({ x, i }));
    if (e.filter?.trim()) entries = entries.filter(({ x, i }) => !!evaluate(e.filter, at(x, i), onError));
    const tabOf = (x: unknown, i: number) => (e.tabsBy?.trim() ? show(evaluate(e.tabsBy, at(x, i), onError)) : "");
    const found = [...new Set(entries.map(({ x, i }) => tabOf(x, i)).filter(Boolean))];
    const order = e.tabOrder?.trim() ? evaluate(e.tabOrder, scope, onError) : null;
    const names = Array.isArray(order) ? order.map(show).filter((n) => found.includes(n)).concat(found.filter((n) => !order.map(show).includes(n))) : found;
    const tabs: (string | null)[] = names.length > 1 ? (e.tabAll !== false ? [null, ...names] : names) : [];
    const ik = instKey(inst);
    const key = `list:${e.id}:${keyOf(scope.item)}${ik ? `:${ik}` : ""}`;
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
        for (const [j, c] of (e.children ?? []).entries()) await draw(c, cell, at(x, i), sub(j));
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

  for (const [i, e] of (part.elements ?? []).entries()) await draw(e, el, top, { inst: partInst, pos: String(i) });
  if (errors.size) el.append(h("details", { class: "ph-part-errors" }, h("summary", { text: `${errors.size} problem(s) in ${part.name}` }), ...[...errors].map((m) => h("div", { text: m }))));
  return done;
}

/** Containers whose value is passed down to their elements. */
/**
 * What an element's data source gives (see DataSource): a code block of the drawn tab (read here;
 * the code block drawn in a note, when it is of its languages), or of notes (the built-in "@blocks"
 * call, which checks what the player may read). In the YAML, [[links]] to notes holding a code
 * block bring that block's fields (the built-in "@links" call).
 */
export async function readSource(src: DataSource, base: Pick<BaseCtx, "markdown" | "note" | "get" | "block">): Promise<unknown> {
  const langs = langList(src.lang).map((l) => l.toLowerCase());
  const view = src.view?.trim();
  const from = src.from ?? "tab";
  if (!langs.length) return null;
  if (from !== "tab") return base.get("@blocks", { lang: src.lang, from, note: base.note, key: src.key, folder: src.folder, view });
  // (languages in any case: Inventory finds ```inventory)
  const drawn = base.block && langs.includes(base.block.lang.toLowerCase()) ? base.block : null;
  const b = drawn ? { lang: drawn.lang, body: drawn.source } : findBlocks(base.markdown ?? "").find((x) => langs.includes(x.lang.toLowerCase()));
  if (!b) return null;
  if (view) return base.get(view, { block: { lang: b.lang, note: base.note, source: b.body } });
  let v: unknown;
  try {
    v = parseYaml(b.body) ?? null;
  } catch {
    return null;
  }
  const links = [...linksIn(v)];
  if (!links.length) return v;
  const got = await Promise.resolve(base.get("@links", { links, note: base.note })).catch(() => null);
  return got && typeof got === "object" ? withLinks(v, got as Record<string, unknown>) : v;
}

const INHERIT = new Set(["group", "row", "grid", "collapse", "tabs"]);
/** Names a value passed down never hides. */
const KEPT = ["part", "item", "parent", "index", "data", "note", "tab", "editable", "tables", "block"];

/** The scope inside an element passing `value` down: its fields by name, and `here`. */
function inside(scope: Scope, value: unknown): Scope {
  const fields = value && typeof value === "object" && !Array.isArray(value) ? (value as Scope) : {};
  const out: Scope = { ...scope, ...fields, here: value };
  for (const k of KEPT) if (k in scope) out[k] = scope[k];
  return out;
}

/** Where an element is drawn: the uses around it (see Drawn.inst), and its place in the part (indexes). */
interface Place {
  inst: string[];
  pos: string;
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
