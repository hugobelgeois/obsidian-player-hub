// Equipment: what its elements' scripts use (ctx.part.…): the sheet of an equipped item, equipping.
// ctx.data is what the "inventory" action returns; its slots come from EQUIPMENT.slots of the "config" library.
const { ui } = ctx;
const data = ctx.data;
const me = data.me;
const slotName = (id) => ((data.equipment || []).find((s) => s.id === id) || {}).name || id;
const slotNames = (ids) => ids.map(slotName).join(", ");

// An item's sheet: its note (the "item-note" action) or its details, a quantity, and buttons.
// actions: [{ label, cta?, withQty?, run(qty) }]; the quantity is asked when an action uses it.
function itemSheet({ item: it, actions = [], maxQty = it.qty, subtitle }) {
  const many = maxQty > 1 && actions.some((a) => a.withQty);
  ui.sheet({
    title: it.name,
    text: subtitle,
    page: it.hasNote ? () => ctx.get("item-note", { key: it.key, ref: it.ref }) : undefined,
    fields: [["Quantity", it.qty], ["Category", it.category], ["Rarity", it.rarity], ["Value", it.value], ...Object.entries(it.details || {})],
    pageFields: ["Quantity", "Value"],
    inputs: many ? [{ key: "qty", label: "Quantity (max " + maxQty + ")", min: 1, max: maxQty, value: 1, stepper: true }] : [],
    actions: actions.map((a) => ({ label: a.label, cta: a.cta, run: (v) => a.run(v.qty || 1) })),
  });
}

const run = (name, args) => ctx.call(name, args).catch(() => {});
const equip = (it, slot, from) => run("equip", { path: me.loc.path, index: it.index, key: it.key, equipped: true, slot, from });
const unequip = (it, from) => run("equip", { path: me.loc.path, index: it.index, key: it.key, equipped: false, from });
const move = (to, it) => (qty) => ctx.call("move", { from: me.loc, to, index: it.index, key: it.key, qty });

return {
  /** The sheet of an equipped item, tapped in slot `inSlot`. */
  select(it, inSlot) {
    const actions = [];
    if (it.inSlots.length > 1) actions.push({ label: "Unequip (" + slotName(inSlot) + ")", run: () => unequip(it, inSlot) });
    actions.push({ label: "Unequip (" + slotNames(it.inSlots) + ")", run: () => unequip(it) });
    for (const s of it.slots.filter((x) => !it.inSlots.includes(x))) actions.push({ label: "Equip: " + slotName(s), run: () => equip(it, s, inSlot) });
    if (data.others.length)
      actions.push({
        label: "Give…",
        withQty: true,
        run: async (qty) => ui.pickPlayer({ players: data.others, title: "Give " + (qty > 1 ? qty + " × " : "") + it.name + " to…", run: (path) => move({ kind: "inventory", path }, it)(qty) }),
      });
    if (data.bank) actions.push({ label: "Put in bank", withQty: true, run: move(data.bank.loc, it) });
    for (const s of data.stashes) actions.push({ label: "Put in " + s.title, withQty: true, run: move(s.loc, it) });
    for (const shop of data.shops) {
      const p = shop.sell[it.index];
      if (p) actions.push({ label: "Sell to " + shop.name + " (" + p + " each)", cta: true, withQty: true, run: (qty) => ctx.call("sell", { merchant: shop.path, index: it.index, key: it.key, qty }) });
    }
    itemSheet({ item: it, actions, maxQty: it.qty, subtitle: "Equipped: " + slotNames(it.inSlots) });
  },

  /** The item in a slot, as a one-entry list (empty when the slot is free). */
  inSlot: (slot) => (slot.item === null ? [] : [me.items[slot.item]]),

  /** Items from the bag or another slot that fit in `slot`. */
  accepts: (slot, src) => !!src.item && (src.from === "bag" || src.from === "slot") && src.item.slots.includes(slot.id) && !src.item.inSlots.includes(slot.id),
  dropped: (slot, src) => equip(src.item, slot.id, src.slot),
};
