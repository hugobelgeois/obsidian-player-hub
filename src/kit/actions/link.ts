/**
 * Action "link": what a tapped [[link]] shows on the phone (in a page, a table, a text…). An item of
 * the catalog opens as its sheet: its name and fields, and its page drawn by the "item-note" action
 * (loaded in the sheet). Anything else returns null, and the phone opens the note when the player
 * may see it.
 * Args: { link, from }. The link may be [[Note]], [[Note#Item]], or [[Note/Item]] (the item named
 * Item in the note Note, for notes holding several items); quotes around it are ignored.
 */
import { catalog } from "../lib/game";
import { entryKey } from "../lib/items";

export async function run(args: { link?: string; from?: string }) {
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
  for (const ref of refs) {
    const info = cat.lookup(entryKey({ ref, qty: 1 }));
    if (!info) continue;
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
