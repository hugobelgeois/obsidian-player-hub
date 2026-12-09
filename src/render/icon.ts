import { getIcon } from "obsidian";

const cache = new Map<string, string | null>();

/** Obsidian's built-in Lucide icon as SVG markup (line icons drawn with currentColor). */
export function iconSvg(id: string, size = 24): string | null {
  const k = `${id}|${size}`;
  if (cache.has(k)) return cache.get(k)!;
  const el = getIcon(id);
  let out: string | null = null;
  if (el) {
    el.removeAttribute("class");
    el.setAttribute("width", String(size));
    el.setAttribute("height", String(size));
    out = el.outerHTML;
  }
  cache.set(k, out);
  return out;
}
