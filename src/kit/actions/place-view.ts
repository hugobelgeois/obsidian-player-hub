/**
 * Action "place-view": a bank, stash or merchant code block, read for the player asking (an
 * element's Data from, read through this action). Returns the place as the "Bank, stashes and
 * shops" part's setup knows it ({ id, label, kind, stored, shop }: its taps, drags and coins work
 * on it), with its fields at the top: purse, used, max, items… for a bank or a stash; name, purse,
 * stock (also as items), sell, haggle for a shop; and myPurse (the player's own purse).
 * Null when the place isn't open to this player (the DM's session switches, a stash's access).
 * Args: { block: { lang, note, source } }.
 */
import { inventory } from "../lib/views";

interface Args {
  block?: { lang: string; note: string; source: string };
  player?: string;
}

export async function run(args: Args, player: string | null) {
  const me = player ?? args.player;
  const b = args.block;
  if (!me || !b) return null;
  const v = await inventory(me);
  const kind = b.lang.toLowerCase();
  const myPurse = v.me.purse;
  if (kind === "bank") {
    if (!v.bank || v.bank.loc.path !== b.note) return null;
    return { id: "bank", label: "Bank", kind: "bank", stored: v.bank, shop: null, ...v.bank, myPurse };
  }
  if (kind === "stash") {
    const c = v.stashes.find((x) => x.loc.path === b.note);
    return c ? { id: "stash:" + c.loc.path, label: c.title, kind: "stash", stored: c, shop: null, ...c, myPurse } : null;
  }
  if (kind === "merchant") {
    const s = v.shops.find((x) => x.path === b.note);
    return s ? { id: "shop:" + s.path, label: s.name, kind: "shop", stored: null, shop: s, ...s, items: s.stock, myPurse } : null;
  }
  return null;
}
