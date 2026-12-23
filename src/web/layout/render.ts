/**
 * Draws a visual part on the phone: its data source, its setup script, then its elements (see
 * src/layout/model.ts). Element scripts get `ctx` (PartHost's) plus what concerns their element.
 * Uses only `h` and `ui` from `base` to make things, so tests can run it with a fake DOM.
 */
import { evaluate, fill, show, shown, type Scope } from "../../layout/expr";
import { BLOCKS_ACTION, LINKS_ACTION, TABLE_ACTION, PASSES, allElements, hasSource, actionArgs, langList, pathKeys, triggeredElsewhere, type DataSource, type ElementAction, type LayoutElement, type LayoutPart, type MenuDef } from "../../layout/model";
import { firstBlockOf } from "../../vault/markdown";
import { linkLabel, linksIn, unwrapLink, withLinks } from "../../layout/links";
import { parse as parseYaml } from "yaml";
import { parseLoose } from "../../vault/looseYaml";
import { readStatblock, writeStatblock } from "../../layout/statblock";
import { tabTables } from "../../vault/pieces";
import { addDrawn, addDrop, drawn, dropHere, hiddenBy, isHidden, setHidden, setHiddenBy, wantDrop, type ActionDrag, type DropHandler, type Drawn } from "./drawn";
import { listenGestures } from "./gestures";
import { count } from "../../maps";
import { DRAWERS, gridStyle, refreshLive, type PartRun } from "./elements";

export { resetActionState } from "./drawn";

export type H = (tag: string, props?: Record<string, unknown> | null, ...children: unknown[]) => HTMLElement;

/** What PartHost gives a part (see PartHost.svelte). */
export interface BaseCtx {
  h: H;
  ui: {
    /** Rendered HTML (default: the tab's text), with its CSS (default: the tab's). */
    text(el: HTMLElement, html?: string, css?: string): unknown;
    sheet(o: unknown): unknown;
    style(css: string): unknown;
    draggable(el: HTMLElement, o: { data: unknown; label?: string }): unknown;
    dropTarget(el: HTMLElement, o: { accept: (d: unknown) => unknown; drop: (d: unknown) => void }): unknown;
    /** A panel over the page (a menu): `draw` fills its body and returns what to call when it closes. */
    menu?(o: { title: string; draw(body: HTMLElement, close: () => void): Promise<() => void> }): unknown;
  };
  /** The menus actions may open (Settings → Menus). */
  menus?: MenuDef[];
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
  [k: string]: unknown;
}

/** The message an action's result carries (`{ message }`), shown to whoever ran it; null when none. */
export function actionMessage(result: unknown): string | null {
  const msg = (result as { message?: unknown } | null)?.message;
  return typeof msg === "string" && msg ? msg : null;
}

/** `ctx.call` of a part: runs the action; its `{ message }` is shown, a failure is shown then thrown. */
export async function callShowing(run: () => Promise<unknown>, show: (text: string, error: boolean) => void): Promise<unknown> {
  try {
    const result = await run();
    const msg = actionMessage(result);
    if (msg) show(msg, false);
    return result;
  } catch (e) {
    show((e as Error).message, true);
    throw e;
  }
}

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
  indent: "ph-s-indent",
  h1: "ph-s-h1",
  h2: "ph-s-h2",
  h3: "ph-s-h3",
};

/** [[links]] in a text. */
const LINK = /\[\[([^\]]+?)\]\]/g;

/** Drawing a menu (see MenuDef) instead of a part: its variables, the part functions of whoever opened it, how to close it. */
export interface MenuRun {
  vars: Scope;
  api: unknown;
  close(): void;
}

/** A menu as a part to draw (no data, no setup: its variables and inputs are its data). */
export function menuPart(m: MenuDef): LayoutPart {
  return { id: m.id, name: m.name, source: "none", elements: m.elements };
}

