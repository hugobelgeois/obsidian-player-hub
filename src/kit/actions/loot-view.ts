/**
 * Action "loot-view": what the "Loot table block" part shows in the vault (a `loot` code block):
 * each entry's chance, quantity and threshold, and how many players are active.
 * Args: { block: { lang, note, source } }.
 */
import { parseYaml } from "obsidian";
import { catalog, itemSheetPath, loadLinks, rules } from "../lib/game";
import { parseLootTable } from "../lib/loot";
import { entryKey, entryName } from "../lib/items";

export async function run(args: { block?: { note: string; source: string } }) {
  const b = args.block;
  if (!b) throw hub.error("This part draws loot code blocks in notes.");
  const t = parseLootTable(parseYaml(b.source) ?? {}, rules());
  const cat = await catalog();
  await loadLinks(t.entries);
  const total = t.entries.reduce((a, e) => a + Math.max(0, e.weight), 0);
  return {
    draws: t.draws,
    stat: t.stat ?? null,
    active: hub.active().length,
    entries: t.entries.map((e) => {
      const name = e.name ?? entryName({ ref: e.ref, qty: 1 }, cat.lookup(entryKey({ ref: e.ref, name: e.name, qty: 1 })));
      const sheet = e.ref ? itemSheetPath(cat, { ref: e.ref }) : undefined;
      return {
        chance: total ? `${Math.round((e.weight / total) * 1000) / 10}%` : "-",
        name,
        link: sheet ? `[[${sheet}|${name}]]` : name,
        qty: e.qty,
        needs: e.threshold !== undefined ? `roll ≥ ${e.threshold}` : "",
      };
    }),
  };
}
