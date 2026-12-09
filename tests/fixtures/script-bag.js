// Bag: the player's inventory, with its purse, capacity and items.
// Tap an item for its sheet (equip, give, bank, sell…); hold it to drag it to a slot, the bank, a shop…
// Change these to tweak the part:
//   title: text above the bag ("" for none); purse: show the coins; capacity: show the "used / max" line;
//   tabs: sort the items in category tabs; coins: label of the coins button.
const options = { title: "Bag", purse: true, capacity: true, tabs: true, coins: "Coins…" };
const { h, ui } = ctx;
// The look of this part's own classes (ph-card, ph-btn, ph-tabs, ph-tag… come from the app).
ui.style(`
.ph-bar { height: 6px; border-radius: 3px; background: var(--background-modifier-border); overflow: hidden; margin-top: 6px; }
.ph-bar > div { height: 100%; background: var(--interactive-accent); }
.ph-bar.full > div { background: var(--text-error); }
.ph-items { list-style: none; margin: 0; padding: 0; }
.ph-items li { border-bottom: 1px solid var(--background-modifier-border); }
.ph-itembtn { appearance: none; display: flex; align-items: center; gap: 10px; width: 100%; padding: 11px 4px; background: none; border: 0; box-shadow: none; color: inherit; font: inherit; text-align: left; cursor: pointer; height: auto; }
.ph-items li:last-child { border-bottom: 0; }
.ph-qty { min-width: 2.2em; text-align: right; font-variant-numeric: tabular-nums; color: var(--text-muted); }
.ph-name { flex: 1; }
.ph-type-icon { display: inline-flex; vertical-align: -2px; margin-right: 6px; color: var(--text-muted); }
.ph-type-icon svg { width: 16px; height: 16px; }
.ph-summary { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 0.9em; color: var(--text-accent); }
.ph-tab-cap { margin-left: auto; flex: none; align-self: center; padding-left: 8px; color: var(--text-muted); font-size: 0.85em; white-space: nowrap; }
`);
// What the "inventory" action returns: the inventory, slots, and what the DM opened (on the player's own note).
const data = ctx.editable ? await ctx.get("inventory") : null;
if (!data) return;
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

/** One unit goes at once; for a stack, the sheet asks how many. */
function withQty(it, label, go, subtitle) {
  if (it.qty > 1) itemSheet({ item: it, maxQty: it.qty, subtitle, actions: [{ label, cta: true, withQty: true, run: go }] });
  else go(1).catch(() => {});
}

/** The sheet of an item of the bag. */
function select(it) {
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
}

function coins() {
  const targets = [];
  if (data.others.length) targets.push({ label: "Give…", run: async (amount) => ui.pickPlayer({ players: data.others, title: "Give " + amount + " to…", run: (path) => pay(me.loc, { kind: "inventory", path })(amount) }) });
  if (data.bank) targets.push({ label: "Deposit in bank", run: pay(me.loc, data.bank.loc) });
  for (const s of data.stashes) targets.push({ label: "Put in " + s.title, run: pay(me.loc, s.loc) });
  if (!targets.length) return ctx.toast("Nobody to give coins to right now.");
  coinSheet("Coins", me.purse, targets);
}

// ---------- drawing ----------
const box = h("div", { class: "ph-container" });
ctx.el.append(box);

// Header: title, purse, capacity.
const showPurse = options.purse !== false && !!data.money;
const showCap = options.capacity !== false && me.max !== null;
if (options.title || showPurse || showCap) {
  const head = h("div", { class: "ph-card" }, options.title && h("div", { class: "ph-section-title", text: options.title }));
  if (showPurse)
    head.append(
      h(
        "div",
        { class: "ph-row" },
        h("div", {}, h("div", { class: "ph-muted", text: "Purse" }), h("div", { style: "font-size:1.15em;font-weight:600", text: me.purse })),
        h("span", { class: "ph-spacer" }),
        h("button", { class: "ph-btn", text: options.coins || "Coins…", onclick: coins }),
      ),
    );
  if (showCap) {
    const pct = Math.min(100, (me.used / me.max) * 100);
    head.append(
      h("div", { class: "ph-muted", style: "margin-top:10px", text: me.used + (me.usedAll !== me.used ? " (" + me.usedAll + ")" : "") + " / " + me.max + " " + data.unit }),
      h("div", { class: "ph-bar" + (me.used > me.max ? " full" : "") }, h("div", { style: "width:" + pct + "%" })),
    );
  }
  box.append(head);
}

// Items: those in a slot are shown by the equipment part.
const listed = me.items.filter((it) => !(slots && it.inSlots.length));
const tabNames = options.tabs === false ? [] : (data.categoryTabs || []).filter((n) => listed.some((it) => it.tab === n));
const tabs = tabNames.length > 1 ? tabNames : [];
const list = h("div", { class: "ph-card" });
box.append(list);

/** Text at the right of the tabs: the capacity of the open tab. */
function tabCap(tab) {
  const v = tab === null ? (me.max !== null || me.used ? { used: me.used, all: me.usedAll } : null) : me.tabCap && me.tabCap[tab];
  return v ? v.used + (v.all !== v.used ? " (" + v.all + ")" : "") + " " + data.unit : "";
}

function draw() {
  let tab = ctx.store.get("tab");
  if (!tabs.includes(tab)) tab = null;
  list.replaceChildren();
  if (tabs.length) {
    const bar = h("div", { class: "ph-tabs" });
    for (const n of [null, ...tabs])
      bar.append(h("button", { class: tab === n ? "on" : "", text: n === null ? "All" : n, onclick: () => (ctx.store.set("tab", n), draw()) }));
    const cap = tabCap(tab);
    if (cap) bar.append(h("span", { class: "ph-tab-cap", text: cap }));
    list.append(bar);
  }
  const shown = tab === null ? listed : listed.filter((it) => it.tab === tab);
  if (!shown.length) return list.append(h("p", { class: "ph-empty", text: "Empty" }));
  const ul = h("ul", { class: "ph-items" });
  for (const it of shown) {
    const btn = h(
      "button",
      { class: "ph-itembtn", onclick: () => select(it) },
      h("span", { class: "ph-qty", text: it.qty + "×" }),
      h("span", { class: "ph-name" }, it.icon && h("span", { class: "ph-type-icon", html: it.icon }), it.name),
      it.equipped && !it.inSlots.length && h("span", { class: "ph-tag eq", text: "Equipped" }),
      it.rarity && h("span", { class: "ph-tag", text: it.rarity }),
      it.summary && h("span", { class: "ph-summary", text: it.summary }),
    );
    ui.draggable(btn, { data: { from: "bag", item: it } });
    ul.append(h("li", {}, btn));
  }
  list.append(ul);
}
draw();

// Dropped on the bag: out of a slot, or out of the bank, a stash or a shop (the source says how).
ui.dropTarget(box, {
  accept: (src) => !!src.item && src.from !== "bag" && (src.from === "slot" || !!src.toBag),
  drop: (src) => (src.from === "slot" ? unequip(src.item, src.slot) : src.toBag()),
});
