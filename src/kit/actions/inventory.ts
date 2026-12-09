/**
 * Action "inventory": everything the inventory parts of the phone show (the player's inventory,
 * equipment slots, and the bank, stashes and shops the DM opened).
 * Phone: `const data = await ctx.get("inventory")`. The DM may ask for a character: { player: path }.
 */
import { inventory } from "../lib/views";

export async function run(args: { player?: string }, player: string | null) {
  const me = player ?? args.player;
  if (!me) throw hub.error("Which character?");
  return inventory(me);
}
