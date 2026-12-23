/** Small helpers of the layout editor (no editor state). */
import type { App } from "obsidian";
import { allElements, hasSource, newElement, EFFECTS, PASSES, TRIGGERS, type ElementAction, type ElementType, type LayoutElement, type LayoutPart } from "../../layout/model";
import type { FsLayout } from "../../layout/fantasy";
import { PIECE_KINDS, type PieceKind } from "../../vault/pieces";
import { layoutSwitches } from "../../layout/switches";

/** Help shown under the script fields. */
export const ELEMENT_SCRIPT_HELP =
  "Runs once the element is drawn. ctx.el (the element), ctx.value (its value), ctx.item / ctx.parent / ctx.index (in a list), ctx.data (the part's data), ctx.part (what the setup returned), ctx.tap(fn), ctx.drag(data, label), ctx.drop({ accept, drop }), ctx.set(value) (statblock fields), ctx.h, ctx.ui, ctx.get / ctx.call (actions), ctx.toast, ctx.roll, ctx.store.";
export const SETUP_HELP =
  "Runs before the elements: what it returns is ctx.part for their scripts, and `part` in their expressions (helpers, sheets, actions). ctx.data is the part's data.";
export const EXPR_HELP = "JavaScript: a statblock field (hp, stats[0]), a name of what its parent passes down (purse, items), a field of the entry in a list (name), data for all of the part's data.";

/** Sensible first values of a new element. */
export function defaults(type: ElementType): Partial<LayoutElement> {
  switch (type) {
    case "group":
      return { style: "card" };
    case "text":
      return { label: "Text" };
    case "button":
      // (what a tap does: its Actions)
      return { label: "Button", actions: [{ id: Math.random().toString(36).slice(2, 10), trigger: "tap", effect: "none" }] };
    case "input":
      return { label: "Amount", key: "amount", inputKind: "number", min: "0" };
    case "field":
      return { label: "Label", display: "inline" };
    case "list":
      return { empty: "Empty" };
    case "script":
      return { script: "const { h } = ctx;\nctx.el.append(h(\"div\", { class: \"ph-card\", text: \"Hello\" }));" };
    case "collapse":
      return { label: "More" };
    default:
      return {};
  }
}

export function kindIcon(kind: string): string {
  return kind === "table" ? "table" : kind === "image" ? "image" : kind === "heading" ? "heading" : kind === "traits" ? "list" : "text-cursor-input";
}

export function sourceText(p: LayoutPart): string {
  if (p.source === "block") return `Block · ${p.block || "statblock"}${p.statblock ? ` · ${p.statblock}` : ""}`;
  if (p.source === "action") return p.action ? `Action · ${p.action}` : "Action (none chosen)";
  return "";
}

/** What a tree row says of an element. */
/** One line for a folded action: "Tap → Show / hide: Text: Details". */
export function actionSummary(a: ElementAction, targets: Record<string, string>, menus?: Record<string, string>): string {
  const name = (id?: string) => (id ? (targets[id] ?? "(removed)").replace(/^\u00a0+/, "") : "…");
  const effect = a.effect ?? "none";
  let what: string = EFFECTS[effect];
  if (effect === "show" || effect === "hide" || effect === "toggle" || effect === "scroll") what += `: ${name(a.target)}`;
  else if (effect === "link") what = `Link ${a.link ?? "…"}`;
  else if (effect === "action") what = `Action ${a.action ?? "…"}`;
  else if (effect === "part") what = `${a.fnOf === "target" ? "Its" : "Part's"} ${a.fn ?? "…"}()`;
  else if (effect === "menu") what = `Menu ${menus?.[a.menu ?? ""] ?? "…"}`;
  else if (effect === "message") what = `Message "${a.message ?? "…"}"`;
  if (a.closeMenu && effect !== "close" && effect !== "menu") what += ", then close";
  const drop = a.trigger === "drag" ? ` onto ${(a.dropOn ?? []).map(name).join(", ") || "…"}` : "";
  const only = a.trigger !== "drag" && a.when?.trim() ? ` (if ${a.when.trim()})` : "";
  const by = a.trigger !== "drag" && a.by?.length ? ` of ${a.by.map(name).join(", ")}` : "";
  return `${TRIGGERS[a.trigger] ?? a.trigger}${by}${drop}${only} → ${what}${a.script?.trim() ? " + script" : ""}`;
}

export function summary(e: LayoutElement): string {
  const bits: string[] = [];
  if (e.label) bits.push(e.type === "text" ? `"${e.label}"` : e.label);
  if (e.path) bits.push(e.type === "list" ? `each of ${e.path}` : e.path);
  if (e.piece) {
    const [k, n] = e.piece.split(":");
    bits.push(`${PIECE_KINDS[k as PieceKind]?.name ?? k} ${n}`);
  }
  if (e.style) bits.push(`[${e.style}]`);
  return bits.join(" · ");
}

