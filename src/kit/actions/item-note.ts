/**
 * Action "item-note": the note of an item, rendered for the phone's item sheet (null: it has none).
 * Args: { key, ref } of an inventory line. An item written as a data block shows only that block.
 */
import { catalog, itemSheetPath } from "../lib/game";
import { itemBlock } from "../lib/equip";

export async function run(args: { key?: string; ref?: string }) {
  const cat = await catalog();
  const path = itemSheetPath(cat, { ref: args.ref, name: args.key });
  if (!path) return null;
  const info = args.key ? cat.lookup(args.key) : undefined;
  if (info?.block && info.notePath === path) {
    const text = await hub.read(path);
    const own = itemBlock(text, info.block);
    if (own) return hub.render({ markdown: text.slice(own.block.start, own.block.end), sourcePath: path });
  }
  return hub.render({ path });
}
