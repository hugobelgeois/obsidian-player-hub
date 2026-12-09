/**
 * Action "haggle": a player tries once per merchant to get a better buyback rate.
 * Args: { merchant: path }. The DM resets every result with { reset: true }.
 */
import { open, rules, stats } from "../lib/game";
import { haggled, setHaggled, shop } from "../lib/shops";
import { evaluate } from "../lib/expr";
import { statModifier } from "../lib/ruleset";
import { checkShop, done } from "../lib/access";

export async function run(args: { merchant?: string; reset?: boolean }, player: string | null) {
  if (args.reset) {
    if (player !== null) throw hub.error("Only the DM can reset haggling.", 403);
    await hub.state.delete("haggled");
    return { message: "Haggle results reset." };
  }
  const merchant = String(args.merchant ?? "");
  const me = checkShop(player, merchant);
  const r = rules();
  const h = r.trade.haggle;
  if (!h || !open("haggle")) throw hub.error("Haggling is not allowed right now.", 403);
  const key = `${me}|${merchant}`;
  if (key in haggled()) throw hub.error("You already haggled with this merchant.");
  const vars: Record<string, number> = {};
  for (const [k, v] of Object.entries(await stats(me))) vars[k] = statModifier(r, v);
  let total: number;
  try {
    total = evaluate(h.roll, { vars });
  } catch (e) {
    throw hub.error(`Haggle roll: ${(e as Error).message}`);
  }
  const ok = total >= h.dc;
  await setHaggled(key, ok);
  const m = await shop(merchant);
  return done(player, `haggled with ${m.name}: ${total} vs ${h.dc}, ${ok ? "success" : "failure"}`);
}
