/**
 * How each element type is drawn (see `DRAWERS`): one function per type, given the part being
 * drawn (`PartRun`) and the element with its scope and value (`ElementDraw`). renderPart (render.ts)
 * does what is common to all types: when, data source, the Drawn record, hiding, actions, script.
 * Makes DOM only through `h` and `ui`.
 */
import { evaluate, fill, show, shown, type Scope } from "../../layout/expr";
import { actionArgs, formatCss, tableColumns, type LayoutElement } from "../../layout/model";
import { unwrapLink } from "../../layout/links";
import type { BaseCtx, Place } from "./render";

/** What drawers need of the part being drawn. */
export interface PartRun {
  base: BaseCtx;
  fileUrl: (link: string) => string;
  onError: (e: Error) => void;
  /** The element's class: its own, then its style words. */
  classes(e: LayoutElement, scope: Scope, own: string): string;
  /** A text with its [[links]] as tappable links. */
  linked(text: string): (HTMLElement | string)[];
  /** Writes a statblock field (the element's path) into the note; null when it can't. */
  setter(e: LayoutElement): ((v: unknown) => Promise<void>) | null;
  /** Texts reading `input`: drawn again whenever an Input of this drawing changes (true: it changed a value too). */
  live: Set<() => void | boolean>;
  draw(e: LayoutElement, parent: HTMLElement, scope: Scope, at: Place, noTitle?: boolean): Promise<void>;
  drawList(e: LayoutElement, node: HTMLElement, scope: Scope, value: unknown, inst: string[], sub: (i: number) => Place): Promise<void>;
}

/** One element being drawn. */
export interface ElementDraw {
  e: LayoutElement;
  /** Where its texts are read. */
  scope: Scope;
  /** The scope its data source made (else `scope`). */
  from: Scope;
  value: unknown;
  /** What a container passes down to its elements. */
  inner: Scope;
  /** Its label as a title (empty in a tab, whose label is the tab's). */
  title: string;
  inst: string[];
  sub: (i: number) => Place;
  /** What tells this use apart in remembered state. */
  ik: string;
  /** Draws its elements into `into`. */
  kids(into: HTMLElement, s?: Scope): Promise<void>;
}

/** Draws one element type; nothing returned: the element is not drawn. */
type Drawer = (r: PartRun, d: ElementDraw) => HTMLElement | undefined | Promise<HTMLElement | undefined>;

export const empty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

export const gridStyle = (n?: number) => (n && n > 0 ? `grid-template-columns:repeat(${n},minmax(0,1fr))` : "grid-template-columns:repeat(auto-fill,minmax(140px,1fr))");

/** Text typed in a field: a number when it is one. */
function parseScalar(s: string): unknown {
  const t = s.trim();
  return t !== "" && /^[+-]?\d+(\.\d+)?$/.test(t) ? Number(t) : s;
}

/** A container drawing its elements into one box: its class, and what else the box gets (`d`: the element). */
const container =
  (own: string, props: (d: ElementDraw) => Record<string, unknown> = () => ({}), titled = false): Drawer =>
  async (r, d) => {
    const { h } = r.base;
    const node = h("div", { class: r.classes(d.e, d.scope, own), ...props(d) }, titled && d.title ? h("div", { class: "ph-section-title", text: d.title }) : null);
    await d.kids(node);
    return node;
  };

