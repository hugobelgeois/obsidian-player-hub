/**
 * Action "pay": moves money between containers. Args: { from: Loc, to: Loc, amount: "2 gp 5 sp" }.
 * Taking money out of a bank costs its withdrawal fee.
 */
import { catalog, readContainer, rules, writeContainer } from "../lib/game";
import { adjustPurse, formatAmount, parseAmount } from "../lib/money";
import { withdrawNet } from "../lib/bank";
import { checkCapacity, checkLoc, done, label, loc, pay } from "../lib/access";

export async function run(args: Record<string, unknown>, player: string | null) {
  const r = rules();
  const from = loc(args.from, "from");
  const to = loc(args.to, "to");
  await checkLoc(player, from, "from", to);
  await checkLoc(player, to, "to", from);
  let amount: number;
  try {
    amount = parseAmount(r, args.amount);
  } catch (e) {
    throw hub.error((e as Error).message);
  }
  if (!(amount > 0)) throw hub.error("Amount must be positive.");
  const fee = from.kind === "bank" && to.kind !== "bank" ? withdrawNet(r, amount).fee : 0;
  const src = await readContainer(from.path, from.kind);
  pay(src, amount);
  const dst = await readContainer(to.path, to.kind);
  if (player !== null) checkCapacity(await catalog(), { ...dst, purse: adjustPurse(r, dst.purse, amount - fee) }, to);
  await writeContainer(from.path, from.kind, (c) => ({ ...c, purse: pay(c, amount) }));
  await writeContainer(to.path, to.kind, (c) => ({ ...c, purse: adjustPurse(r, c.purse, amount - fee) }));
  const feeText = fee ? ` (fee ${formatAmount(r, fee)})` : "";
  return done(player, `moved ${formatAmount(r, amount)} from ${label(from, src)} to ${label(to, dst)}${feeText}`);
}
