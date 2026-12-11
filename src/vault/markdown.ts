/** Pure markdown text helpers (no Obsidian dependency, unit tested). */

export interface Section {
  /** Heading text without the hashes; "" for the part before the first heading. */
  heading: string;
  level: number;
  /** Offset of the heading line (or 0). */
  start: number;
  /** Offset just after the heading line. */
  bodyStart: number;
  /** Offset where the section ends (next heading of same or higher level, or EOF). */
  end: number;
}

interface Line {
  text: string;
  start: number;
  end: number;
  inFence: boolean;
}

/** An opening code fence: its mark (``` or ~~~, 3 or more) and the language after it. */
export const FENCE_OPEN = /^\s*(`{3,}|~{3,})\s*([^\s`]*)/;

/** Whether a line closes a code block opened with `mark`: only that character, at least as many. */
export function closesFence(line: string, mark: string): boolean {
  const t = line.trim();
  return t.length >= mark.length && t === mark[0].repeat(t.length);
}

/** A code block of `lang` as text, with a fence longer than any run of backticks in its body. */
export function fenced(lang: string, body: string): string {
  const fence = "`".repeat(Math.max(3, ...[...body.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)));
  return `${fence}${lang}\n${body}\n${fence}`;
}

function lines(text: string): Line[] {
  const out: Line[] = [];
  let pos = 0;
  let fence: string | null = null;
  for (const raw of text.split("\n")) {
    const start = pos;
    const end = pos + raw.length + 1;
    pos = end;
    let inFence = fence !== null;
    if (fence === null) {
      const m = FENCE_OPEN.exec(raw);
      if (m) {
        fence = m[1];
        inFence = true;
      }
    } else if (closesFence(raw, fence)) fence = null;
    out.push({ text: raw, start, end: Math.min(end, text.length), inFence });
  }
  return out;
}

/** Skips YAML frontmatter at the top of the file. */
export function frontmatterEnd(text: string): number {
  if (!text.startsWith("---")) return 0;
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  return m ? m[0].length : 0;
}

/**
 * Splits a note into sections at headings of `level` or higher (default: ##).
 * The first section (heading "") is everything before the first such heading, frontmatter excluded.
 */
export function splitSections(text: string, level = 2): Section[] {
  const fm = frontmatterEnd(text);
  const out: Section[] = [{ heading: "", level: 0, start: fm, bodyStart: fm, end: text.length }];
  for (const h of headings(text)) {
    if (h.level > level) continue;
    out[out.length - 1].end = h.start;
    out.push({ heading: h.text, level: h.level, start: h.start, bodyStart: h.bodyStart, end: text.length });
  }
  return out;
}

export function normHeading(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
}

/** Finds the first section matching any of the headings (accent and case insensitive). */
export function findSection(text: string, headings: string[], level = 2): Section | undefined {
  const sections = splitSections(text, level);
  for (const h of headings) {
    const want = normHeading(h);
    const s = want === "" ? sections[0] : sections.find((x) => x.level > 0 && normHeading(x.heading) === want);
    if (s) return s;
  }
  return undefined;
}

export interface FencedBlock {
  lang: string;
  /** Offset of the opening fence line. */
  start: number;
  /** Offset just after the closing fence line. */
  end: number;
  bodyStart: number;
  bodyEnd: number;
  body: string;
}

/** All fenced code blocks with the given language (all blocks when lang is undefined). */
export function findBlocks(text: string, lang?: string): FencedBlock[] {
  // One pass over the lines, keeping offsets as it goes (it runs on every note the index reads).
  const out: FencedBlock[] = [];
  const ls = text.split("\n");
  /** Offset of line `i`. */
  let pos = 0;
  for (let i = 0; i < ls.length; i++) {
    const start = pos;
    pos += ls[i].length + 1;
    const m = FENCE_OPEN.exec(ls[i]);
    if (!m) continue;
    const [, fence, blockLang] = m;
    const bodyStart = Math.min(pos, text.length);
    let j = i + 1;
    // (`pos` follows `j`: the offset of line j)
    while (j < ls.length && !closesFence(ls[j], fence)) pos += ls[j++].length + 1;
    const closed = j < ls.length;
    const bodyEnd = closed ? pos : text.length;
    if (closed) pos += ls[j].length + 1;
    if (lang === undefined || blockLang === lang) {
      out.push({ lang: blockLang, start, end: Math.min(pos, text.length), bodyStart, bodyEnd, body: text.slice(bodyStart, bodyEnd).replace(/\r?\n$/, "") });
    }
    i = j;
  }
  return out;
}

/** The first code block of any of these languages, in any case ("Inventory" finds ```inventory). */
export function firstBlockOf(text: string, langs: string[]): FencedBlock | undefined {
  const want = langs.map((l) => l.trim().toLowerCase()).filter(Boolean);
  return want.length ? findBlocks(text).find((b) => want.includes(b.lang.toLowerCase())) : undefined;
}

