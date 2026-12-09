import type { Ruleset } from "./ruleset";

/** Money actually received when withdrawing `amount` (fee is taken from the amount). */
export function withdrawNet(rules: Ruleset, amount: number, feeOverride?: number): { net: number; fee: number } {
  const rate = feeOverride ?? rules.bank.withdrawFee;
  const fee = Math.ceil(amount * rate);
  return { net: amount - fee, fee };
}
