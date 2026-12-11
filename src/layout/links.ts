/**
 * [[links]] in code block data (elements' data sources): a value that is only a link to a note
 * holding a code block becomes that block's fields, with `$link` (the link as written, which is
 * what it shows as). The block: the one under the link's #heading, else the one whose `name` is the
 * #part, else the note's first. Followed once: the linked block's own links stay text.
 */
import { findBlocks, findHeadingSection, normHeading } from "../vault/markdown";

const ONLY_LINK = /^\s*!?\[\[([^\]]+)\]\]\s*$/;
const DEPTH = 5;

/** The link of a value that is only a link ("[[Sword]]"), else null. */
function linkOf(v: unknown): string | null {
  return typeof v === "string" && ONLY_LINK.test(v) ? v.trim() : null;
}

/** The links (values that are only a link) in some data. */
export function linksIn(v: unknown, out = new Set<string>(), depth = 0): Set<string> {
  const l = linkOf(v);
  if (l) out.add(l);
  else if (v && typeof v === "object" && depth < DEPTH) for (const x of Object.values(v)) linksIn(x, out, depth + 1);
  return out;
}

/** The data with each link that has data (`got`, by link) replaced by `{ $link, ...its fields }`. */
export function withLinks(v: unknown, got: Record<string, unknown>, depth = 0): unknown {
  const l = linkOf(v);
  if (l) {
    const d = got[l];
    return d && typeof d === "object" && !Array.isArray(d) ? { ...(d as object), $link: l } : v;
  }
  if (!v || typeof v !== "object" || depth >= DEPTH) return v;
  if (Array.isArray(v)) return v.map((x) => withLinks(x, got, depth + 1));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withLinks(x, got, depth + 1)]));
}

/** A link without its brackets ("![[Maps/Town.png|200]]" → "Maps/Town.png|200"); other text as it is (trimmed). */
export function unwrapLink(link: string): string {
  return link.trim().replace(/^!?\[\[|\]\]$/g, "").trim();
}

/** What a link points to, without brackets, alias or quotes ("[[\"Items/Rope#A\"|rope]]" → "Items/Rope#A"). */
export function linkPath(link: string): string {
  return unwrapLink(link).split("|")[0].trim().replace(/^["']+|["']+$/g, "");
}

/** What a link shows: its alias, else the last name of its path (after its #part, if any). */
export function linkLabel(link: string): string {
  const alias = unwrapLink(link).split("|")[1]?.trim();
  if (alias) return alias;
  const bare = linkPath(link);
  return (bare.split("#").pop() || bare).split("/").pop() || bare;
}

/** A link's note and #part ("Equipment/Dara#Dague" → ["Equipment/Dara", "Dague"]). */
export function linkTarget(link: string): { file: string; part: string } {
  const inner = linkPath(link);
  const at = inner.indexOf("#");
  return at < 0 ? { file: inner.trim(), part: "" } : { file: inner.slice(0, at).trim(), part: inner.slice(at + 1).replace(/^\^/, "").trim() };
}

/** The YAML text of the block a link's #part names in a note's text (null: none). */
export function linkedBlock(text: string, part: string, parse: (yaml: string) => unknown): unknown {
  if (part) {
    const sec = findHeadingSection(text, [part]);
    if (sec) {
      const b = findBlocks(text.slice(sec.start, sec.end))[0];
      if (b) return parse(b.body) ?? null;
    }
    const want = normHeading(part);
    for (const b of findBlocks(text)) {
      const v = parse(b.body);
      if (v && typeof v === "object" && !Array.isArray(v) && normHeading(String((v as Record<string, unknown>).name ?? "")) === want) return v;
    }
    return null;
  }
  const b = findBlocks(text)[0];
  return b ? (parse(b.body) ?? null) : null;
}
