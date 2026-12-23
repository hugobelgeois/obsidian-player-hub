/**
 * The pieces of a tab's text that a Note text element can show on its own: tables, code blocks,
 * math blocks, callouts, footnotes and horizontal rules. A piece is named by its kind and its
 * number among the pieces of that kind ("table:1" is the first table), so the same element shows
 * the matching piece of every note.
 */
import { FENCE_OPEN, closesFence, headings, isTableRow, isTableSep, parseTables } from "./markdown";

export type PieceKind = "table" | "code" | "math" | "callout" | "footnote" | "hr";

export const PIECE_KINDS: Record<PieceKind, { name: string; icon: string }> = {
  table: { name: "Table", icon: "table" },
  code: { name: "Code block", icon: "code" },
  math: { name: "Math block", icon: "sigma" },
  callout: { name: "Callout", icon: "quote" },
  footnote: { name: "Footnote", icon: "footprints" },
  hr: { name: "Horizontal rule", icon: "minus" },
};

export interface Piece {
  kind: PieceKind;
  /** 1 for the first piece of its kind. */
  index: number;
  /** "table:1" */
  ref: string;
  /** Code blocks: their language. */
  lang?: string;
  /** A short text to recognise it. */
  label: string;
  /** Its markdown, as shown on its own. */
  markdown: string;
}

const short = (s: string, n = 40) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** Every piece of `md`, in order. */
export function tabPieces(md: string): Piece[] {
  const lines = md.split("\n");
  const out: Piece[] = [];
  const count: Partial<Record<PieceKind, number>> = {};
  const add = (kind: PieceKind, from: number, to: number, label: string, extra: Partial<Piece> = {}, markdown?: string) => {
    const index = (count[kind] = (count[kind] ?? 0) + 1);
    out.push({ kind, index, ref: `${kind}:${index}`, label, markdown: markdown ?? lines.slice(from, to + 1).join("\n"), ...extra });
  };
  const blank = (i: number) => i < 0 || i >= lines.length || !lines[i].trim();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Code block (fenced).
    const fence = FENCE_OPEN.exec(line);
    if (fence) {
      const mark = fence[1];
      let j = i + 1;
      while (j < lines.length && !closesFence(lines[j], mark)) j++;
      const lang = fence[2];
      const first = lines.slice(i + 1, j).find((l) => l.trim()) ?? "";
      add("code", i, Math.min(j, lines.length - 1), short(`${lang || "code"}${first ? ` · ${first}` : ""}`), { lang });
      i = j;
      continue;
    }
    // Math block.
    if (/^\s*\$\$/.test(line)) {
      const rest = line.trim().slice(2);
      let j = i;
      if (!rest.includes("$$")) {
        j = i + 1;
        while (j < lines.length && !lines[j].includes("$$")) j++;
      }
      const body = lines.slice(i, j + 1).join(" ").replace(/\$\$/g, "");
      add("math", i, Math.min(j, lines.length - 1), short(body) || "$$");
      i = j;
      continue;
    }
    // Callout.
    const callout = /^\s*>\s*\[!([\w-]+)\][+-]?\s*(.*)$/.exec(line);
    if (callout) {
      let j = i;
      while (j + 1 < lines.length && /^\s*>/.test(lines[j + 1])) j++;
      add("callout", i, j, short(`${callout[1]}${callout[2] ? ` · ${callout[2]}` : ""}`));
      i = j;
      continue;
    }
    // Table: a header line, then its separator line.
    if (line.includes("|") && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      let j = i + 1;
      while (j + 1 < lines.length && isTableRow(lines[j + 1])) j++;
      const cells = line
        .split("|")
        .map((c) => c.trim())
        .filter(Boolean);
      add("table", i, j, short(cells.join(", ")) || "Table");
      i = j;
      continue;
    }
    // Footnote: its definition and the indented lines under it; shown as its text.
    const note = /^\[\^([^\]]+)\]:\s?(.*)$/.exec(line);
    if (note) {
      let j = i;
      while (j + 1 < lines.length && /^( {2,}|\t)\S/.test(lines[j + 1])) j++;
      const text = [note[2], ...lines.slice(i + 1, j + 1).map((l) => l.trim())].join("\n");
      add("footnote", i, j, short(`[^${note[1]}] ${note[2]}`), {}, `**[${note[1]}]** ${text}`);
      i = j;
      continue;
    }
    // Horizontal rule (`---` right under text is a heading underline instead).
    if (/^\s{0,3}([-*_])(\s*\1){2,}\s*$/.test(line) && (blank(i - 1) || line.trim()[0] !== "-")) {
      add("hr", i, i, "—");
      continue;
    }
  }
  return out;
}

