/**
 * Action "restock": the DM rolls a merchant's stock again from its note. Args: { note: path }
 * (the DM view's button on an open merchant, and the merchant block's button).
 */
import { restock } from "../lib/shops";

export async function run(args: { note?: string; merchant?: string }, player: string | null) {
  if (player !== null) throw hub.error("Only the DM can restock a shop.", 403);
  const path = args.note ?? args.merchant;
  if (!path) throw hub.error("Which merchant?");
  await restock(path);
  hub.refresh();
  return { message: `${hub.name(path)} restocked.` };
}
