/**
 * Action "shop-open": the DM opens a merchant for the players (the town is opened too, and its
 * stock rolled) or closes it. Args: { note: path, open: boolean } (the merchant block's button).
 */
import { shop } from "../lib/shops";

export async function run(args: { note?: string; open?: boolean }, player: string | null) {
  if (player !== null) throw hub.error("Only the DM can open or close a shop.", 403);
  const path = args.note;
  if (!path) throw hub.error("Which merchant?");
  const list = ((hub.values.merchants as string[] | undefined) ?? []).filter((p) => p !== path);
  if (args.open === false) {
    await hub.setValue("merchants", list);
    return { message: `${hub.name(path)} is closed.` };
  }
  await hub.setValue("town", true);
  await hub.setValue("merchants", [...list, path]);
  await shop(path);
  return { message: `${hub.name(path)} is open.` };
}
