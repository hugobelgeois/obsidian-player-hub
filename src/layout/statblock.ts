/**
 * A YAML code block of a tab's text (```statblock by default, or any language: ```inventory…): its
 * fields, and writing one back (keeping the rest of the YAML as written).
 */
import { parse, parseDocument } from "yaml";

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first ```lang block: where its YAML starts and ends in `md`. */
export function findStatblock(md: string, lang = "statblock"): { start: number; end: number } | null {
  const re = new RegExp(`^([ \\t]*)(\`{3,}|~{3,})[ \\t]*${escape(lang.trim() || "statblock")}[ \\t]*\\r?\\n`, "gm");
  const m = re.exec(md);
  if (!m) return null;
  const start = m.index + m[0].length;
  const fence = m[2];
  const close = new RegExp(`^[ \\t]*${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`, "gm");
  close.lastIndex = start;
  const c = close.exec(md);
  return { start, end: c ? c.index : md.length };
}

/** The block's YAML: its fields, or a list (null without the block, or when its YAML can't be read). */
export function readStatblock(md: string, lang = "statblock"): Record<string, unknown> | unknown[] | null {
  const at = findStatblock(md, lang);
  if (!at) return null;
  try {
    const v = parse(md.slice(at.start, at.end));
    return v && typeof v === "object" ? (v as Record<string, unknown> | unknown[]) : {};
  } catch {
    return null;
  }
}

/** `md` with one field of the block changed (keys as from pathKeys: "stats[1]" → ["stats", 1]). */
export function writeStatblock(md: string, keys: (string | number)[], value: unknown, lang = "statblock"): string {
  const at = findStatblock(md, lang);
  if (!at) throw new Error(`This tab has no ${lang} block.`);
  const doc = parseDocument(md.slice(at.start, at.end));
  if (doc.errors.length) throw new Error(`The ${lang} block's YAML can't be read.`);
  doc.setIn(keys, value);
  let yaml = doc.toString({ lineWidth: 0 });
  if (!yaml.endsWith("\n")) yaml += "\n";
  return md.slice(0, at.start) + yaml + md.slice(at.end);
}
