/**
 * Action "link": what a tapped [[link]] shows on the phone (in a page, a table, a text…). An item of
 * the catalog opens as its sheet: its name and fields, and its page drawn by the "item-note" action
 * (loaded in the sheet). Anything else returns null, and the phone opens the note when the player
 * may see it. Items of the object folder open for everyone; those of other notes only when a player
 * has them (inventory, bank) or sees them in an open stash or shop.
 * Args: { link, from }. The link may be [[Note]], [[Note#Item]], or [[Note/Item]] (the item named
 * Item in the note Note, for notes holding several items); quotes around it are ignored.
 */
import { OBJECT_FOLDER } from "../lib/config";
import { catalog, inFolder, loadLinks, openMerchants, openStashes, readContainer, stashAllows } from "../lib/game";
import { shop } from "../lib/shops";
import { entryKey, type StackEntry } from "../lib/items";

/** The lines this player can see: their own, and those of the open stashes and shops. */
async function seen(player: string): Promise<Set<string>> {
  const lines: StackEntry[] = [];
  const add = async (get: () => Promise<StackEntry[]>) => {
    try {
      lines.push(...(await get()));
    } catch {
      /* note gone, or its block can't be read */
    }
  };
  await add(async () => (await readContainer(player, "inventory")).items);
  await add(async () => (await readContainer(player, "bank")).items);
  for (const path of openStashes())
    await add(async () => {
      const c = await readContainer(path, "stash");
      return stashAllows(c, player) ? c.items : [];
    });
  for (const path of openMerchants()) await add(async () => (await shop(path)).stock);
  return new Set(lines.map(entryKey));
}

export async function run(args: { link?: string; from?: string }, player: string | null) {
  const target = String(args.link ?? "")
    .trim()
    .replace(/^!?\[\[|\]\]$/g, "")
    .split("|")[0]
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
  if (!target) return null;
  const cat = await catalog();
  const refs = [`[[${target}]]`];
  // Note/Item: the item Item in the note Note, when no note has that path.
  const m = /^(.+)\/([^/#]+)$/.exec(target);
  if (m && !hub.resolve(target, args.from ?? "")) refs.unshift(`[[${m[1]}#${m[2]}]]`);
  await loadLinks(refs.map((ref) => ({ ref })));
  for (const ref of refs) {
    const info = cat.lookup(entryKey({ ref, qty: 1 }));
    if (!info) continue;
    if (player !== null && info.notePath && !inFolder(info.notePath, OBJECT_FOLDER) && !(await seen(player)).has(entryKey({ ref, qty: 1 }))) continue;
    const fields: [string, unknown][] = [
      ["Category", info.category],
      ["Rarity", info.rarity],
      ...Object.entries(info.details ?? {}).filter(([k]) => k !== "Catalog"),
    ];
    const key = entryKey({ ref, qty: 1 });
    return { title: info.name, fields: fields.filter(([, v]) => v !== undefined && v !== ""), page: { action: "item-note", args: { key, ref } } };
  }
  return null;
}
