/**
 * Action "item-remove": the DM removes a line of an inventory, bank, stash or merchant block (the
 * item's own note is not touched). Args: { block: { lang, note, source }, index, key }: the line's
 * position and catalog key.
 */
import { catalog, loadLinks } from "../lib/game";
import { blockArg, editLines, type BlockRef } from "../lib/block-lines";
import { saveShop, shopStates } from "../lib/shops";
import { entryKey, entryName, type StackEntry } from "../lib/items";
import { done } from "../lib/access";

export async function run(args: { block?: BlockRef; index?: number; key?: string }, player: string | null) {
  if (player !== null) throw hub.error("Only the DM can remove items.", 403);
  const block = blockArg(args.block);
  const index = Number(args.index);
  const key = String(args.key ?? "");
  const at = (e: StackEntry | undefined) => !!e && entryKey(e) === key;
  let line: StackEntry | undefined;
  // An open shop shows its session stock: its lines may not be those of the note.
  const state = block.lang === "merchant" ? shopStates()[block.note] : undefined;
  if (state) {
    const stock = state.stock as unknown as StackEntry[];
    if (!at(stock[index])) throw hub.error("The shop changed, please retry.", 409);
    line = stock[index];
  }
  await editLines(block, (lines) => {
    const i = at(lines[index]) ? index : state ? lines.findIndex(at) : -1;
    if (i < 0) {
      if (state) return lines;
      throw hub.error("The block changed, please retry.", 409);
    }
    line ??= lines[i];
    return lines.filter((_, j) => j !== i);
  });
  if (state) {
    await saveShop(block.note, { ...state, stock: state.stock.filter((_, j) => j !== index) });
    hub.refresh();
  }
  const cat = await catalog();
  await loadLinks([line!]);
  return done(player, `removed ${line!.qty} × ${entryName(line!, cat.lookup(key))} from ${hub.name(block.note)} (${block.lang})`);
}
