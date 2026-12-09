/** The ```statblock block of a tab's text: its fields, and writing one back (keeping the rest of the YAML as written). */
import { parse, parseDocument } from "yaml";

/** The first ```statblock block: where its YAML starts and ends in `md`. */
export function findStatblock(md: string): { start: number; end: number } | null {
  const re = /^([ \t]*)(`{3,}|~{3,})[ \t]*statblock[ \t]*\r?\n/gm;
  const m = re.exec(md);
  if (!m) return null;
  const start = m.index + m[0].length;
  const fence = m[2];
  const close = new RegExp(`^[ \\t]*${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`, "gm");
  close.lastIndex = start;
  const c = close.exec(md);
  return { start, end: c ? c.index : md.length };
}

/** The statblock's fields (null without one, or when its YAML can't be read). */
export function readStatblock(md: string): Record<string, unknown> | null {
  const at = findStatblock(md);
  if (!at) return null;
  try {
    const v = parse(md.slice(at.start, at.end));
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return null;
  }
}

/** `md` with one statblock field changed (keys as from pathKeys: "stats[1]" → ["stats", 1]). */
export function writeStatblock(md: string, keys: (string | number)[], value: unknown): string {
  const at = findStatblock(md);
  if (!at) throw new Error("This tab has no statblock.");
  const doc = parseDocument(md.slice(at.start, at.end));
  if (doc.errors.length) throw new Error("The statblock's YAML can't be read.");
  doc.setIn(keys, value);
  let yaml = doc.toString({ lineWidth: 0 });
  if (!yaml.endsWith("\n")) yaml += "\n";
  return md.slice(0, at.start) + yaml + md.slice(at.end);
}
