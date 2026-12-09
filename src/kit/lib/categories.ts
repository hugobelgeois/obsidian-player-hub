/** A tab of the inventory lists: the items whose category is one of `categories`. */
export interface CategoryTab {
  name: string;
  /** Comma-separated categories (case and accent insensitive). */
  categories: string;
}

/** Tab name for items no tab matches. */
export const OTHER_TAB = "Other";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** The tab an item's category belongs to: the first tab listing it, else OTHER_TAB. */
export function categoryTab(tabs: CategoryTab[], category: string | undefined): string {
  if (category) {
    const c = norm(category);
    for (const t of tabs) if (t.name.trim() && t.categories.split(",").some((x) => x.trim() && norm(x) === c)) return t.name.trim();
  }
  return OTHER_TAB;
}

/** Tabs to show for these items' tabs: the configured ones in order that hold an item, then OTHER_TAB. Empty when only one would show. */
export function shownTabs(tabs: CategoryTab[], itemTabs: string[]): string[] {
  const used = new Set(itemTabs);
  const out = tabs.map((t) => t.name.trim()).filter((n, i, a) => n && used.has(n) && a.indexOf(n) === i);
  if (used.has(OTHER_TAB) && !out.includes(OTHER_TAB)) out.push(OTHER_TAB);
  return out.length > 1 || (out.length === 1 && out[0] !== OTHER_TAB) ? out : [];
}
