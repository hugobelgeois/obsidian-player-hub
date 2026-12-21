/**
 * Action "container-view": what the "Inventory, bank and stash block" part shows in the vault (an
 * `inventory`, `bank` or `stash` code block): the purse, the capacity, the items with their type,
 * value and capacity, by category tab. Args: { block: { lang, note, source } } (the part's block).
 */
import { capacityOf, catalog, categoryTabs, hasMoney, itemSheetPath, loadLinks, parseBlock, rules } from "../lib/game";
import { containerView, decorate } from "../lib/views";
import { OTHER_TAB } from "../lib/categories";
import { entryKey, unitCapacity } from "../lib/items";
import type { BlockKind } from "../lib/blocks";

interface BlockArgs {
  block?: { lang: string; note: string; source: string };
}

export async function run(args: BlockArgs) {
  const b = args.block;
  if (!b) throw hub.error("This part draws inventory, bank and stash code blocks in notes.");
  const r = rules();
  const cat = await catalog();
  const c = parseBlock(b.lang as BlockKind, b.source);
  await loadLinks(c.items);
  const v = containerView(cat, { kind: c.kind, path: b.note }, c);
  await decorate(v.items, c.items, b.note).catch(() => undefined);
  const max = capacityOf(c, cat);
  const cap = (used: number, all: number) => `${used}${all !== used ? ` (${all})` : ""} ${r.capacity.unit}`;
  const tabs = categoryTabs();
  return {
    title: c.kind === "stash" ? (c.name ?? "Stash") : c.kind === "bank" ? "Bank" : "Inventory",
    kind: c.kind,
    money: hasMoney(),
    purse: v.purse,
    capacity: r.capacity.mode !== "none",
    unit: r.capacity.unit,
    used: v.used,
    max,
    full: max !== null && v.used > max,
    capText: max === null ? null : `${v.used}${v.usedAll !== v.used ? ` (${v.usedAll})` : ""} / ${max} ${r.capacity.unit}`,
    access: c.kind === "stash" ? (c.access === "all" || !c.access ? "everyone" : c.access.join(", ")) : null,
    categoryTabs: tabs.length ? [...new Set([...tabs.map((t) => t.name.trim()), OTHER_TAB])] : [],
    tabCap: Object.fromEntries(Object.entries(v.tabCap).map(([t, x]) => [t, cap(x.used, x.all)])),
    allCap: cap(v.used, v.usedAll),
    items: v.items.map((it, i) => {
      const e = c.items[i];
      const info = cat.lookup(entryKey(e));
      const sheet = itemSheetPath(cat, e);
      const lineCap = Math.round(unitCapacity(r, e, info) * e.qty * 100) / 100;
      return {
        ...it,
        // Its name, as a link to its note when it has one.
        link: sheet ? `[[${sheet}|${it.name}]]` : it.name,
        known: !!info || e.price !== undefined,
        cap: r.capacity.mode === "none" ? null : String(lineCap),
        // Equipped items don't count (equippedFree).
        free: !!e.equipped && r.capacity.equippedFree,
      };
    }),
  };
}