/** A markdown table as data: its headers, and its rows as objects keyed by header. */
export interface TableData {
  headers: string[];
  rows: Record<string, string>[];
}

/** A cell's markdown as text: no emphasis marks, web links as their text; [[links]] stay (tappable on the phone). */
function plain(s: string): string {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/`([^`]*)`/g, "$1");
}

/** The markdown tables of `md`, in order (`tables[0]` in expressions is the first), cells as text. */
export function tabTables(md: string): TableData[] {
  return parseTables(md).map((t) => {
    const headers = t.headers.map(plain);
    return { headers, rows: t.cells.map((row) => Object.fromEntries(row.map((c, i) => [headers[i] || `Column ${i + 1}`, plain(c)]))) };
  });
}

/** A table of a note with the heading it is under (the nearest one above it). */
export interface NoteTable extends TableData {
  heading?: string;
}

/** The markdown tables of a note, each with the heading above it. */
export function noteTables(md: string): NoteTable[] {
  const found = parseTables(md);
  if (!found.length) return [];
  const hs = headings(md);
  const plainTables = tabTables(md);
  let h = -1;
  return found.map((t, i) => {
    while (h + 1 < hs.length && hs[h + 1].start < t.start) h++;
    return { ...plainTables[i], heading: h >= 0 ? hs[h].text : undefined };
  });
}

/** The table a reference names: the first under its heading (any case), else the one at its position (1 for the first); read sideways with `flip`. */
export function findTable(md: string, ref: { table?: number; heading?: string; flip?: boolean }): NoteTable | undefined {
  const all = noteTables(md);
  const name = ref.heading?.trim().toLowerCase();
  const t = (name ? all.find((x) => x.heading?.trim().toLowerCase() === name) : undefined) ?? all[Math.max(1, ref.table ?? 1) - 1];
  return t && ref.flip ? { ...flipTable(t), heading: t.heading } : t;
}

/**
 * A table read sideways: each column after the first is an entry, its header under the first
 * header's name ("Name" when empty), its cells keyed by the first cell of their row.
 * | | Camp | Wild |  /  | Effect | +1 | -1 |  →  { Name: "Camp", Effect: "+1" }, { Name: "Wild", Effect: "-1" }
 */
export function flipTable(t: TableData): TableData {
  const first = t.headers[0]?.trim() || "Name";
  const cells = t.rows.map((r) => Object.values(r));
  const names = cells.map((c, i) => c[0]?.trim() || `Row ${i + 1}`);
  const rows = t.headers.slice(1).map((h, j) => {
    const row: Record<string, string> = { [first]: h };
    names.forEach((n, i) => (row[n] = cells[i][j + 1] ?? ""));
    return row;
  });
  return { headers: [first, ...names], rows };
}

/** The cells of a column, without empty ones and repeats ([[links]] shown as their text). */
export function columnValues(t: TableData | undefined, column: string | undefined): string[] {
  if (!t || !column) return [];
  const out = new Set<string>();
  for (const r of t.rows) {
    const v = (r[column] ?? "").replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2").trim();
    if (v) out.add(v);
  }
  return [...out];
}
