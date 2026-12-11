/**
 * Action "inventory": everything the inventory parts of the phone show (the player's inventory,
 * equipment slots, and the bank, stashes and shops the DM opened).
 * Phone: `const data = await ctx.get("inventory")`. The DM may ask for a character: { player: path }.
 * Read through by an element reading an ```inventory block (Data from): the inventory's own fields
 * at the top (purse, used, max, items…) with the rest (equipment, unit, bank…), not under `me`.
 */
import { inventory } from "../lib/views";

export async function run(args: { player?: string; block?: { note: string } }, player: string | null) {
  const me = player ?? args.player ?? args.block?.note;
  if (!me) throw hub.error("Which character?");
  const v = await inventory(me);
  if (!args.block) return v;
  const { me: own, ...rest } = v;
  return { ...rest, ...own };
}