/** Draws a part (or a menu, with `menu`) into `el`; returns what to call when it goes away (its scripts' cleanups). */
export async function renderPart(part: LayoutPart, el: HTMLElement, base: BaseCtx, fileUrl: (link: string) => string, menu?: MenuRun): Promise<() => void> {
  const { h, ui } = base;
  const cleanups: (() => void)[] = [];
  const errors = new Set<string>();
  const onError = (e: Error) => errors.add(e.message);
  const done = () => cleanups.forEach((f) => f());

  if (part.ownOnly && !base.editable && !menu) return done;

  // ---------- data ----------
  let data: unknown = null;
  // In a note, a part drawing code blocks reads the block it draws.
  const lang = base.block?.lang ?? (part.block?.trim() || "statblock");
  if (part.source === "block") {
    data = parsed(base.markdown).block(lang);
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
  const tables = parsed(base.markdown).tables();
  // `input`: what Input elements fill (a menu's own; read by its buttons' actions). A menu given an `input`
  // object starts from its values and fills it (a script keeps what was typed when it draws the menu again).
  const given = menu?.vars.input;
  const input = given && typeof given === "object" && !Array.isArray(given) ? given : {};
  const top: Scope = { tables, ...names, ...(menu?.vars ?? {}), data: menu ? menu.vars : data, here: menu ? menu.vars : data, input, note: base.note, tab: base.tab, editable: base.editable, ...(base.block ? { block: base.block } : {}) };

  if (part.css?.trim()) ui.style(part.css);
  /** Where the part's elements are drawn (see Drawn.inst): in the part, inside no global element yet. */
  const partInst = [part.id];
  /** What tells uses of global elements apart in remembered state (open tabs…): nothing outside global elements. */
  const instKey = (inst: string[]) => inst.slice(1).join("/");

  // ctx.menu(id, vars): scripts open a menu too (its buttons call the part's functions).
  const partCtx = Object.assign(Object.create(base) as BaseCtx, { el, data, menu: (id: string, vars: Scope = {}) => showMenu(id, vars) });
  /** Runs a script with `ctx`; what it returns (the setup's: the part's functions). */
  const exec = (code: string, ctx: object) => new AsyncFunction("ctx", code)(ctx);
  /** Runs an element's or action's script: a function it returns is called when the part goes. */
  const run = async (code: string, ctx: object) => {
    const out = await exec(code, ctx);
    if (typeof out === "function") cleanups.push(out as () => void);
    return out;
  };
  const api: unknown = menu ? menu.api : ((part.setup?.trim() ? await exec(part.setup, partCtx) : null) ?? {});
  top.part = api;
  if (part.id) {
    const rec: Drawn = { node: el, item: undefined, value: data, api, ui, inst: partInst };
    cleanups.push(addDrawn(part.id, rec));
    if (wantDrop.has(part.id)) dropHere(part.id, rec);
  }
  if (!shown(part.when, top, onError)) return done;

  // Actions triggered by other elements (`by`): element id → the actions it triggers, with their element.
  const byOf = new Map<string, { a: ElementAction; x: LayoutElement }[]>();
  for (const x of allElements(part.elements)) for (const a of x.actions ?? []) if (triggeredElsewhere(a)) for (const y of a.by!) (byOf.get(y) ?? byOf.set(y, []).get(y)!).push({ a, x });
  /** Elements with such actions, as drawn: their scope; and the one of each id the player touched last. */
  const remoteScopes = new Map<Drawn, Scope>();
  const touched = new Map<string, Drawn>();

  /** Writes a statblock field (the element's path) into the note. */
  const setter = (e: LayoutElement) => {
    const field = e.writes?.trim() || e.path;
    const keys = part.source === "block" && field ? pathKeys(field) : null;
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
      out.push(h("a", { class: "ph-link", "data-ph-link": m[1], "data-ph-from": base.note, text: linkLabel(m[1]) }));
      last = (m.index ?? 0) + m[0].length;
    }
    out.push(text.slice(last));
    return out.filter((x) => x !== "");
  };

  const classes = (e: LayoutElement, scope: Scope, own: string) =>
    [own, ...fill(e.style, scope, onError).split(/\s+/).filter(Boolean).map((w) => STYLES[w] ?? w)].filter(Boolean).join(" ");

  // ---------- elements ----------
  const partRun: PartRun = { base, fileUrl, onError, classes, linked, setter, draw, drawList, live: new Set() };
  const sourced = new Map<string, Promise<unknown>>();
  async function draw(e: LayoutElement, parent: HTMLElement, scope: Scope, at: Place, noTitle = false): Promise<void> {
    if (!shown(e.when, scope, onError)) return;
    let value: unknown;
    let from = scope;
    if (hasSource(e.source)) {
      // Its own data: a code block or a note's table (of this tab, the note or other notes); its path reads inside it.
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
    if (from !== scope && !PASSES.has(e.type) && e.type !== "list") scope = from;
    // A global element: a use of its own (the same one may be drawn elsewhere in the tab).
    const inst = e.global ? [...at.inst, `${e.global}@${at.pos}`] : at.inst;
    const sub = (i: number): Place => ({ inst, pos: `${at.pos}.${i}` });
    // A container with a value passes it down: its elements read its fields by name (and `here`).
    const inner = (e.path || from !== scope) && PASSES.has(e.type) ? inside(from, value) : scope;
    const kids = async (into: HTMLElement, s = inner) => {
      for (const [i, c] of (e.children ?? []).entries()) await draw(c, into, s, sub(i));
    };
    const ik = instKey(inst);
    const title = !noTitle && e.label ? fill(e.label, scope, onError) : "";

    const drawer = Object.prototype.hasOwnProperty.call(DRAWERS, e.type) ? DRAWERS[e.type] : undefined;
    const node = await drawer?.(partRun, { e, scope, from, value, inner, title, inst, sub, ik, kids });
    if (!node) return;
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
    if ((e.actions?.length || byOf.has(e.id)) && !base.noActions) attach(e, rec, own);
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
    const near = (d: Drawn) => {
      let n = 0;
      while (n < d.inst.length && n < inst.length && d.inst[n] === inst[n]) n++;
      return n;
    };
    const scored = [...(drawn.get(id) ?? [])].map((d) => ({ d, n: near(d) }));
    const best = Math.max(0, ...scored.map((x) => x.n));
    const all = scored.filter((x) => x.n === best).map((x) => x.d);
    const own = item === undefined ? [] : all.filter((d) => d.item === item);
    return own.length ? { recs: own, local: true } : { recs: all, local: false };
  }

  /** Does one action: its effect, then its script (`extra`: what a drag was dropped on). */
  async function fire(a: ElementAction, ev: Event | null, e: LayoutElement, rec: Drawn, scope: Scope, extra: Scope = {}) {
    const { node, value } = rec;
    const at: Scope = { ...scope, value, ...extra };
    // Only when (read now: what the player filled counts). A drag's is checked where it is dropped.
    if (a.trigger !== "drag" && a.when?.trim() && !evaluate(a.when, at, onError)) return;
    const { recs, local } = a.target ? targetsOf(a.target, scope.item, rec.inst) : { recs: [] as Drawn[], local: false };
    const nodes = recs.map((d) => d.node);
    const hide = (on: boolean) => {
      if (!a.target) return;
      nodes.forEach((n) => setHidden(n, on));
      for (const k of new Set(recs.map((d) => stateKey(a.target!, d.inst, local ? scope.item : undefined)))) setHiddenBy(k, on);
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
          const target = unwrapLink(fill(a.link, at, onError));
          if (!target) break;
          // The page opens [[links]] from their taps (see App.svelte): a hidden one is tapped.
          const link = h("a", { class: "ph-link ph-hidden", "data-ph-link": target, "data-ph-from": base.note });
          node.append(link);
          (link as HTMLElement & { click?: () => void }).click?.();
          (link as HTMLElement & { remove?: () => void }).remove?.();
          break;
        }
        case "action":
          if (a.action?.trim()) await base.call(a.action.trim(), actionArgs(a, (x) => evaluate(x, at, onError)) ?? {});
          break;
        case "menu":
          openMenu(a, at);
          break;
        case "close":
          menu?.close();
          break;
        case "message": {
          const text = fill(a.message, at, onError).trim();
          if (text) base.toast(text);
          break;
        }
        case "part": {
          const name = a.fn?.trim() ?? "";
          const owner = (a.fnOf === "target" ? extra.targetPart : api) as Record<string, unknown> | undefined;
          let f = name ? owner?.[name] : undefined;
          // (in a menu, a variable given a function: what its opener does with the answer)
          if (typeof f !== "function" && a.fnOf !== "target" && typeof at[name] === "function") f = at[name];
          if (typeof f !== "function") throw new Error(`${a.fnOf === "target" ? "the part it was dropped on" : "the part"} has no function "${name}".`);
          const v = a.args?.trim() ? evaluate(a.args, at, onError) : undefined;
          await (f as (...x: unknown[]) => unknown).apply(owner, Array.isArray(v) ? v : v === undefined ? [] : [v]);
          break;
        }
      }
      if (a.script?.trim()) await run(a.script, Object.assign(elementCtx(e, rec, scope), extra, { event: ev, trigger: a.trigger, targets: nodes }));
      if (a.closeMenu && a.effect !== "menu") menu?.close();
    } catch (err) {
      base.toast(`${e.label || e.type}: ${(err as Error).message}`);
      console.error(err);
    }
  }

  /** Opens the menu an action names, its variables filled by the action's values (worked out in `at`). */
  function openMenu(a: ElementAction, at: Scope) {
    const given: Scope = {};
    for (const p of a.params ?? []) if (p.key.trim()) given[p.key.trim()] = p.value.trim() ? evaluate(p.value, at, onError) : undefined;
    showMenu(a.menu ?? "", given, at);
  }

  /** Opens a menu by id (or name), its variables given; one opened from a menu takes its place. */
  function showMenu(id: string, given: Scope, at: Scope = top) {
    const m = base.menus?.find((x) => x.id === id) ?? base.menus?.find((x) => x.name === id);
    if (!m) throw new Error(`the menu "${id}" no longer exists (Settings → Menus).`);
    if (!ui.menu) throw new Error("menus can't open here.");
    const vars: Scope = {};
    for (const v of m.vars ?? []) vars[v.name] = undefined;
    Object.assign(vars, given);
    menu?.close();
    ui.menu({
      title: fill(m.title ?? m.name, { ...at, ...vars }, onError) || m.name,
      draw: (body, close) => renderPart(menuPart(m), body, base, fileUrl, { vars, api, close }),
    });
  }

  /** Listens for the element's triggers (tap, double tap, hold, hover, swipes). */
  function attach(e: LayoutElement, rec: Drawn, scope: Scope) {
    const { node, value } = rec;
    const of = (t: string) => (e.actions ?? []).filter((a) => a.trigger === t && !triggeredElsewhere(a));
    // What this element triggers on others (their actions' `by`), done with their data.
    const remote = byOf.get(e.id) ?? [];
    const go = (t: string, ev: Event) => {
      of(t).forEach((a) => void fire(a, ev, e, rec, scope));
      for (const { a, x } of remote) {
        if (a.trigger !== t) continue;
        const xr = triggered(x.id, rec, scope.item);
        if (xr) void fire(a, ev, x, xr, remoteScopes.get(xr)!);
      }
    };
    const has = (t: string) => of(t).length > 0 || remote.some((r) => r.a.trigger === t);
    if (e.actions?.some(triggeredElsewhere)) {
      remoteScopes.set(rec, scope);
      node.addEventListener("pointerdown", () => touched.set(e.id, rec));
    }
    listenGestures(node, has, go);
    if (has("drag")) {
      const drags = of("drag");
      // What it is dropped on, as the action's names.
      const on = (t: Drawn): Scope => ({ target: t.item, targetParent: t.parent, targetValue: t.value, targetPart: t.api });
      const fits = (a: ElementAction, id: string, t: Drawn) => !!a.dropOn?.includes(id) && (!a.when?.trim() || !!evaluate(a.when, { ...scope, value, ...on(t) }, onError));
      for (const id of new Set(drags.flatMap((a) => a.dropOn ?? []))) {
        count(wantDrop, id, 1);
        cleanups.push(() => count(wantDrop, id, -1));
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
  }

  /** The drawn element an action triggered from elsewhere (by `y`) runs with: of the same entry as y, else the one last touched, else the first. */
  function triggered(id: string, y: Drawn, item: unknown): Drawn | undefined {
    const { recs, local } = targetsOf(id, item, y.inst);
    const live = recs.filter((d) => remoteScopes.has(d));
    if (local) return live[0];
    const last = touched.get(id);
    return last && live.includes(last) ? last : live[0];
  }

  /** A list's entries (with tabs when they have tabsBy), drawn again when another tab is chosen. */
  async function drawList(e: LayoutElement, node: HTMLElement, scope: Scope, value: unknown, inst: string[], sub: (i: number) => Place) {
    const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
    // `index` is the entry's place in the whole list (filtered or not).
    // An entry: its fields by name (and `here`), as `item`; the outer entry is `parent`.
    const at = (item: unknown, index: number): Scope => ({ ...inside(scope, item), item, parent: scope.item, index });
    // Each entry's scope and tab are worked out once (not again on each paint); its elements share the scope.
    let entries = list.map((x, i) => ({ s: at(x, i), tab: "" }));
    if (e.filter?.trim()) entries = entries.filter(({ s }) => !!evaluate(e.filter, s, onError));
    if (e.tabsBy?.trim()) for (const en of entries) en.tab = show(evaluate(e.tabsBy, en.s, onError));
    const found = [...new Set(entries.map((en) => en.tab).filter(Boolean))];
    const order = e.tabOrder?.trim() ? evaluate(e.tabOrder, scope, onError) : null;
    let names = found;
    if (Array.isArray(order)) {
      const ordered = order.map(show);
      const inFound = new Set(found);
      const inOrder = new Set(ordered);
      names = ordered.filter((n) => inFound.has(n)).concat(found.filter((n) => !inOrder.has(n)));
    }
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
      const shownEntries = entries.filter((en) => !tabs.length || tab === null || en.tab === tab);
      if (!shownEntries.length) {
        if (e.empty !== "") body.append(h("p", { class: "ph-empty", text: e.empty ?? "Empty" }));
        return;
      }
      const mode = e.layout || "lines";
      const box = mode === "lines" ? h("ul", { class: "ph-lines" }) : h("div", { class: mode === "grid" ? "ph-grid" : mode === "inline" ? "ph-flex" : "ph-group", style: mode === "grid" ? gridStyle(e.columns) : undefined });
      body.append(box);
      for (const { s } of shownEntries) {
        const cell = h(mode === "lines" ? "li" : "div", { class: "ph-entry" });
        box.append(cell);
        for (const [j, c] of (e.children ?? []).entries()) await draw(c, cell, s, sub(j));
      }
    };
    await paint();
  }

  for (const [i, e] of (part.elements ?? []).entries()) await draw(e, el, top, { inst: partInst, pos: String(i) });
  // (texts drawn before the Inputs they read got their first values)
  refreshLive(partRun.live);
  if (errors.size) el.append(h("details", { class: "ph-part-errors" }, h("summary", { text: `${errors.size} problem(s) in ${part.name}` }), ...[...errors].map((m) => h("div", { text: m }))));
  return done;
}

