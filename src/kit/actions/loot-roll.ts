/**
 * Action "loot-roll": the DM rolls a loot table for every active player (the loot block's button);
 * the "loot-roll" menu shows the results, which the DM can edit or roll again before "Distribute"
 * hands them out (the "grant" action). Args: { note: path, source: the block's YAML }.
 */
import { parseYaml } from "obsidian";
import type { CharacterRef } from "../../scripts/api";
import { catalog, loadLinks, rules, stats } from "../lib/game";
import { parseLootTable, rollLoot, type LootResult } from "../lib/loot";
import type { StatValue } from "../lib/ruleset";
import { entryKey, entryName } from "../lib/items";
import { formatAmount, parseAmount } from "../lib/money";
import { dmCall } from "../lib/ui";

interface Row {
  character: CharacterRef;
  stats: Record<string, StatValue>;
  result: LootResult;
}

/** A drop as the menu shows it: coins as a text ("2 gp 5 sp"), an item as its quantity; `i`, `j`: its row and place. */
interface ShownDrop {
  i: number;
  j: number;
  kind: "coins" | "item" | "other";
  coins?: string;
  qty?: number;
  name?: string;
  missing?: boolean;
}

export async function run(args: { note?: string; source?: string; block?: { note: string; source: string } }, player: string | null) {
  if (player !== null) throw hub.error("Only the DM rolls loot.", 403);
  const note = args.note ?? args.block?.note;
  const source = args.source ?? args.block?.source;
  if (!note || source === undefined) throw hub.error("Which loot table?");
  const chars = hub.active();
  if (!chars.length) throw hub.error("No active players. Link a phone to a character in the DM view.");
  const r = rules();
  const t = parseLootTable(parseYaml(source) ?? {}, r);
  const roll = (s: Record<string, StatValue>) => rollLoot(t, r, s, Math.random);
  const rows: Row[] = [];
  for (const c of chars) {
    const s = await stats(c.path);
    rows.push({ character: c, stats: s, result: roll(s) });
  }

  // The menu's Input elements write into `input.rows[i].drops[j]` (coins, qty).
  const input: { rows: { i: number; name: string; line: string; drops: ShownDrop[] }[] } = { rows: [] };
  /** What was typed goes back into the results (an amount that can't be read stays as it was). */
  const sync = () =>
    input.rows.forEach((shown, i) =>
      shown.drops.forEach((d, j) => {
        const drop = rows[i]?.result.drops[j];
        if (!drop) return;
        if (drop.coins !== undefined && d.coins !== undefined) {
          try {
            drop.coins = Math.max(0, Math.round(parseAmount(r, String(d.coins))));
          } catch {
            /* kept */
          }
        } else if (drop.item && d.qty !== undefined) drop.item.qty = Math.max(0, Math.round(Number(d.qty) || 0));
      }),
    );
  const show = async () => {
    const cat = await catalog();
    await loadLinks(rows.flatMap((x) => x.result.drops.flatMap((d) => d.item ?? [])));
    input.rows = rows.map((row, i) => ({
      i,
      name: row.character.name,
      line: lineOf(row.result),
      drops: row.result.drops.map((d, j): ShownDrop => {
        if (d.coins !== undefined) return { i, j, kind: "coins", coins: formatAmount(r, d.coins) };
        if (!d.item) return { i, j, kind: "other" };
        const known = cat.lookup(entryKey(d.item));
        return { i, j, kind: "item", qty: d.item.qty, name: entryName(d.item, known), missing: !known };
      }),
    }));
    hub.menu("loot-roll", {
      source: hub.name(note),
      rows: input.rows,
      input,
      reroll: (i: number) => {
        sync();
        if (rows[i]) rows[i].result = roll(rows[i].stats);
        return show();
      },
      rerollAll: () => {
        for (const row of rows) row.result = roll(row.stats);
        return show();
      },
      remove: (i: number, j: number) => {
        sync();
        rows[i]?.result.drops.splice(j, 1);
        return show();
      },
      distribute: async () => {
        sync();
        const from = hub.name(note);
        for (const row of rows) if (row.result.drops.length) await dmCall("grant", { path: row.character.path, drops: row.result.drops, source: from });
        hub.notice("Loot distributed.");
      },
    });
  };
  await show();
  return null;
}

/** "Roll 14 + 2 = 16 · Chance 12 (+2) · 2 draw(s)". */
function lineOf(res: LootResult): string {
  const stat = res.stat ? (res.statValue !== undefined ? `${res.stat} ${res.statValue} (${res.modifier >= 0 ? "+" : ""}${res.modifier})` : `${res.stat}: not found`) : "no stat";
  return `Roll ${res.roll} + ${res.modifier} = ${res.total} · ${stat} · ${res.draws} draw(s)`;
}
