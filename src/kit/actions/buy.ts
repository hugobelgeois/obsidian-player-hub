/**
 * Action "buy": a player buys from an open merchant. Args: { merchant: path, index, key, qty }
 * (index/key name the line of the shop's stock).
 */
import { catalog, readContainer, rules, writeContainer } from "../lib/game";
import { saveShop, shop, shopStates } from "../lib/shops";
import { buyPrice } from "../lib/trade";
import { addItem, entryKey, entryName, type StackEntry } from "../lib/items";
import { adjustPurse, formatAmount } from "../lib/money";
import { checkCapacity, checkShop, done, pay, positive } from "../lib/access";

export async function run(args: Record<string, unknown>, player: string | null) {
  const merchant = String(args.merchant ?? "");
  const me = checkShop(player, merchant);
  const index = Number(args.index);
  const key = String(args.key ?? "");
  const qty = positive(args.qty);
  const r = rules();
  const cat = await catalog();
  const m = await shop(merchant);
  const line = m.stock[index];
  if (!line || entryKey(line) !== key) throw hub.error("The shop changed, please retry.", 409);
  if (line.qty < qty) throw hub.error(`Only ${line.qty} in stock.`);
  const unit = buyPrice(r, m, line, cat.lookup);
  if (unit === undefined) throw hub.error("This item has no price.");
  const total = unit * qty;
  const { price: _price, ...template } = line;
  const bought: StackEntry = { ...template, qty };
  const here = { kind: "inventory" as const, path: me };
  const inv = await readContainer(me, "inventory");
  pay(inv, total);
  checkCapacity(cat, { ...inv, ...addItem(inv, bought), purse: adjustPurse(r, inv.purse, -total) }, here);
  await writeContainer(me, "inventory", (c) => ({ ...c, ...addItem(c, bought), purse: pay(c, total) }));
  const st = shopStates()[merchant];
  const stock = [...st.stock];
  stock[index] = { ...stock[index], qty: line.qty - qty };
  await saveShop(merchant, { stock, purse: st.purse === null ? null : st.purse + total });
  return done(player, `bought ${qty} × ${entryName(line, cat.lookup(key))} from ${m.name} for ${formatAmount(r, total)}`);
}