/** Whether the element `id` is inside `e` (stops at the first found). */
export function isInside(e: LayoutElement, id: string): boolean {
  for (const x of allElements(e.children ?? [])) if (x.id === id) return true;
  return false;
}

/**
 * `isInside(e, id)` for many elements (every row of the tree): each element's answer is worked out
 * once from its children's, so a whole tree costs one walk, where isInside on each row walks each
 * subtree again.
 */
export function insideTest(id: string): (e: LayoutElement) => boolean {
  const memo = new Map<LayoutElement, boolean>();
  const holds = (e: LayoutElement): boolean => {
    const known = memo.get(e);
    if (known !== undefined) return known;
    // (an element inside itself: not counted twice)
    memo.set(e, false);
    const v = (e.children ?? []).some((c) => c.id === id || holds(c));
    memo.set(e, v);
    return v;
  };
  return holds;
}

/** The layouts of the Fantasy Statblocks plugin (from the running plugin, or its saved data). */
export async function fantasyLayouts(app: App): Promise<FsLayout[]> {
  // Lists or objects keyed by id, depending on the plugin's version.
  type FsList = FsLayout[] | Record<string, FsLayout>;
  type FsData = { layouts?: FsList; defaultLayouts?: FsList };
  const list = (v: FsList | undefined): FsLayout[] => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.values(v) : []);
  const plugin = (app as unknown as { plugins?: { plugins?: Record<string, { settings?: FsData; data?: FsData }> } }).plugins?.plugins?.["obsidian-5e-statblocks"];
  let data: FsData | undefined = plugin?.settings ?? plugin?.data;
  if (!data) {
    try {
      data = JSON.parse(await app.vault.adapter.read(`${app.vault.configDir}/plugins/obsidian-5e-statblocks/data.json`)) as FsData;
    } catch {
      data = {};
    }
  }
  const seen = new Set<string>();
  return [...list(data.layouts), ...list(data.defaultLayouts)].filter((l) => l?.name && Array.isArray(l.blocks) && !seen.has(l.name) && !!seen.add(l.name));
}

/** A switch key not yet used in this layout, from a name ("Open shops" → openShops). */
export function newSwitchKey(parts: LayoutPart[], name?: string): string {
  const base =
    (name ?? "")
      .replace(/\{[^}]*\}/g, "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+(.)?/g, (_, c: string | undefined) => (c ? c.toUpperCase() : ""))
      .replace(/^[^a-z]+/, "") || "switch";
  const used = new Set(layoutSwitches([{ parts }]).map((x) => x.key));
  let key = base;
  for (let i = 2; used.has(key); i++) key = `${base}${i}`;
  return key;
}



/** The elements around `e`, outermost first (null: not in the list). */
export function ancestorsOf(list: LayoutElement[], e: LayoutElement, path: LayoutElement[] = []): LayoutElement[] | null {
  // (one path, grown going in and shrunk coming back; copied only when found)
  for (const x of list) {
    if (x === e) return [...path];
    if (!x.children) continue;
    path.push(x);
    const r = ancestorsOf(x.children, e, path);
    path.pop();
    if (r) return r;
  }
  return null;
}

/** One entry of a list as the Data list shows it: the first entries' fields together. */
export function sampleEntry(v: unknown): unknown {
  if (!Array.isArray(v)) return undefined;
  const first = v.slice(0, 5).filter((x) => x && typeof x === "object" && !Array.isArray(x)) as object[];
  return first.length ? Object.assign({}, ...first.reverse()) : v[0];
}

/** Whether an element changes what the elements inside it read (see render.ts). */
export function changesData(a: LayoutElement): boolean {
  return hasSource(a.source) || a.type === "list" || (PASSES.has(a.type) && !!a.path?.trim());
}

/** What elements somewhere read: a value, said as `label`; `key`: the element it comes from ("" for the part). */
export interface DataContext {
  value: unknown;
  label: string;
  key: string;
}

/** A new element reading a data field: a list for a list, a group for an object, else a field. */
export function dataElement(key: string, v: unknown): LayoutElement {
  if (Array.isArray(v)) {
    const first = v.find((x) => x && typeof x === "object") as Record<string, unknown> | undefined;
    const label = first && "name" in first ? "{name}" : "{here}";
    return newElement("list", { label: key, children: [newElement("text", { label })] });
  }
  if (v && typeof v === "object") return newElement("group", { label: key });
  return newElement("field", { label: key });
}

