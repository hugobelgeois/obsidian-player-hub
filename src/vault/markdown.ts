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

function lines(text: string): Line[] {
  const out: Line[] = [];
  let pos = 0;
  let fence: string | null = null;
  for (const raw of text.split("\n")) {
    const start = pos;
    const end = pos + raw.length + 1;
    pos = end;
    const m = /^\s*(`{3,}|~{3,})/.exec(raw);
    let inFence = fence !== null;
    if (m) {
      if (fence === null) {
        fence = m[1];
        inFence = true;
      } else if (m[1][0] === fence[0] && m[1].length >= fence.length && raw.trim() === m[1]) {
        fence = null;
        inFence = true;
      }
    }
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
  for (const l of lines(text)) {
    if (l.start < fm || l.inFence) continue;
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l.text.replace(/\r$/, ""));
    if (!m || m[1].length > level) continue;
    out[out.length - 1].end = l.start;
    out.push({ heading: m[2], level: m[1].length, start: l.start, bodyStart: l.end, end: text.length });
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
  const out: FencedBlock[] = [];
  const ls = lines(text);
  for (let i = 0; i < ls.length; i++) {
    const m = /^(\s*)(`{3,}|~{3,})\s*([^\s`]*)/.exec(ls[i].text);
    if (!m) continue;
    const fence = m[2];
    const blockLang = m[3];
    let j = i + 1;
    while (j < ls.length) {
      const t = ls[j].text.replace(/\r$/, "").trim();
      if (t.startsWith(fence[0].repeat(fence.length)) && /^(`+|~+)$/.test(t) && t[0] === fence[0]) break;
      j++;
    }
    if (lang === undefined || blockLang === lang) {
      const bodyStart = ls[i].end;
      const bodyEnd = j < ls.length ? ls[j].start : text.length;
      out.push({
        lang: blockLang,
        start: ls[i].start,
        end: j < ls.length ? ls[j].end : text.length,
        bodyStart,
        bodyEnd,
        body: text.slice(bodyStart, bodyEnd).replace(/\r?\n$/, ""),
      });
    }
    i = j;
  }
  return out;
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
  const section = headings.length ? (findSection(text, headings) ?? findHeadingSection(text, headings)) : undefined;
  const scope = section ? findBlocks(text, lang).filter((b) => b.start >= section.bodyStart && b.start < section.end) : findBlocks(text, lang);
  const existing = scope[0] ?? (section ? undefined : findBlocks(text, lang)[0]);
  if (existing) return replaceBlockBody(text, existing, body);
  const fenced = "```" + lang + "\n" + (body.endsWith("\n") ? body : body + "\n") + "```\n";
  if (section && section.level > 0) {
    return text.slice(0, section.bodyStart) + fenced + text.slice(section.bodyStart);
  }
  const heading = newHeading ?? headings.find((h) => h) ?? lang;
  const sep = text.length === 0 || text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n";
  return text + sep + `## ${heading}\n` + fenced;
}

/** A parsed markdown table: header cells and rows keyed by header. */
export interface MdTable {
  headers: string[];
  rows: Record<string, string>[];
  start: number;
}

function splitRow(line: string): string[] {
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

/** All pipe tables in the text (outside code fences). */
export function parseTables(text: string): MdTable[] {
  const out: MdTable[] = [];
  const ls = lines(text);
  for (let i = 0; i + 1 < ls.length; i++) {
    if (ls[i].inFence) continue;
    const head = ls[i].text;
    const sep = ls[i + 1].text;
    if (!head.includes("|") || !/^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(sep) || !sep.includes("|")) continue;
    const headers = splitRow(head);
    const rows: Record<string, string>[] = [];
    let j = i + 2;
    while (j < ls.length && ls[j].text.includes("|") && ls[j].text.trim() !== "" && !ls[j].inFence) {
      const cells = splitRow(ls[j].text);
      const row: Record<string, string> = {};
      headers.forEach((h, k) => (row[h] = cells[k] ?? ""));
      rows.push(row);
      j++;
    }
    out.push({ headers, rows, start: ls[i].start });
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
  const next = all.find((x) => x.start > h.start && x.level <= h.level);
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

/**
 * The pages of a note: the part before the first `##` (heading "", level 0), then each `##` section.
 * A `#` title line at the very top is kept in the first part.
 */
export function pageSections(text: string): Section[] {
  return splitSections(text, 2).filter((s) => s.level === 0 || s.level === 2);
}

/**
 * Tabs of a page: the intro (text before the first sub-heading, heading "") and every
 * sub-heading at the highest level found inside the page (e.g. the `###` of a `##` page).
 */
export function subSections(text: string, page: Section): Section[] {
  const inside = headings(text).filter((h) => h.start >= page.bodyStart && h.start < page.end && h.level > page.level);
  if (!inside.length) return [{ ...page, heading: "", start: page.bodyStart }];
  const top = Math.min(...inside.map((h) => h.level));
  const kids = inside.filter((h) => h.level === top);
  const intro: Section = { heading: "", level: page.level, start: page.bodyStart, bodyStart: page.bodyStart, end: kids[0].start };
  const all = headings(text);
  return [intro, ...kids.map((h) => {
    const s = sectionOf(text, all, h);
    return { ...s, end: Math.min(s.end, page.end) };
  })];
}
