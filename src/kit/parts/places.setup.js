// Bank, stashes and shops (one setup for the three parts): what their elements read and their scripts use (ctx.part.…).
// ctx.data is what the "inventory" action returns (on the player's own note).
const { ui } = ctx;
const data = ctx.data;
const me = data.me;
const pct = (r) => Math.round(r * 100) + "%";

// What the DM opened, one list: { id, label, kind, stored (bank or stash) or shop }.
const places = [];
if (data.bank) places.push({ id: "bank", label: "Bank", kind: "bank", stored: data.bank, shop: null });
for (const c of data.stashes) places.push({ id: "stash:" + c.loc.path, label: c.title, kind: "stash", stored: c, shop: null });
for (const shop of data.shops) places.push({ id: "shop:" + shop.path, label: shop.name, kind: "shop", stored: null, shop });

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

const move = (from, to, it) => (qty) => ctx.call("move", { from, to, index: it.index, key: it.key, qty });
const pay = (from, to) => (amount) => ctx.call("pay", { from, to, amount });

/** One unit goes at once; for a stack, the sheet asks how many. */
function withQty(it, label, go, subtitle) {
  if (it.qty > 1) itemSheet({ item: it, maxQty: it.qty, subtitle, actions: [{ label, cta: true, withQty: true, run: go }] });
  else go(1).catch(() => {});
}

function selectStock(shop, it) {
  const affordable = it.priceValue ? Math.floor(me.purseValue / it.priceValue) : it.qty;
  const max = Math.max(0, Math.min(it.qty, affordable));
  const actions =
    it.price && max > 0 ? [{ label: "Buy (" + it.price + " each)", cta: true, withQty: true, run: (qty) => ctx.call("buy", { merchant: shop.path, index: it.index, key: it.key, qty }) }] : [];
  itemSheet({
    item: it,
    maxQty: Math.max(1, max),
    subtitle: !it.price ? "Not for sale" : max === 0 ? (it.qty === 0 ? "Out of stock" : "You can't afford it") : it.price + " each",
    actions,
  });
}

return {
  places,

  /** The places of one kind (bank, stash, shop): what a part lists. */
  of: (kind) => places.filter((p) => p.kind === kind),

  /** The items of a place: stored ones, or a shop's stock. */
  items: (place) => (place.stored ? place.stored.items : place.shop.stock),

  /** Tapped item of a place. */
  select(place, it) {
    if (place.shop) return selectStock(place.shop, it);
    itemSheet({ item: it, maxQty: it.qty, actions: [{ label: "Take", cta: true, withQty: true, run: move(place.stored.loc, me.loc, it) }] });
  },

  /** Dropped on the bag. */
  toBag(place, it) {
    if (place.shop) return selectStock(place.shop, it);
    withQty(it, "Take", move(place.stored.loc, me.loc, it));
  },

  /** Take coins from a bank (withdraw, with its fee) or a stash. */
  coins(place) {
    const c = place.stored;
    const bank = c.loc.kind === "bank";
    const note = bank && data.bankFee > 0 ? "Withdrawal fee: " + pct(data.bankFee) + "." : undefined;
    coinSheet(bank ? "Withdraw" : "Take from " + c.title, c.purse, [{ label: bank ? "Withdraw" : "Take", note, run: pay(c.loc, me.loc) }]);
  },

  haggle: (place) => ctx.call("haggle", { merchant: place.shop.path }).catch(() => {}),

  /** From the bag or a slot: put in a bank or stash, or sell to a shop. */
  accepts(place, src) {
    if (!src.item || (src.from !== "bag" && src.from !== "slot")) return false;
    return place.shop ? !!place.shop.sell[src.item.index] : true;
  },
  dropped(place, src) {
    const it = src.item;
    if (!place.shop) return withQty(it, "Put in " + place.label, move(me.loc, place.stored.loc, it));
    const shop = place.shop;
    const p = shop.sell[it.index];
    withQty(it, "Sell (" + p + " each)", (qty) => ctx.call("sell", { merchant: shop.path, index: it.index, key: it.key, qty }), shop.name + " pays " + p + " each");
  },
};