/**
 * What an element's data source gives (see DataSource): a code block of the drawn tab (read here;
 * the code block drawn in a note, when it is of its languages), or of notes (the built-in "@blocks"
 * call, which checks what the player may read). In the YAML, [[links]] to notes holding a code
 * block bring that block's fields (the built-in "@links" call).
 */
export async function readSource(src: DataSource, base: Pick<BaseCtx, "markdown" | "note" | "get" | "block">): Promise<unknown> {
  const from = src.from ?? "tab";
  // (a note's table: its rows, keyed by header)
  if (from === "table") return src.table?.note ? base.get(TABLE_ACTION, src.table) : null;
  const langs = langList(src.lang).map((l) => l.toLowerCase());
  const view = src.view?.trim();
  if (!langs.length) return null;
  if (from !== "tab") return base.get(BLOCKS_ACTION, { lang: src.lang, from, note: base.note, key: src.key, folder: src.folder, view });
  // (languages in any case: Inventory finds ```inventory)
  const inNote = base.block && langs.includes(base.block.lang.toLowerCase()) ? base.block : null;
  const b = inNote ? { lang: inNote.lang, body: inNote.source } : firstBlockOf(base.markdown ?? "", langs);
  if (!b) return null;
  if (view) return base.get(view, { block: { lang: b.lang, note: base.note, source: b.body } });
  // (forgiving, as the server reads blocks of other notes: "[a, -, b]", "desc: [[Link]], more")
  const v = parseLoose(b.body, parseYaml) ?? null;
  if (v === null) return null;
  const links = [...linksIn(v)];
  if (!links.length) return v;
  const got = await Promise.resolve(base.get(LINKS_ACTION, { links, note: base.note })).catch(() => null);
  return got && typeof got === "object" ? withLinks(v, got as Record<string, unknown>) : v;
}

