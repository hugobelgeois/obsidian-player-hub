/**
 * Fantasy Statblocks layouts (the obsidian-5e-statblocks plugin): their fields, and their blocks as
 * elements of a part. Pure: the caller gives the layouts it read from that plugin.
 */
import { newElement, type LayoutElement } from "./model";

/** A Fantasy Statblocks block, as that plugin saves it (only what is read here). */
export interface FsBlock {
  type: string;
  properties?: string[];
  nested?: FsBlock[];
  display?: string;
  headers?: string[];
  fallback?: string;
  separator?: string;
  size?: number;
  text?: string | null;
  headingProp?: boolean;
  open?: boolean;
  heading?: string;
}

export interface FsLayout {
  id?: string;
  name: string;
  blocks: FsBlock[];
}

/** A field a layout shows: the element it is best placed as. */
export interface FsField {
  key: string;
  label: string;
  kind: "field" | "table" | "image" | "heading" | "traits";
  headers?: string[];
}

const nice = (k: string) => k.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** Every field of a layout, once each, in the layout's order. */
export function fsFields(layout: FsLayout): FsField[] {
  const out = new Map<string, FsField>();
  const add = (f: FsField) => {
    if (f.key && !out.has(f.key)) out.set(f.key, f);
  };
  const walk = (blocks: FsBlock[]) => {
    for (const b of blocks) {
      const props = b.properties ?? [];
      switch (b.type) {
        case "table":
          for (const p of props) add({ key: p, label: nice(p), kind: "table", headers: b.headers });
          break;
        case "image":
          for (const p of props) add({ key: p, label: nice(p), kind: "image" });
          break;
        case "heading":
          for (const p of props) add({ key: p, label: nice(p), kind: "heading" });
          break;
        case "traits":
        case "spells":
          for (const p of props) add({ key: p, label: nice(p), kind: "traits" });
          break;
        case "property":
        case "text":
        case "subheading":
        case "saves":
          for (const p of props) add({ key: p, label: b.type === "property" && b.display ? b.display : nice(p), kind: "field" });
          break;
        // Groups list their children's fields as properties too: only their children are read.
      }
      if (b.nested) walk(b.nested);
    }
  };
  walk(layout.blocks ?? []);
  return [...out.values()];
}

/** The element a field is placed as (from the palette). */
export function fieldElement(f: FsField): LayoutElement {
  switch (f.kind) {
    case "table":
      return newElement("table", { path: f.key, headers: (f.headers ?? []).join(", ") });
    case "image":
      return newElement("image", { path: f.key });
    case "heading":
      return newElement("field", { path: f.key, label: f.label, display: "value", style: "h2" });
    case "traits":
      return newElement("field", { path: f.key, label: f.label, display: "stacked" });
    default:
      return newElement("field", { path: f.key, label: f.label, display: "inline" });
  }
}

const js = (s: string) => JSON.stringify(s);

/** A layout's blocks as elements; `skipped` counts the blocks with no equivalent (scripts, dice actions…). */
export function fsToElements(layout: FsLayout): { elements: LayoutElement[]; skipped: number } {
  let skipped = 0;
  const conv = (blocks: FsBlock[]): LayoutElement[] => {
    const out: LayoutElement[] = [];
    for (const b of blocks) {
      const props = b.properties ?? [];
      const p = props[0] ?? "";
      const fb = b.fallback && b.fallback !== "-" ? b.fallback : undefined;
      switch (b.type) {
        case "group":
          out.push(newElement("group", { children: conv(b.nested ?? []) }));
          break;
        case "inline":
          out.push(newElement("row", { children: conv(b.nested ?? []) }));
          break;
        case "collapse":
          out.push(newElement("collapse", { label: b.heading || "More", open: !!b.open, children: conv(b.nested ?? []) }));
          break;
        case "heading":
          out.push(newElement("field", { path: p, display: "value", style: `h${Math.min(3, Math.max(1, b.size ?? 2))}`, fallback: fb }));
          break;
        case "subheading": {
          const list = `[${props.join(", ")}].filter((x) => x != null && x !== "").join(${js(b.separator ?? " ")})`;
          out.push(newElement("text", { label: `{${list}}`, style: "muted" }));
          break;
        }
        case "property":
          out.push(newElement("field", { path: p, label: b.display || nice(p), display: "inline", fallback: fb }));
          break;
        case "text":
          if (b.text) out.push(newElement("text", { label: b.text }));
          else out.push(newElement("field", { path: p, display: "value", fallback: fb }));
          break;
        case "traits":
        case "spells":
          out.push(newElement("field", { path: p, label: b.headingProp ? nice(p) : "", display: "stacked", fallback: fb }));
          break;
        case "table":
          out.push(newElement("table", { path: p, headers: (b.headers ?? []).join(", "), fallback: fb }));
          break;
        case "image":
          out.push(newElement("image", { path: p }));
          break;
        default:
          // javascript, ifelse, action, saves, layout…: nothing equivalent.
          skipped++;
          if (b.nested) out.push(...conv(b.nested));
      }
    }
    return out;
  };
  return { elements: conv(layout.blocks ?? []), skipped };
}

/**
 * The fields of a block as it is in a note (without a Fantasy Statblocks layout): its keys, and the
 * keys one level down in objects, each as the element that suits its value.
 */
export function blockFields(data: unknown): FsField[] {
  if (!data || typeof data !== "object" || Array.isArray(data)) return [];
  const out: FsField[] = [];
  const kind = (v: unknown): FsField["kind"] => {
    if (Array.isArray(v)) return v.some((x) => x && typeof x === "object" && "name" in (x as object)) ? "traits" : "table";
    if (typeof v === "string" && /\.(png|jpe?g|webp|gif|svg|avif)(\]\])?$/i.test(v.trim())) return "image";
    return "field";
  };
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) out.push({ key: `${k}.${k2}`, label: `${nice(k)} · ${nice(k2)}`, kind: kind(v2) });
    } else out.push({ key: k, label: nice(k), kind: kind(v) });
  }
  return out;
}