export const DRAWERS: Record<string, Drawer> = {
  group: container("ph-group", undefined, true),
  row: container("ph-flex"),
  grid: container("ph-grid", ({ e }) => ({ style: gridStyle(e.columns) })),

  async collapse(r, { e, scope, title, kids }) {
    const { h } = r.base;
    const node = h("details", { class: r.classes(e, scope, "ph-collapse"), open: !!e.open }, h("summary", { text: title || "More" }));
    const body = h("div", { class: "ph-group" });
    node.append(body);
    await kids(body);
    return node;
  },

  async tabs(r, { e, scope, inner, sub, ik }) {
    const { h, store } = r.base;
    const node = h("div", { class: r.classes(e, scope, "ph-group") });
    const tabs = (e.children ?? []).filter((c) => shown(c.when, inner, r.onError));
    const key = `tabs:${e.id}${ik ? `:${ik}` : ""}`;
    const body = h("div", { class: "ph-group" });
    const bar = h("div", { class: "ph-tabs" });
    const paint = async () => {
      let i = Number(store.get(key) ?? 0);
      if (!(i >= 0 && i < tabs.length)) i = 0;
      bar.replaceChildren();
      tabs.forEach((c, j) =>
        bar.append(h("button", { class: j === i ? "on" : "", text: fill(c.label, inner, r.onError) || `Tab ${j + 1}`, onclick: () => (store.set(key, j), void paint()) })),
      );
      body.replaceChildren();
      if (tabs[i]) await r.draw(tabs[i], body, inner, sub((e.children ?? []).indexOf(tabs[i])), true);
    };
    if (tabs.length > 1) node.append(bar);
    node.append(body);
    await paint();
    return node;
  },

  async list(r, { e, scope, from, value, title, inst, sub }) {
    const { h } = r.base;
    const node = h("div", { class: r.classes(e, scope, "ph-group") }, title && h("div", { class: "ph-section-title", text: title }));
    // No value: the list lists what its parent passes down.
    await r.drawList(e, node, from, e.path?.trim() || from !== scope ? value : scope.here, inst, sub);
    return node;
  },

  text(r, { e, scope }) {
    const { h } = r.base;
    const text = fill(e.label, scope, r.onError);
    const props = { class: r.classes(e, scope, "ph-text"), style: formatCss(e.format) || undefined };
    if (text.includes("[[")) return h("div", props, ...r.linked(text));
    const node = h("div", { ...props, text });
    // (what an Input holds, as it changes: "P3: 6 energy")
    if (/\binput\b/.test(e.label ?? "")) r.live.add(() => void (node.textContent = fill(e.label, scope, r.onError)));
    return node;
  },

  field(r, { e, scope, from, value }) {
    const { h, ui } = r.base;
    const set = e.editable && !from.$sourced ? r.setter(e) : null;
    if (empty(value) && e.fallback === undefined && !set) return;
    const node = h("div", { class: r.classes(e, scope, `ph-prop ph-prop-${e.display || "inline"}`), style: formatCss(e.format) || undefined });
    const label = e.display === "value" ? "" : fill(e.label, scope, r.onError);
    if (label) node.append(h(e.display === "stacked" ? "div" : "span", { class: "ph-prop-label", text: label }));
    const v = h(e.display === "stacked" ? "div" : "span", { class: "ph-prop-value" + (set ? " ph-editable" : "") });
    if (empty(value)) v.append(e.fallback ?? "—");
    else if (Array.isArray(value) && value.some((x) => x && typeof x === "object" && "name" in x))
      for (const x of value as Record<string, unknown>[]) v.append(h("div", { class: "ph-trait" }, h("b", { text: show(x.name) }), "desc" in x ? ` ${show(x.desc)}` : ""));
    else v.append(...r.linked(show(value)));
    node.append(v);
    if (set)
      v.addEventListener("click", () =>
        ui.sheet({
          title: label || e.path || "Value",
          inputs: [{ key: "v", type: typeof value === "number" ? "number" : "text", value: empty(value) ? undefined : typeof value === "number" ? value : show(value), stepper: typeof value === "number" }],
          actions: [{ label: "Save", cta: true, run: (vals: Record<string, unknown>) => set(typeof value === "number" ? Number(vals.v) : parseScalar(String(vals.v ?? ""))) }],
        }),
      );
    return node;
  },

  table(r, { e, scope, value }) {
    const node = r.base.h("div", { class: r.classes(e, scope, "ph-table-wrap") });
    node.append(table(r, value, e));
    return node;
  },

  bar(r, { e, scope, value }) {
    const { h } = r.base;
    const max = Number(evaluate(e.max, scope, r.onError));
    const n = Number(value);
    const pct = (x: number) => (max > 0 && Number.isFinite(x) ? Math.min(100, Math.max(0, (x / max) * 100)) : 0);
    // Players change it: a statblock field (its Value or "Field written"), when "Only when" allows.
    const set = e.editable && r.base.editable && (!e.editWhen?.trim() || shown(e.editWhen, scope, r.onError)) ? r.setter(e) : null;
    const fill = h("div", { style: `width:${pct(n)}%` });
    const meter = h("div", { class: r.classes(e, scope, "ph-meter" + (max > 0 && n > max ? " full" : "") + (set ? " ph-meter-edit" : "")) }, fill);
    if (!set && !e.showValue) return meter;
    const label = (x: number) => `${Number.isFinite(x) ? x : "—"}${max > 0 ? ` / ${max}` : ""}`;
    const num = h("span", { class: "ph-bar-value" + (set ? " ph-editable" : ""), text: label(n) });
    const node = h("div", { class: "ph-bar" }, meter, e.showValue ? num : null);
    if (!set) return node;
    const smallest = e.min?.trim() ? Number(evaluate(e.min, scope, r.onError)) : 0;
    const lo = Number.isFinite(smallest) ? smallest : 0;
    // Held and slid: the value follows the finger, written when it lets go.
    let dragging: number | null = null;
    const at = (ev: PointerEvent) => {
      const box = (meter as HTMLElement).getBoundingClientRect();
      // (slid: from 0 to the maximum; typed: down to Smallest)
      return box.width > 0 ? Math.round(Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width)) * max) : n;
    };
    const show = (x: number) => {
      (fill as HTMLElement).style.width = `${pct(x)}%`;
      num.textContent = label(x);
    };
    meter.addEventListener("pointerdown", (ev: Event) => {
      const p = ev as PointerEvent;
      if (!(max > 0)) return;
      p.preventDefault();
      (meter as HTMLElement).setPointerCapture?.(p.pointerId);
      dragging = at(p);
      show(dragging);
    });
    meter.addEventListener("pointermove", (ev: Event) => {
      if (dragging === null) return;
      dragging = at(ev as PointerEvent);
      show(dragging);
    });
    const release = () => {
      if (dragging === null) return;
      const v = dragging;
      dragging = null;
      if (v !== n) void set(v);
    };
    meter.addEventListener("pointerup", release);
    meter.addEventListener("pointercancel", () => ((dragging = null), show(n)));
    // The number tapped: typed instead.
    num.addEventListener("click", () => {
      const input = h("input", { type: "number", inputmode: "numeric", class: "ph-bar-input", value: String(Number.isFinite(n) ? n : "") }) as HTMLInputElement;
      let gone = false;
      const done = (keep: boolean) => {
        if (gone) return;
        gone = true;
        const v = Number(input.value);
        node.replaceChildren(meter, num);
        if (keep && input.value.trim() !== "" && Number.isFinite(v) && v !== n) void set(Math.round(Math.max(lo, v)));
      };
      input.addEventListener("keydown", (ev: Event) => {
        const k = (ev as KeyboardEvent).key;
        if (k === "Enter") done(true);
        else if (k === "Escape") done(false);
      });
      input.addEventListener("blur", () => done(true));
      node.replaceChildren(meter, input);
      input.focus?.();
      input.select?.();
    });
    return node;
  },

  image(r, { e, scope, value }) {
    if (empty(value)) return;
    const link = unwrapLink(String(value)).split("|")[0];
    return r.base.h("img", { class: r.classes(e, scope, "ph-image"), src: /^https?:/.test(link) ? link : r.fileUrl(link), alt: "" });
  },

  icon(r, { e, scope, value }) {
    if (empty(value)) return;
    return r.base.h("span", { class: r.classes(e, scope, "ph-icon-el"), html: String(value) });
  },

  button(r, { e, scope }) {
    return r.base.h("button", { class: r.classes(e, scope, "ph-btn"), text: fill(e.label, scope, r.onError) || "Button", style: formatCss(e.format) || undefined });
  },

  note(r, { e, scope }) {
    // One piece of the tab's text (rendered by the server), or all of it.
    if (e.piece && !e.html) return;
    const node = r.base.h("div", { class: r.classes(e, scope, e.hideStatblocks ? "ph-note ph-no-statblock" : "ph-note") });
    r.base.ui.text(node, e.piece ? e.html : undefined);
    return node;
  },

  /** What an action gives as a page ({ html, css }: a note drawn by Obsidian); nothing when it gives none. */
  async page(r, { e, scope }) {
    const name = e.action?.trim();
    if (!name) return;
    const args = actionArgs({ params: e.params }, (x) => evaluate(x, scope, r.onError)) ?? {};
    const got = (await Promise.resolve(r.base.get(name, args)).catch((err: Error) => (r.onError(err), null))) as { html?: unknown; css?: unknown } | null;
    if (!got || typeof got.html !== "string" || !got.html) return;
    const node = r.base.h("div", { class: r.classes(e, scope, "ph-page") });
    r.base.ui.text(node, got.html, typeof got.css === "string" ? got.css : undefined);
    return node;
  },

  script(r, { e, scope }) {
    return r.base.h("div", { class: r.classes(e, scope, "") });
  },

  input(r, { e, scope, value }) {
    const { h } = r.base;
    const store = scope.input as Record<string, unknown> | undefined;
    if (!store || typeof store !== "object") return;
    const key = fill(e.key, scope, r.onError).trim() || e.id;
    const kind = e.inputKind ?? "number";
    const label = fill(e.label, scope, r.onError);
    const title = label ? h("span", { class: "ph-input-label", text: label }) : null;
    const node = h("label", { class: r.classes(e, scope, "ph-field ph-input") }, title);
    const changed = () => refreshLive(r.live);
    // (a label reading input follows it: "Zone · 6 m")
    if (title && /\binput\b/.test(e.label ?? "")) r.live.add(() => void (title.textContent = fill(e.label, scope, r.onError)));
    const num = (x: string | undefined) => {
      const n = x?.trim() ? Number(evaluate(x, scope, r.onError)) : NaN;
      return Number.isFinite(n) ? n : undefined;
    };
    if (kind === "choice") {
      // (a column of a table: the source's rows, each shown and given as that cell)
      const column = e.source?.from === "table" ? e.source.table?.column : undefined;
      const list = e.source?.from === "table" ? value : evaluate(e.choices, scope, r.onError);
      const entries = Array.isArray(list) ? list : [];
      const at = (item: unknown) => ({ ...scope, ...(item && typeof item === "object" && !Array.isArray(item) ? (item as Scope) : {}), item });
      const cell = (x: unknown) => (column && x && typeof x === "object" ? (x as Record<string, unknown>)[column] : undefined);
      const labelOf = (x: unknown) => (column ? show(cell(x)) : e.choiceLabel?.trim() ? show(evaluate(e.choiceLabel, at(x), r.onError)) : show(pick(x, ["name", "title", "label"]) ?? x));
      const valueOf = (x: unknown) => (column ? cell(x) : e.choiceValue?.trim() ? evaluate(e.choiceValue, at(x), r.onError) : (pick(x, ["path", "id", "key", "value"]) ?? x));
      const values = entries.map(valueOf);
      const cur = getPath(store, key);
      let i = values.findIndex((v) => same(v, cur));
      if (i < 0 && values.length) setPath(store, key, values[(i = 0)]);
      const select = h("select", { onchange: (ev: Event) => (setPath(store, key, values[Number((ev.target as HTMLSelectElement).value)]), changed()) });
      entries.forEach((x, j) => select.append(h("option", { value: String(j), text: labelOf(x), selected: j === i })));
      node.append(select);
      return node;
    }
    if (kind === "text") {
      if (getPath(store, key) === undefined) setPath(store, key, empty(value) ? "" : show(value));
      node.append(h("input", { type: "text", value: show(getPath(store, key)), oninput: (ev: Event) => (setPath(store, key, (ev.target as HTMLInputElement).value), changed()) }));
      return node;
    }
    let min = num(e.min);
    let max = num(e.max);
    const by = num(e.step) || 1;
    const clamp = (n: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, Number.isFinite(n) ? n : 0));
    if (getPath(store, key) === undefined) setPath(store, key, clamp(Number(value ?? min ?? 0)));
    /** Bounds reading other Inputs ("magic.max - input.zone") follow them; the value is kept inside (true: it moved). */
    const follow = (show: () => void) => {
      if (!/\binput\b/.test(`${e.min ?? ""} ${e.max ?? ""}`)) return;
      r.live.add(() => {
        min = num(e.min);
        max = num(e.max);
        const was = getPath(store, key);
        setPath(store, key, clamp(Number(was)));
        show();
        return getPath(store, key) !== was;
      });
    };
    if (kind === "slider") {
      // A range from Smallest to Largest, "value / largest" beside it.
      const top = () => max ?? 10;
      const said = () => `${getPath(store, key)} / ${top()}`;
      const shown = h("span", { class: "ph-slider-value", text: said() });
      const slide = h("input", { type: "range", min: min ?? 0, max: top(), step: by, value: String(getPath(store, key)), disabled: e.shownOnly || undefined }) as HTMLInputElement;
      if (!e.shownOnly)
        follow(() => {
          slide.setAttribute("min", String(min ?? 0));
          slide.setAttribute("max", String(top()));
          slide.value = String(getPath(store, key));
          shown.textContent = said();
        });
      if (e.shownOnly)
        // Its starting value, worked out again whenever an Input changes (not clamped: "-4 / 44" says it is beyond).
        r.live.add(() => {
          const v = Number(e.path?.trim() ? evaluate(e.path, scope, r.onError) : 0);
          setPath(store, key, Number.isFinite(v) ? v : 0);
          slide.value = String(getPath(store, key));
          shown.textContent = said();
        });
      else
        slide.addEventListener("input", () => {
          setPath(store, key, clamp(Number(slide.value)));
          shown.textContent = said();
          changed();
        });
      node.append(h("div", { class: "ph-slider" + (e.shownOnly ? " ph-slider-shown" : "") }, slide, shown));
      return node;
    }
    const field = h("input", { type: "number", inputmode: "numeric", min, max, value: String(getPath(store, key)) }) as HTMLInputElement;
    follow(() => {
      if (min !== undefined) field.setAttribute("min", String(min));
      if (max !== undefined) field.setAttribute("max", String(max));
      field.value = String(getPath(store, key));
    });
    const put = (n: number) => {
      setPath(store, key, clamp(n));
      field.value = String(getPath(store, key));
      changed();
    };
    field.addEventListener("change", () => put(Number(field.value)));
    // (the buttons tell the Input's "Changed" actions, as typing does)
    const step = (by: number) => () => {
      put(Number(getPath(store, key)) + by);
      if (typeof Event === "function") (node as HTMLElement & { dispatchEvent?: (e: Event) => boolean }).dispatchEvent?.(new Event("change"));
    };
    node.append(h("div", { class: "ph-stepper" }, h("button", { class: "ph-btn", type: "button", text: "−", onclick: step(-by) }), field, h("button", { class: "ph-btn", type: "button", text: "+", onclick: step(by) })));
    return node;
  },
};