/**
 * The tab's text read once for all its parts (its code block's YAML, its tables): the parts of a tab
 * share the same text. Each part gets its own copy, so a script changing its data changes no other part's.
 */
let lastParsed: { md: string; blocks: Map<string, unknown>; tables?: Scope[][] } | null = null;
function parsed(markdown: string | undefined) {
  const md = markdown ?? "";
  if (lastParsed?.md !== md) lastParsed = { md, blocks: new Map() };
  const p = lastParsed;
  return {
    block(lang: string): Record<string, unknown> | unknown[] | null {
      if (!p.blocks.has(lang)) p.blocks.set(lang, readStatblock(md, lang));
      const v = p.blocks.get(lang) as Record<string, unknown> | unknown[] | null;
      return v === null ? null : (copyData(v) as Record<string, unknown> | unknown[]);
    },
    tables(): Scope[][] {
      p.tables ??= md.includes("|") ? tabTables(md).map((t) => t.rows) : [];
      return copyData(p.tables) as Scope[][];
    },
  };
}

/** A copy of plain data (YAML: objects, lists, values); other objects (dates…) are kept as they are. */
function copyData(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(copyData);
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) out[k] = copyData((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

/** Names a value passed down never hides. */
const KEPT = ["part", "item", "parent", "index", "data", "note", "tab", "editable", "tables", "block", "input"];

/** The scope inside an element passing `value` down: its fields by name, and `here`. */
function inside(scope: Scope, value: unknown): Scope {
  const fields = value && typeof value === "object" && !Array.isArray(value) ? (value as Scope) : {};
  const out: Scope = { ...scope, ...fields, here: value };
  for (const k of KEPT) if (k in scope) out[k] = scope[k];
  return out;
}

/** Where an element is drawn: the uses around it (see Drawn.inst), and its place in the part (indexes). */
export interface Place {
  inst: string[];
  pos: string;
}

/** What tells list entries apart in the phone's memory (an open tab per entry of an outer list). */
function keyOf(item: unknown): string {
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    return String(o.id ?? o.key ?? o.path ?? o.name ?? "");
  }
  return item === undefined ? "" : String(item);
}

