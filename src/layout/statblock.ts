/**
 * A YAML code block of a tab's text (```statblock by default, or any language: ```inventory…): its
 * fields, and writing one back (keeping the rest of the YAML as written). Found and read as element
 * data sources read blocks (readSource): language in any case, YAML forgiving what Fantasy Statblocks
 * accepts. Writing needs YAML that reads as written, except a top-level field on one line ("energy: 12"), which is
 * replaced as a line.
 */
import { parse, parseDocument, stringify } from "yaml";
import { firstBlockOf } from "../vault/markdown";
import { parseLoose } from "../vault/looseYaml";

/** The first ```lang block (any case). */
const blockOf = (md: string, lang: string) => firstBlockOf(md, [lang.trim() || "statblock"]);

/** The block's YAML: its fields, or a list ({} when empty; null without the block, or when its YAML can't be read). */
export function readStatblock(md: string, lang = "statblock"): Record<string, unknown> | unknown[] | null {
  const at = blockOf(md, lang);
  if (!at) return null;
  const v = parseLoose(md.slice(at.bodyStart, at.bodyEnd), parse);
  if (v === undefined) return null;
  return v && typeof v === "object" ? (v as Record<string, unknown> | unknown[]) : {};
}

/** The body with `key: value` replaced (or added at the end); null when the value or the key's present one isn't one line. */
function lineSet(body: string, key: string, value: unknown): string | null {
  if (value !== null && typeof value === "object") return null;
  const text = stringify(value ?? null).trim();
  if (text.includes("\n") || !/^[\p{L}\p{N}_ -]+$/u.test(key)) return null;
  const lines = body.split("\n");
  const i = lines.findIndex((l) => l.startsWith(key + ":") && /^\s*$|^\s/.test(l.slice(key.length + 1)));
  if (i < 0) {
    let end = lines.length;
    while (end > 0 && lines[end - 1].trim() === "") end--;
    lines.splice(end, 0, `${key}: ${text}`);
    return lines.join("\n");
  }
  // (a value going on over the next lines is not replaced)
  if (i + 1 < lines.length && /^\s+\S|^-\s/.test(lines[i + 1]) && lines[i].slice(key.length + 1).trim() === "") return null;
  lines[i] = `${key}: ${text}`;
  return lines.join("\n");
}

/** `md` with one field of the block changed (keys as from pathKeys: "stats[1]" → ["stats", 1]). */
export function writeStatblock(md: string, keys: (string | number)[], value: unknown, lang = "statblock"): string {
  const at = blockOf(md, lang);
  if (!at) throw new Error(`This tab has no ${lang} block.`);
  const doc = parseDocument(md.slice(at.bodyStart, at.bodyEnd));
  if (doc.errors.length) {
    // (YAML only Fantasy Statblocks reads, "magic: [0, -, 16]": a plain field is still written, as a line)
    const line = keys.length === 1 && typeof keys[0] === "string" ? lineSet(md.slice(at.bodyStart, at.bodyEnd), keys[0], value) : null;
    if (line === null) throw new Error(`The ${lang} block's YAML can't be read.`);
    return md.slice(0, at.bodyStart) + line + md.slice(at.bodyEnd);
  }
  doc.setIn(keys, value);
  let yaml = doc.toString({ lineWidth: 0 });
  if (!yaml.endsWith("\n")) yaml += "\n";
  return md.slice(0, at.bodyStart) + yaml + md.slice(at.bodyEnd);
}