/** Runs what follows the Inputs; again while one of them moved a value (a bound following another Input), 3 times at most. */
export function refreshLive(live: Set<() => void | boolean>): void {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    live.forEach((f) => {
      if (f() === true) moved = true;
    });
    if (!moved) return;
  }
}

/** The first of these fields an object has. */
function pick(x: unknown, keys: string[]): unknown {
  if (!x || typeof x !== "object") return undefined;
  for (const k of keys) if ((x as Record<string, unknown>)[k] !== undefined) return (x as Record<string, unknown>)[k];
  return undefined;
}

const same = (a: unknown, b: unknown) => a === b || (a !== null && typeof a === "object" && JSON.stringify(a) === JSON.stringify(b));

/** A value at a dotted path ("coins.gp") of the inputs. */
function getPath(o: Record<string, unknown>, path: string): unknown {
  let cur: unknown = o;
  for (const k of path.split(".")) cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[k] : undefined;
  return cur;
}

/** Sets a value at a dotted path of the inputs (objects made on the way). */
function setPath(o: Record<string, unknown>, path: string, v: unknown) {
  const keys = path.split(".");
  let cur = o;
  for (const k of keys.slice(0, -1)) {
    if (!cur[k] || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = v;
}

/** A table element's table: rows of arrays, or of objects read by column key (any case). */
function table(r: PartRun, value: unknown, e: LayoutElement): HTMLElement {
  const { h } = r.base;
  const cols = tableColumns(e);
  const headers = cols.map((c) => c.name);
  let rows: unknown[][];
  if (empty(value)) rows = [[e.fallback ?? "—"]];
  else if (!Array.isArray(value)) rows = [[value]];
  else if (value.every((row) => Array.isArray(row))) rows = value as unknown[][];
  else if (value.every((row) => row && typeof row === "object")) {
    const keys = cols.length ? cols.map((c) => c.key?.trim() || c.name) : Object.keys(value[0] as object);
    rows = (value as Record<string, unknown>[]).map((row) => {
      // Keys in any case: the row's keys lower-cased, made at most once per row (only when a key misses).
      let lower: Map<string, unknown> | null = null;
      return keys.map((c) => {
        const v = row[c] ?? row[c.toLowerCase()];
        if (v !== undefined && v !== null) return v;
        if (!lower) {
          lower = new Map();
          for (const [k, x] of Object.entries(row)) if (!lower.has(k.toLowerCase())) lower.set(k.toLowerCase(), x);
        }
        return lower.get(c.toLowerCase());
      });
    });
  } else rows = [value];
  return h(
    "table",
    { class: "ph-table" },
    headers.length && !e.hideHeader ? h("thead", {}, h("tr", {}, ...headers.map((x) => h("th", { text: x, style: formatCss(e.headerFormat) || undefined })))) : null,
    h("tbody", {}, ...rows.map((row) => h("tr", {}, ...row.map((c, j) => h("td", { style: formatCss(cols[j]?.format) || undefined }, ...r.linked(show(c))))))),
  );
}
