/**
 * Action "move": moves items from one container to another (inventory, bank, stash, or another
 * active player's inventory). Args: { from: Loc, to: Loc, index, key, qty } where Loc is
 * { kind: "inventory" | "bank" | "stash", path } and index/key name the line of `from`.
 */
import { catalog, readContainer, writeContainer } from "../lib/game";
import { addItem, entryKey, entryName } from "../lib/items";
import { checkCapacity, checkLoc, done, label, loc, positive, take } from "../lib/access";

export async function run(args: Record<string, unknown>, player: string | null) {
  const from = loc(args.from, "from");
  const to = loc(args.to, "to");
  const index = Number(args.index);
  const key = String(args.key ?? "");
  const qty = positive(args.qty);
  if (from.kind === to.kind && from.path === to.path) throw hub.error("Same place.");
  await checkLoc(player, from, "from", to);
  await checkLoc(player, to, "to", from);
  // Dry run on the current content, so nothing is written when the move can't be done.
  const src = await readContainer(from.path, from.kind);
  const { removed } = take(src, index, key, qty);
  const dst = await readContainer(to.path, to.kind);
  const cat = await catalog();
  if (player !== null) checkCapacity(cat, { ...dst, ...addItem(dst, removed) }, to);
  await writeContainer(from.path, from.kind, (c) => take(c, index, key, qty).container);
  await writeContainer(to.path, to.kind, (c) => ({ ...c, ...addItem(c, removed) }));
  const name = entryName(removed, cat.lookup(entryKey(removed)));
  return done(player, `moved ${qty} × ${name} from ${label(from, src)} to ${label(to, dst)}`);
}
