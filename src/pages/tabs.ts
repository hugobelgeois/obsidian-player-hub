/** How a page note splits into tabs, following its template's rules. Pure: unit tested. */
import { frontmatterEnd, headings, normHeading } from "../vault/markdown";
import type { PageTemplate, TabLayout, TabRule } from "../settings";

/** A rule's layout, when it has parts (an empty layout: the tab shows its text as in the vault). */
export const layoutOf = (rule: TabRule | undefined): TabLayout | undefined => (rule?.layout?.parts?.length ? rule.layout : undefined);

export interface TabPlan {
  /** "intro" for the top of the note, else `h:<title>` (with `#2`... for repeated titles). */
  id: string;
  /** What players see. */
  title: string;
  /** The heading text as written ("" for the top of the note). */
  heading: string;
  /** The tab's layout; without one, the tab shows its text as in the vault. */
  layout?: TabLayout;
  rule?: TabRule;
  /** Offsets of the tab's own body (after its heading line). Saved by script tabs. */
  bodyStart: number;
  bodyEnd: number;
  /** Text ranges shown in the tab: its body, then the titles shown inside it (with their heading). */
  ranges: [number, number][];
}

/** Plain text of a heading: links and formatting removed. */
export function headingText(h: string): string {
  return h
    .replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]+)\]\]/g, (_, t: string) => t.split("/").pop()!.split("#")[0])
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~=]/g, "")
    .trim();
}

/** The first rule matching a title ("" = top of the note). `match` may be a /regex/. */
export function matchRule(rules: TabRule[], title: string): TabRule | undefined {
  const want = normHeading(title);
  return rules.find((r) => {
    const m = r.match.trim();
    if (m.length > 2 && m.startsWith("/") && m.lastIndexOf("/") > 0) {
      if (title === "") return false;
      try {
        const end = m.lastIndexOf("/");
        return new RegExp(m.slice(1, end), m.slice(end + 1) || "i").test(title);
      } catch {
        return false;
      }
    }
    return normHeading(m) === want;
  });
}

/**
 * The tabs of a note: the top of the note, then each title at the template's tab level. Every title
 * is a tab unless a rule hides it; a rule's layout says what the tab shows.
 */
export function planTabs(text: string, t: Pick<PageTemplate, "rules" | "tabLevel">, noteTitle: string): TabPlan[] {
  const fm = frontmatterEnd(text);
  const level = t.tabLevel || 2;
  const marks = headings(text).filter((h) => h.level === level);
  const segments = [
    { heading: "", start: fm, bodyStart: fm, end: marks[0]?.start ?? text.length },
    ...marks.map((h, i) => ({ heading: h.text, start: h.start, bodyStart: h.bodyStart, end: marks[i + 1]?.start ?? text.length })),
  ];
  const tabs: TabPlan[] = [];
  const seen = new Map<string, number>();
  for (const seg of segments) {
    const plain = headingText(seg.heading);
    const rule = matchRule(t.rules, plain);
    const intro = seg.heading === "";
    if (rule?.display === "hidden") continue;
    const layout = layoutOf(rule);
    // An empty top of the note is no tab, unless a rule gives it a layout.
    if (intro && !text.slice(seg.bodyStart, seg.end).trim() && !layout) continue;
    const base = intro ? "intro" : `h:${plain}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    tabs.push({
      id: n > 1 ? `${base}#${n}` : base,
      title: intro ? noteTitle : plain,
      heading: seg.heading,
      layout,
      rule,
      bodyStart: seg.bodyStart,
      bodyEnd: seg.end,
      ranges: [[seg.bodyStart, seg.end]],
    });
  }
  return tabs;
}

/** The markdown a tab shows. */
export function tabMarkdown(text: string, tab: TabPlan): string {
  return tab.ranges.map(([a, b]) => text.slice(a, b)).join("");
}

/** Every title at the tab level in these notes, with how many notes have it (for the settings). */
export function titlesIn(texts: string[], level: number): { title: string; count: number }[] {
  const out = new Map<string, { title: string; count: number }>();
  for (const text of texts) {
    const here = new Set(headings(text).filter((h) => h.level === level).map((h) => headingText(h.text)));
    for (const title of here) {
      const e = out.get(title) ?? { title, count: 0 };
      e.count++;
      out.set(title, e);
    }
  }
  return [...out.values()];
}