/** Replaces the body of a block, keeping its fences. */
export function replaceBlockBody(text: string, block: FencedBlock, body: string): string {
  const b = body.endsWith("\n") ? body : body + "\n";
  return text.slice(0, block.bodyStart) + b + text.slice(block.bodyEnd);
}

/**
 * Writes a block of `lang`: replaces the first one found (inside the section if given),
 * or inserts a new one at the start of the section, or appends a new section at the end.
 */
export function upsertBlock(text: string, lang: string, body: string, headings: string[], newHeading?: string): string {
  const section = findAnySection(text, headings);
  const all = findBlocks(text, lang);
  const existing = section ? all.find((b) => b.start >= section.bodyStart && b.start < section.end) : all[0];
  if (existing) return replaceBlockBody(text, existing, body);
  const block = fenced(lang, body.replace(/\n$/, "")) + "\n";
  if (section && section.level > 0) {
    return text.slice(0, section.bodyStart) + block + text.slice(section.bodyStart);
  }
  const heading = newHeading ?? headings.find((h) => h) ?? lang;
  const sep = text.length === 0 || text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return text + sep + `## ${heading}\n` + block;
}

/** The section of the first of these headings found: at the tab level (##) first, else at any level. */
export function findAnySection(text: string, headings: string[]): Section | undefined {
  return headings.length ? (findSection(text, headings) ?? findHeadingSection(text, headings)) : undefined;
}

/** A parsed markdown table: header cells and rows keyed by header. */
export interface MdTable {
  headers: string[];
  rows: Record<string, string>[];
  /** Each row's cells, in order (as many as the line has). */
  cells: string[][];
  start: number;
}

/** The cells of a table line, trimmed: split on pipes that are not escaped (`\|`) nor inside [[...]]. */
export function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  // split on unescaped pipes that are not inside [[...]]
  const cells: string[] = [];
  let cur = "";
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
      continue;
    }
    if (c === "[" && s[i + 1] === "[") depth++;
    if (c === "]" && s[i + 1] === "]") depth = Math.max(0, depth - 1);
    if (c === "|" && depth === 0) {
      cells.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/** A table's separator line ("| --- | :-: |"): dashes, colons and at least one pipe. Tables (data) and pieces find tables with it. */
export function isTableSep(line: string): boolean {
  return line.includes("|") && TABLE_SEP.test(line);
}

/** A line of a table's body: a pipe, and not blank. */
export const isTableRow = (line: string) => line.includes("|") && line.trim() !== "";

/** All pipe tables in the text (outside code fences). */
export function parseTables(text: string): MdTable[] {
  const out: MdTable[] = [];
  const ls = lines(text);
  for (let i = 0; i + 1 < ls.length; i++) {
    if (ls[i].inFence) continue;
    const head = ls[i].text;
    const sep = ls[i + 1].text;
    if (!head.includes("|") || !isTableSep(sep)) continue;
    const headers = splitRow(head);
    const rows: Record<string, string>[] = [];
    const cells: string[][] = [];
    let j = i + 2;
    while (j < ls.length && isTableRow(ls[j].text) && !ls[j].inFence) {
      const line = splitRow(ls[j].text);
      const row: Record<string, string> = {};
      headers.forEach((h, k) => (row[h] = line[k] ?? ""));
      rows.push(row);
      cells.push(line);
      j++;
    }
    out.push({ headers, rows, cells, start: ls[i].start });
    i = j - 1;
  }
  return out;
}

// ---------- headings at any level ----------

export interface Heading {
  text: string;
  level: number;
  start: number;
  bodyStart: number;
}

/** Every heading outside code fences and frontmatter. */
export function headings(text: string): Heading[] {
  const fm = frontmatterEnd(text);
  const out: Heading[] = [];
  for (const l of lines(text)) {
    if (l.start < fm || l.inFence) continue;
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l.text.replace(/\r$/, ""));
    if (m) out.push({ text: m[2], level: m[1].length, start: l.start, bodyStart: l.end });
  }
  return out;
}

/** Section of a heading: from its line to the next heading of the same or a higher level. */
function sectionOf(text: string, all: Heading[], h: Heading): Section {
  let next: Heading | undefined;
  for (let i = all.indexOf(h) + 1; i < all.length && !next; i++) if (all[i].level <= h.level) next = all[i];
  return { heading: h.text, level: h.level, start: h.start, bodyStart: h.bodyStart, end: next ? next.start : text.length };
}

/** Finds a heading by name at any level (accent and case insensitive), first alias wins. */
export function findHeadingSection(text: string, names: string[]): Section | undefined {
  const all = headings(text);
  for (const n of names) {
    const want = normHeading(n);
    if (want === "") continue;
    const h = all.find((x) => normHeading(x.text) === want);
    if (h) return sectionOf(text, all, h);
  }
  return undefined;
}
