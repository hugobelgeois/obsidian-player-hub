// Bank, stashes and shops: what the DM opened, one at a time (tabs when there are several).
// Tap an item to take or buy it; drag items between them and the bag or equipment.
// Change these to tweak the part. hint: show the "Hold an item to drag it…" line.
const options = { hint: true };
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
.ph-price { font-variant-numeric: tabular-nums; white-space: nowrap; }
.ph-type-icon { display: inline-flex; vertical-align: -2px; margin-right: 6px; color: var(--text-muted); }
.ph-type-icon svg { width: 16px; height: 16px; }
.ph-summary { margin-left: auto; white-space: nowrap; font-variant-numeric: tabular-nums; font-weight: 600; font-size: 0.9em; color: var(--text-accent); }
`);
// What the "inventory" action returns: the inventory, slots, and what the DM opened (on the player's own note).
const data = ctx.editable ? await ctx.get("inventory") : null;
if (!data) return;
const me = data.me;
const pct = (r) => Math.round(r * 100) + "%";

const places = [];
if (data.bank) places.push({ id: "bank", label: "Bank", stored: data.bank });
for (const c of data.stashes) places.push({ id: "stash:" + c.loc.path, label: c.title, stored: c });
for (const shop of data.shops) places.push({ id: "shop:" + shop.path, label: shop.name, shop });
if (!places.length) return;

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
const move = (from, to, it) => (qty) => ctx.call("move", { from, to, index: it.index, key: it.key, qty });
const pay = (from, to) => (amount) => ctx.call("pay", { from, to, amount });

function withQty(it, label, go, subtitle) {
  if (it.qty > 1) itemSheet({ item: it, maxQty: it.qty, subtitle, actions: [{ label, cta: true, withQty: true, run: go }] });
  else go(1).catch(() => {});
}

function selectStored(c, it) {
  itemSheet({ item: it, maxQty: it.qty, actions: [{ label: "Take", cta: true, withQty: true, run: move(c.loc, me.loc, it) }] });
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

function storedCoins(c) {
  const bank = c.loc.kind === "bank";
  const note = bank && data.bankFee > 0 ? "Withdrawal fee: " + pct(data.bankFee) + "." : undefined;
  coinSheet(bank ? "Withdraw" : "Take from " + c.title, c.purse, [{ label: bank ? "Withdraw" : "Take", note, run: pay(c.loc, me.loc) }]);
}

// ---------- drawing ----------
let chosen = ctx.store.get("place");
const place = places.find((p) => p.id === chosen) || places[0];

if (places.length > 1) {
  const bar = h("div", { class: "ph-tabs" });
  for (const p of places) bar.append(h("button", { class: p === place ? "on" : "", text: p.label, onclick: () => (ctx.store.set("place", p.id), ctx.redraw()) }));
  ctx.el.append(bar);
}

/** A list of items, with category tabs (remembered under `key`). */
function itemList(parent, items, key, opts) {
  const tabNames = (data.categoryTabs || []).filter((n) => items.some((it) => it.tab === n));
  const tabs = tabNames.length > 1 ? tabNames : [];
  const card = h("div", { class: "ph-card" });
  parent.append(card);
  const draw = () => {
    let tab = ctx.store.get(key);
    if (!tabs.includes(tab)) tab = null;
    card.replaceChildren();
    if (tabs.length) {
      const bar = h("div", { class: "ph-tabs" });
      for (const n of [null, ...tabs]) bar.append(h("button", { class: tab === n ? "on" : "", text: n === null ? "All" : n, onclick: () => (ctx.store.set(key, n), draw()) }));
      card.append(bar);
    }
    const shown = tab === null ? items : items.filter((it) => it.tab === tab);
    if (!shown.length) return card.append(h("p", { class: "ph-empty", text: "Empty" }));
    const ul = h("ul", { class: "ph-items" });
    for (const it of shown) {
      const price = opts.price && opts.price(it);
      const btn = h(
        "button",
        { class: "ph-itembtn", onclick: () => opts.select(it) },
        h("span", { class: "ph-qty", text: it.qty + "×" }),
        h("span", { class: "ph-name" }, it.icon && h("span", { class: "ph-type-icon", html: it.icon }), it.name),
        it.rarity && h("span", { class: "ph-tag", text: it.rarity }),
        it.summary && h("span", { class: "ph-summary", text: it.summary }),
        price && h("span", { class: "ph-price", text: price }),
      );
      ui.draggable(btn, { data: { from: "place", item: it, toBag: () => opts.toBag(it) } });
      ul.append(h("li", {}, btn));
    }
    card.append(ul);
  };
  draw();
}

const box = h("div", { class: "ph-container" });
ctx.el.append(box);

if (place.stored) {
  const c = place.stored;
  const head = h("div", { class: "ph-card" }, h("div", { class: "ph-section-title", text: place.label }));
  if (data.money)
    head.append(
      h(
        "div",
        { class: "ph-row" },
        h("div", {}, h("div", { class: "ph-muted", text: "Purse" }), h("div", { style: "font-size:1.15em;font-weight:600", text: c.purse })),
        h("span", { class: "ph-spacer" }),
        h("button", { class: "ph-btn", text: c.loc.kind === "bank" ? "Withdraw…" : "Take coins…", onclick: () => storedCoins(c) }),
      ),
    );
  if (c.max !== null)
    head.append(
      h("div", { class: "ph-muted", style: "margin-top:10px", text: c.used + " / " + c.max + " " + data.unit }),
      h("div", { class: "ph-bar" + (c.used > c.max ? " full" : "") }, h("div", { style: "width:" + Math.min(100, (c.used / c.max) * 100) + "%" })),
    );
  box.append(head);
  itemList(box, c.items, "tab:" + place.id, { select: (it) => selectStored(c, it), toBag: (it) => withQty(it, "Take", move(c.loc, me.loc, it)) });
  // From the bag or a slot into this bank or stash.
  ui.dropTarget(box, {
    accept: (src) => !!src.item && (src.from === "bag" || src.from === "slot"),
    drop: (src) => withQty(src.item, "Put in " + place.label, move(me.loc, c.loc, src.item)),
  });
} else {
  const shop = place.shop;
  const head = h("div", { class: "ph-card" }, h("div", { class: "ph-section-title", text: shop.name }));
  if (data.money)
    head.append(
      h(
        "div",
        { class: "ph-row" },
        h("div", {}, h("div", { class: "ph-muted", text: "Your purse" }), h("div", { style: "font-weight:600", text: me.purse })),
        h("span", { class: "ph-spacer" }),
        shop.purse !== null && h("div", { style: "text-align:right" }, h("div", { class: "ph-muted", text: "Merchant's purse" }), h("div", { text: shop.purse })),
      ),
    );
  if (shop.haggle.allowed)
    head.append(
      h(
        "div",
        { class: "ph-row", style: "margin-top:10px" },
        shop.haggle.result === null
          ? h("button", { class: "ph-btn", text: "Haggle (DC " + shop.haggle.dc + ")", onclick: () => ctx.call("haggle", { merchant: shop.path }).catch(() => {}) })
          : h("span", { class: "ph-muted", text: "Haggle: " + (shop.haggle.result ? "success, better sell prices" : "failed") }),
      ),
    );
  box.append(head);
  itemList(box, shop.stock, "tab:" + place.id, { select: (it) => selectStock(shop, it), toBag: (it) => selectStock(shop, it), price: (it) => it.price });
  // Sold by dropping it here.
  ui.dropTarget(box, {
    accept: (src) => !!src.item && (src.from === "bag" || src.from === "slot") && !!shop.sell[src.item.index],
    drop: (src) => {
      const it = src.item;
      const p = shop.sell[it.index];
      withQty(it, "Sell (" + p + " each)", (qty) => ctx.call("sell", { merchant: shop.path, index: it.index, key: it.key, qty }), shop.name + " pays " + p + " each");
    },
  });
}

if (options.hint !== false) ctx.el.append(h("p", { class: "ph-muted ph-hint", text: "Hold an item to drag it between your bag, your equipment and " + place.label + "." }));
