/** A tab of the inventory lists: the items whose category is one of `categories`. */
export interface CategoryTab {
  name: string;
  /** Comma-separated categories (case and accent insensitive). */
  categories: string;
}

/** Tab name for items no tab matches. */
export const OTHER_TAB = "Other";

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/** The tab an item's category belongs to: the first tab listing it, else the tab of this name, else OTHER_TAB. */
export function categoryTab(tabs: CategoryTab[], category: string | undefined): string {
  if (category) {
    const c = norm(category);
    for (const t of tabs) if (t.name.trim() && t.categories.split(",").some((x) => x.trim() && norm(x) === c)) return t.name.trim();
    const named = tabs.find((t) => t.name.trim() && norm(t.name) === c);
    if (named) return named.name.trim();
  }
  return OTHER_TAB;
}
