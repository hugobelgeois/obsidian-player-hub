/**
 * A YAML code block of a tab's text (```statblock by default, or any language: ```inventory…): its
 * fields, and writing one back (keeping the rest of the YAML as written). Found and read as element
 * data sources read blocks (readSource): language in any case, YAML forgiving what Fantasy Statblocks
 * accepts. Writing needs YAML that reads as written.
 */
import { parse, parseDocument } from "yaml";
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

/** `md` with one field of the block changed (keys as from pathKeys: "stats[1]" → ["stats", 1]). */
export function writeStatblock(md: string, keys: (string | number)[], value: unknown, lang = "statblock"): string {
  const at = blockOf(md, lang);
  if (!at) throw new Error(`This tab has no ${lang} block.`);
  const doc = parseDocument(md.slice(at.bodyStart, at.bodyEnd));
  if (doc.errors.length) throw new Error(`The ${lang} block's YAML can't be read.`);
  doc.setIn(keys, value);
  let yaml = doc.toString({ lineWidth: 0 });
  if (!yaml.endsWith("\n")) yaml += "\n";
  return md.slice(0, at.bodyStart) + yaml + md.slice(at.bodyEnd);
}
