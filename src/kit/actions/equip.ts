/**
 * Action "equip": equips or unequips an inventory line.
 * Args: { path, index, key, equipped: boolean, slot?, from? }. `slot`: where to equip it (default:
 * a free slot its type allows). `from`: the slot it leaves, for a line with one unit in each of
 * several slots (also when unequipping just that unit).
 */
import { EQUIPMENT } from "../lib/config";
import { catalog, hasSlots, readContainer, writeContainer } from "../lib/game";
import { typeResolver } from "../lib/equip";
import { autoSlot, equipInSlot, SlotError, unequip } from "../lib/equipment";
import { entryKey, entryName, type StackEntry } from "../lib/items";
import { checkCapacity, checkLoc, done } from "../lib/access";

export async function run(args: Record<string, unknown>, player: string | null) {
  const path = String(args.path ?? player ?? "");
  const index = Number(args.index);
  const key = String(args.key ?? "");
  const equipped = !!args.equipped;
  const slot = args.slot === undefined ? undefined : String(args.slot);
  const fromSlot = args.from === undefined ? undefined : String(args.from);
  const here = { kind: "inventory" as const, path };
  await checkLoc(player, here, "from");
  const cat = await catalog();
  const typeOf = await typeResolver((await readContainer(path, "inventory")).items);
  let name = "";
  let where = "";
  await writeContainer(path, "inventory", (c) => {
    const line = c.items[index];
    if (!line || entryKey(line) !== key) throw hub.error("The inventory changed, please retry.", 409);
    name = entryName(line, cat.lookup(key));
    let items: StackEntry[];
    try {
      const type = hasSlots() ? typeOf(line) : undefined;
      if (equipped && type) {
        const to = slot ?? autoSlot(c.items, type, typeOf)!;
        items = equipInSlot(c.items, index, to, typeOf, fromSlot);
        where = EQUIPMENT.slots.find((s) => s.id === to)?.name ?? to;
      } else if (equipped) {
        if (slot) throw hub.error(`${name} has no equipment type that fits a slot.`);
        items = c.items.map((e) => ({ ...e }));
        if (line.qty > 1) {
          // Equip one unit out of a stack.
          items[index].qty -= 1;
          items.splice(index + 1, 0, { ...line, qty: 1, equipped: true });
        } else items[index].equipped = true;
      } else items = unequip(c.items, index, fromSlot);
    } catch (e) {
      if (e instanceof SlotError) throw hub.error(e.message);
      throw e;
    }
    const next = { ...c, items };
    // Unequipped items count again (when equipped items are free).
    if (player !== null && !equipped) checkCapacity(cat, next, here);
    return next;
  });
  return done(player, `${equipped ? "equipped" : "unequipped"} ${name}${where ? ` (${where})` : ""}`);
}
