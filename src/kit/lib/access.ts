/**
 * What a player may change, and helpers the actions share: checks that throw a readable error for
 * the phone, and the log line of what was done. `player` is the character note of who acts
 * (null: the DM, who may do anything).
 */
import { capacityOf, open, openMerchants, openStashes, readContainer, rules, stashAllows } from "./game";
import { assertCapacity, removeItem } from "./items";
import { adjustPurse } from "./money";
import type { ContainerBlock } from "./blocks";
import type { Loc } from "./views";
import type { Catalog } from "./catalog";

/** Who acts, for the log. */
export function who(player: string | null): string {
  return player === null ? "DM" : hub.name(player);
}

/** A container as the log names it. */
export function label(loc: Loc, c?: ContainerBlock): string {
  const n = hub.name(loc.path);
  if (loc.kind === "inventory") return n;
  if (loc.kind === "bank") return `${n}'s bank`;
  return c?.name ?? n;
}

/** The arguments must name a container. */
export function loc(v: unknown, what: string): Loc {
  const o = (v ?? {}) as Partial<Loc>;
  if (!o.path || !["inventory", "bank", "stash"].includes(String(o.kind))) throw hub.error(`Missing or wrong "${what}".`);
  return { kind: o.kind!, path: String(o.path) };
}

/** May this player take from (`from`) or put in (`to`) this container? `other`: the other end. */
export async function checkLoc(player: string | null, l: Loc, role: "from" | "to", other?: Loc): Promise<void> {
  if (player === null) return;
  const deny = (why: string): never => {
    throw hub.error(why, 403);
  };
  if (l.kind === "inventory") {
    if (l.path === player) return;
    // Giving to another active player.
    const giving = role === "to" && other?.kind === "inventory" && other.path === player;
    if (giving && hub.active().some((c) => c.path === l.path)) return;
    deny("You can only change your own inventory.");
  }
  if (l.kind === "bank") {
    if (l.path !== player) deny("You can only use your own bank.");
    if (!open("bank")) deny("The bank is not open.");
    return;
  }
  if (l.kind === "stash") {
    if (!openStashes().includes(l.path)) deny("This stash is not open.");
    if (!stashAllows(await readContainer(l.path, "stash"), player)) deny("You don't have access to this stash.");
  }
}

/** Only players trade, and only with open merchants. */
export function checkShop(player: string | null, merchant: string): string {
  if (player === null) throw hub.error("Trading is done by players.");
  if (!openMerchants().includes(merchant)) throw hub.error("This merchant is not open.", 403);
  return player;
}

export function positive(qty: unknown): number {
  const n = Number(qty);
  if (!(n > 0)) throw hub.error("Quantity must be positive.");
  return n;
}

/** Takes `qty` of line `index` (which must still be `key`) out of a container. */
export function take(c: ContainerBlock, index: number, key: string, qty: number) {
  try {
    const r = removeItem(c, { index, key }, qty);
    return { container: { ...c, ...r.container }, removed: r.removed };
  } catch (e) {
    throw hub.error((e as Error).message, 409);
  }
}

/** The purse after paying `amount` (throws when it can't). */
export function pay(c: ContainerBlock, amount: number) {
  try {
    return adjustPurse(rules(), c.purse, -amount);
  } catch (e) {
    throw hub.error((e as Error).message);
  }
}

/** Throws when the container holds more than it can. */
export function checkCapacity(cat: Catalog, c: ContainerBlock, l: Loc): void {
  try {
    assertCapacity(rules(), c, cat.lookup, capacityOf(c, cat), label(l, c));
  } catch (e) {
    throw hub.error((e as Error).message);
  }
}

/** Logs what was done and returns the message the phone shows. */
export async function done(player: string | null, text: string): Promise<{ message: string }> {
  const line = `${who(player)} ${text}`;
  await hub.log(line);
  return { message: line.charAt(0).toUpperCase() + line.slice(1) };
}
