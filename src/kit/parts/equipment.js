// Equipment slots: one box per slot (EQUIPMENT.slots of the "config" library).
// Tap an item for its sheet; hold it to drag it to another slot or to the bag.
// Change these to tweak the part. title: text above the slots ("" for none).
const options = { title: "Equipment" };
const { h, ui } = ctx;
// The look of this part's own classes (ph-card, ph-btn, ph-tabs, ph-tag… come from the app).
ui.style(`
.ph-slots { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; }
.ph-slot { border: 1px dashed var(--background-modifier-border); border-radius: 10px; padding: 8px; min-height: 64px; display: flex; flex-direction: column; gap: 4px; transition: background 0.15s, border-color 0.15s, opacity 0.15s; }
.ph-slot.filled { border-style: solid; background: var(--background-secondary); }
.ph-slot.shared .ph-slot-item { opacity: 0.6; }
.ph-slot-name { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-faint); }
.ph-slot-empty { color: var(--text-faint); font-style: italic; font-size: 14px; }
.ph-slot-item { all: unset; font-weight: 600; font-size: 15px; color: var(--text-normal); cursor: pointer; overflow-wrap: anywhere; display: flex; flex-direction: column; gap: 2px; }
.ph-type-icon { display: inline-flex; vertical-align: -2px; margin-right: 6px; color: var(--text-muted); }
.ph-type-icon svg { width: 16px; height: 16px; }
.ph-summary { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 0.9em; color: var(--text-accent); }
.ph-slot-item .ph-summary { margin-left: 0; font-size: 12px; }
`);
// What the "inventory" action returns: the inventory, slots, and what the DM opened (on the player's own note).
const data = ctx.editable ? await ctx.get("inventory") : null;
if (!data || !data.equipment) return;
const me = data.me;

const slotName = (id) => (data.equipment.find((s) => s.id === id) || {}).name || id;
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

/** The sheet of an equipped item, tapped in slot `inSlot`. */
function select(it, inSlot) {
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
}

const card = h("div", { class: "ph-card" }, options.title && h("div", { class: "ph-section-title", text: options.title }));
const grid = h("div", { class: "ph-slots" });
card.append(grid);
for (const s of data.equipment) {
  const it = s.item !== null ? me.items[s.item] : null;
  const box = h("div", { class: "ph-slot" + (it ? " filled" : "") + (s.shared ? " shared" : "") }, h("div", { class: "ph-slot-name", text: s.name }));
  if (it) {
    const btn = h(
      "button",
      { class: "ph-slot-item", onclick: () => select(it, s.id) },
      h("span", { class: "ph-slot-label" }, it.icon && h("span", { class: "ph-type-icon", html: it.icon }), it.name),
      it.summary && h("span", { class: "ph-summary", text: it.summary }),
    );
    ui.draggable(btn, { data: { from: "slot", item: it, slot: s.id } });
    box.append(btn);
  } else box.append(h("div", { class: "ph-slot-empty", text: "Empty" }));
  // Items from the bag or another slot that fit here.
  ui.dropTarget(box, {
    accept: (src) => src.item && (src.from === "bag" || src.from === "slot") && src.item.slots.includes(s.id) && !src.item.inSlots.includes(s.id),
    drop: (src) => equip(src.item, s.id, src.slot),
  });
  grid.append(box);
}
ctx.el.append(card);
