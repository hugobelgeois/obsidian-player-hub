/**
 * Action "sell": a player sells to an open merchant, who then stocks the item.
 * Args: { merchant: path, index, key, qty } (index/key name the line of the player's inventory).
 */
import { catalog, readContainer, rules, writeContainer } from "../lib/game";
import { haggled, saveShop, shop, shopStates } from "../lib/shops";
import { sellPrice } from "../lib/trade";
import { entryKey, entryName, type StackEntry } from "../lib/items";
import { adjustPurse, formatAmount } from "../lib/money";
import { checkShop, done, positive, take } from "../lib/access";

export async function run(args: Record<string, unknown>, player: string | null) {
  const merchant = String(args.merchant ?? "");
  const me = checkShop(player, merchant);
  const index = Number(args.index);
  const key = String(args.key ?? "");
  const qty = positive(args.qty);
  const r = rules();
  const cat = await catalog();
  const m = await shop(merchant);
  const inv = await readContainer(me, "inventory");
  const line = inv.items[index];
  if (!line || entryKey(line) !== key) throw hub.error("The inventory changed, please retry.", 409);
  const unit = sellPrice(r, m, line, cat.lookup, !!haggled()[`${me}|${merchant}`]);
  if (unit === undefined) throw hub.error(`${m.name} doesn't buy this item.`);
  const total = unit * qty;
  const st = shopStates()[merchant];
  if (st.purse !== null && st.purse < total) throw hub.error(`${m.name} can't afford it (${formatAmount(r, st.purse)} left).`);
  take(inv, index, key, qty);
  let removed: StackEntry | undefined;
  await writeContainer(me, "inventory", (c) => {
    const t = take(c, index, key, qty);
    removed = t.removed;
    return { ...t.container, purse: adjustPurse(r, c.purse, total) };
  });
  // The merchant now stocks it (sold again at the normal price).
  const stock = [...st.stock];
  const existing = stock.findIndex((s) => entryKey(s as unknown as StackEntry) === key);
  if (existing >= 0) stock[existing] = { ...stock[existing], qty: Number(stock[existing].qty) + qty };
  else stock.push({ ...removed!, qty } as unknown as Record<string, unknown>);
  await saveShop(merchant, { stock, purse: st.purse === null ? null : st.purse - total });
  return done(player, `sold ${qty} × ${entryName(line, cat.lookup(key))} to ${m.name} for ${formatAmount(r, total)}`);
}
