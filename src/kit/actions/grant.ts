/**
 * Action "grant": the DM gives loot to a character. Args: { path, drops: LootDrop[], source }.
 * Used by the loot block's "Distribute".
 */
import { catalog, loadLinks, rules, writeContainer } from "../lib/game";
import { addItem, entryKey, entryName, type StackEntry } from "../lib/items";
import { adjustPurse, formatAmount } from "../lib/money";
import type { LootDrop } from "../lib/loot";
import type { ContainerBlock } from "../lib/blocks";
import { done } from "../lib/access";

export async function run(args: { path?: string; drops?: LootDrop[]; source?: string }, player: string | null) {
  if (player !== null) throw hub.error("Only the DM can hand out loot.", 403);
  if (!args.path) throw hub.error("Which character?");
  const r = rules();
  let coins = 0;
  const items: StackEntry[] = [];
  for (const d of args.drops ?? []) {
    if (d.coins) coins += d.coins;
    if (d.item && d.item.qty > 0) items.push(d.item);
  }
  await writeContainer(args.path, "inventory", (c) => {
    let next: ContainerBlock = { ...c };
    for (const it of items) next = { ...next, ...addItem(next, it) };
    if (coins) next.purse = adjustPurse(r, next.purse, coins);
    return next;
  });
  const cat = await catalog();
  await loadLinks(items);
  const parts = items.map((i) => `${i.qty} × ${entryName(i, cat.lookup(entryKey(i)))}`);
  if (coins) parts.push(formatAmount(r, coins));
  return done(player, `gave ${hub.name(args.path)} ${parts.join(", ") || "nothing"} (${args.source ?? "loot"})`);
}
