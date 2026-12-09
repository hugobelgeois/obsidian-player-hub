// Bag: what its elements' scripts use (ctx.part.…): the item sheet, the coins sheet, equip, move…
// ctx.data is what the "inventory" action returns (on the player's own note).
const { ui } = ctx;
const data = ctx.data;
const me = data.me;
const slots = data.equipment;
const slotName = (id) => ((slots || []).find((s) => s.id === id) || {}).name || id;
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
// A sheet asking for coins (one field per currency of the config), then where they go:
// targets [{ label, note?, run(amount) }], amount like "2 po 5 pa".
function coinSheet(title, available, targets) {
  const amount = (v) => data.currencies.filter((c) => v[c] > 0).map((c) => v[c] + " " + c).join(" ");
  ui.sheet({
    title,
    text: "Available: " + available,
    inputs: data.currencies.map((c) => ({ key: c, min: 0 })),
    actions: targets.map((t) => ({ label: t.label, cta: true, ready: amount, run: (v) => t.run(amount(v)) })),
    notes: targets.map((t) => t.note),
  });
}

// ---------- actions ----------
const run = (name, args) => ctx.call(name, args).catch(() => {});
const equip = (it, slot, from) => run("equip", { path: me.loc.path, index: it.index, key: it.key, equipped: true, slot, from });
const unequip = (it, from) => run("equip", { path: me.loc.path, index: it.index, key: it.key, equipped: false, from });
const move = (from, to, it) => (qty) => ctx.call("move", { from, to, index: it.index, key: it.key, qty });
const pay = (from, to) => (amount) => ctx.call("pay", { from, to, amount });

return {
  /** The sheet of an item of the bag. */
  select(it) {
    const actions = [];
    if (it.equipped) actions.push({ label: it.inSlots.length ? "Unequip (" + slotNames(it.inSlots) + ")" : "Unequip", run: () => unequip(it) });
    if (!slots) {
      if (!it.equipped) actions.push({ label: "Equip", run: () => equip(it) });
    } else for (const s of it.slots.filter((x) => !it.inSlots.includes(x))) actions.push({ label: "Equip: " + slotName(s), run: () => equip(it, s) });
    if (data.others.length)
      actions.push({
        label: "Give…",
        withQty: true,
        run: async (qty) => ui.pickPlayer({ players: data.others, title: "Give " + (qty > 1 ? qty + " × " : "") + it.name + " to…", run: (path) => move(me.loc, { kind: "inventory", path }, it)(qty) }),
      });
    if (data.bank) actions.push({ label: "Put in bank", withQty: true, run: move(me.loc, data.bank.loc, it) });
    for (const s of data.stashes) actions.push({ label: "Put in " + s.title, withQty: true, run: move(me.loc, s.loc, it) });
    for (const shop of data.shops) {
      const p = shop.sell[it.index];
      if (p) actions.push({ label: "Sell to " + shop.name + " (" + p + " each)", cta: true, withQty: true, run: (qty) => ctx.call("sell", { merchant: shop.path, index: it.index, key: it.key, qty }) });
    }
    itemSheet({ item: it, actions, maxQty: it.qty, subtitle: it.inSlots.length ? "Equipped: " + slotNames(it.inSlots) : undefined });
  },

  /** The coins sheet: give, deposit, put in a stash. */
  coins() {
    const targets = [];
    if (data.others.length) targets.push({ label: "Give…", run: async (amount) => ui.pickPlayer({ players: data.others, title: "Give " + amount + " to…", run: (path) => pay(me.loc, { kind: "inventory", path })(amount) }) });
    if (data.bank) targets.push({ label: "Deposit in bank", run: pay(me.loc, data.bank.loc) });
    for (const s of data.stashes) targets.push({ label: "Put in " + s.title, run: pay(me.loc, s.loc) });
    if (!targets.length) return ctx.toast("Nobody to give coins to right now.");
    coinSheet("Coins", me.purse, targets);
  },

  /** "used (with equipped) unit" for a capacity { used, all }. */
  cap(v) {
    return v ? v.used + (v.all !== v.used ? " (" + v.all + ")" : "") + " " + data.unit : "";
  },

  /** The capacity of an inventory tab (null: All). */
  tabCap(tab) {
    if (tab === null) return me.max !== null || me.used ? this.cap({ used: me.used, all: me.usedAll }) : "";
    return this.cap(me.tabCap && me.tabCap[tab]);
  },

  /** Dropped on the bag: out of a slot, or out of the bank, a stash or a shop (the source says how). */
  accepts: (src) => !!src.item && src.from !== "bag" && (src.from === "slot" || !!src.toBag),
  dropped: (src) => (src.from === "slot" ? unequip(src.item, src.slot) : src.toBag()),
};
