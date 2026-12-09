import { MarkdownRenderChild, parseYaml, setIcon, type MarkdownPostProcessorContext } from "obsidian";
import type { Hub } from "../hub";
import type { Actions } from "../session/actions";
import type { BlockKind, ContainerBlock } from "../model/blocks";
import { entryKey, entryName, linesCapacity, unitCapacity, usedCapacity } from "../model/items";
import { formatAmount, formatCoins, formatPurse } from "../model/money";
import { parseLootTable } from "../model/loot";
import { buyPrice, parseMerchant } from "../model/trade";
import { LootModal } from "./LootModal";
import { categoryTab, shownTabs } from "../model/categories";

/** Chosen category tab per block (note path + block kind), kept across redraws. */
const chosenTab = new Map<string, string>();

/** Re-renders a block when the catalog or session changes. */
class LiveBlock extends MarkdownRenderChild {
  constructor(el: HTMLElement, private hub: Hub, private draw: () => void | Promise<void>, events: string[]) {
    super(el);
    for (const ev of events) this.registerEvent(this.hub.on(ev, () => void this.draw()));
  }
  onload() {
    void this.draw();
  }
}

function error(el: HTMLElement, msg: string) {
  el.empty();
  el.createDiv({ cls: "player-hub-error", text: msg });
}

function link(el: HTMLElement, hub: Hub, text: string, target: string | undefined, sourcePath: string) {
  if (!target) {
    el.appendText(text);
    return;
  }
  const a = el.createEl("a", { cls: "internal-link", text, href: target });
  a.dataset.href = target;
  a.addEventListener("click", (e) => {
    e.preventDefault();
    void hub.app.workspace.openLinkText(target, sourcePath, e.ctrlKey || e.metaKey);
  });
}

export function registerBlocks(plugin: { registerMarkdownCodeBlockProcessor: (lang: string, h: (src: string, el: HTMLElement, ctx: MarkdownPostProcessorContext) => void) => unknown }, hub: Hub, actions: Actions) {
  for (const kind of ["inventory", "bank", "stash"] as BlockKind[]) {
    plugin.registerMarkdownCodeBlockProcessor(kind, (src, el, ctx) => {
      ctx.addChild(
        new LiveBlock(el, hub, () => {
          el.empty();
          let c: ContainerBlock;
          try {
            c = hub.parseBlock(kind, src);
          } catch (e) {
            return error(el, (e as Error).message);
          }
          return renderContainer(el, hub, c, ctx.sourcePath);
        }, ["changed"]),
      );
    });
  }

  plugin.registerMarkdownCodeBlockProcessor("merchant", (src, el, ctx) => {
    ctx.addChild(new LiveBlock(el, hub, () => renderMerchant(el, hub, actions, src, ctx.sourcePath), ["changed", "session"]));
  });

  plugin.registerMarkdownCodeBlockProcessor("loot", (src, el, ctx) => {
    ctx.addChild(new LiveBlock(el, hub, () => renderLoot(el, hub, actions, src, ctx.sourcePath), ["session"]));
  });
}

async function renderContainer(el: HTMLElement, hub: Hub, c: ContainerBlock, sourcePath: string) {
  const rules = hub.rules;
  // Equipment type and stats of each line (stats use this note's character).
  const lines = await hub.equipment.lines(c.items, sourcePath).catch(() => c.items.map(() => ({}) as { type?: undefined; summary?: undefined }));
  const typed = lines.some((l) => l.type);
  el.empty();
  const box = el.createDiv({ cls: "player-hub-block" });
  const head = box.createDiv({ cls: "player-hub-head" });
  head.createSpan({ cls: "player-hub-title", text: c.kind === "stash" ? (c.name ?? "Stash") : c.kind === "bank" ? "Bank" : "Inventory" });
  if (hub.has("currencies")) head.createSpan({ cls: "player-hub-purse", text: formatPurse(rules, c.purse, c.kind === "bank") });
  const max = hub.capacityOf(c);
  if (max !== null) {
    const used = usedCapacity(rules, c, hub.lookup);
    const cap = box.createDiv({ cls: "player-hub-cap" + (used > max ? " is-full" : "") });
    const all = usedCapacity(rules, c, hub.lookup, true);
    cap.createSpan({ text: `${used}${all !== used ? ` (${all})` : ""} / ${max} ${rules.capacity.unit}`, attr: all !== used ? { title: `${used} carried, ${all} with equipped items` } : {} });
    const bar = cap.createDiv({ cls: "player-hub-bar" });
    bar.createDiv().style.width = `${Math.min(100, max ? (used / max) * 100 : 100)}%`;
  }
  if (c.kind === "stash") box.createDiv({ cls: "player-hub-muted", text: `Access: ${c.access === "all" || !c.access ? "everyone" : c.access.join(", ")}` });
  if (!c.items.length) {
    box.createDiv({ cls: "player-hub-muted", text: "No items." });
    return;
  }
  const itemTabs = c.items.map((e) => categoryTab(hub.categoryTabs(), (e.category as string | undefined) ?? hub.lookup(entryKey(e))?.category));
  const tabs = shownTabs(hub.categoryTabs(), itemTabs);
  const tabKey = `${sourcePath}|${c.kind}|${c.name ?? ""}`;
  const cur = tabs.includes(chosenTab.get(tabKey) ?? "") ? chosenTab.get(tabKey)! : null;
  if (tabs.length) {
    const bar = box.createDiv({ cls: "player-hub-cat-tabs" });
    for (const name of [null, ...tabs]) {
      const b = bar.createEl("button", { text: name ?? "All", cls: name === cur ? "is-active" : "" });
      b.onclick = () => {
        if (name === null) chosenTab.delete(tabKey);
        else chosenTab.set(tabKey, name);
        void renderContainer(el, hub, c, sourcePath);
      };
    }
    // PI of the open tab (the whole list on "All").
    if (rules.capacity.mode !== "none") {
      const v = cur === null ? { used: usedCapacity(rules, c, hub.lookup), all: usedCapacity(rules, c, hub.lookup, true) } : linesCapacity(rules, c.items.filter((_, i) => itemTabs[i] === cur), hub.lookup);
      bar.createSpan({ cls: "player-hub-tab-cap", text: `${v.used}${v.all !== v.used ? ` (${v.all})` : ""} ${rules.capacity.unit}` });
    }
  }
  const table = box.createEl("table", { cls: "player-hub-table" });
  const hr = table.createEl("thead").createEl("tr");
  const money = hub.has("currencies");
  for (const h of ["Qty", "Item", ...(typed ? ["Type", "Stats"] : []), ...(rules.capacity.mode === "none" ? [] : [rules.capacity.unit]), ...(money ? ["Value"] : [])]) hr.createEl("th", { text: h });
  const body = table.createEl("tbody");
  for (const [i, e] of c.items.entries()) {
    if (cur !== null && itemTabs[i] !== cur) continue;
    const info = hub.lookup(entryKey(e));
    const tr = body.createEl("tr");
    tr.createEl("td", { text: String(e.qty) });
    const td = tr.createEl("td");
    link(td, hub, entryName(e, info), hub.itemSheetPath(e) ?? info?.details["Catalog"], sourcePath);
    if (e.equipped) td.createSpan({ cls: "player-hub-tag", text: "equipped" });
    if (!info && !e.price) td.createSpan({ cls: "player-hub-tag is-unknown", text: "not in catalog", attr: { title: "Not found in the object folder" } });
    if (typed) {
      const type = lines[i]?.type;
      const typeTd = tr.createEl("td", { cls: "player-hub-type" });
      if (type?.icon) setIcon(typeTd.createSpan({ cls: "player-hub-type-icon" }), type.icon);
      if (type) typeTd.appendText(type.match);
      tr.createEl("td", { cls: "player-hub-stats", text: lines[i]?.summary ?? "" });
    }
    if (rules.capacity.mode !== "none") {
      const capTd = tr.createEl("td");
      const v = String(Math.round(unitCapacity(rules, e, info) * e.qty * 100) / 100);
      // Equipped items don't count (equippedFree): their value is struck through.
      if (e.equipped && rules.capacity.equippedFree) capTd.createEl("s", { text: v, attr: { title: "Equipped: not counted" } });
      else capTd.setText(v);
    }
    if (money) tr.createEl("td", { text: info?.price !== undefined ? formatAmount(rules, info.price) : "" });
  }
}

/** A block of a module that is not in use. */
function moduleOff(el: HTMLElement, name: string) {
  el.empty();
  el.createDiv({ cls: "player-hub-block player-hub-muted", text: `The ${name} module is not in use (Settings → Player Hub → the player page → Modules).` });
}

async function renderMerchant(el: HTMLElement, hub: Hub, actions: Actions, src: string, path: string) {
  if (!hub.has("trade")) return moduleOff(el, "Trade");
  el.empty();
  const rules = hub.rules;
  let m;
  try {
    m = parseMerchant(parseYaml(src) ?? {}, rules, hub.characterName(path));
  } catch (e) {
    return error(el, `Merchant: ${(e as Error).message}`);
  }
  const s = hub.settings.session;
  const open = s.modes.includes("town") && s.merchants.includes(path);
  const state = s.shops[path];
  const box = el.createDiv({ cls: "player-hub-block" });
  const head = box.createDiv({ cls: "player-hub-head" });
  head.createSpan({ cls: "player-hub-title", text: m.name });
  head.createSpan({ cls: "player-hub-muted", text: open ? "Open (town mode)" : "Closed" });
  const btns = box.createDiv({ cls: "player-hub-buttons" });
  const toggle = btns.createEl("button", { text: open ? "Close shop" : "Open shop" });
  toggle.onclick = async () => {
    if (open) s.merchants = s.merchants.filter((p) => p !== path);
    else {
      if (!s.modes.includes("town")) s.modes.push("town");
      if (!s.merchants.includes(path)) s.merchants.push(path);
    }
    await hub.saveSettings();
    if (!open) await actions.shop(path);
    hub.trigger("session");
  };
  if (state) {
    const re = btns.createEl("button", { text: "Restock" });
    re.onclick = () => void actions.restock(path);
  }
  const shown = state ? { ...m, stock: state.stock as never, purse: state.purse } : m;
  if (shown.purse !== null) box.createDiv({ cls: "player-hub-muted", text: `Purse: ${formatAmount(rules, shown.purse)}` });
  const table = box.createEl("table", { cls: "player-hub-table" });
  const hr = table.createEl("thead").createEl("tr");
  for (const h of ["Qty", "Item", "Price"]) hr.createEl("th", { text: h });
  const body = table.createEl("tbody");
  shown.stock.forEach((line) => {
    const tr = body.createEl("tr");
    tr.createEl("td", { text: String(line.qty) });
    link(tr.createEl("td"), hub, entryName(line, hub.lookup(entryKey(line))), hub.itemSheetPath(line), path);
    let price = "";
    try {
      const p = buyPrice(rules, shown, line, hub.lookup);
      price = p === undefined ? "no price" : formatAmount(rules, p);
    } catch (e) {
      price = (e as Error).message;
    }
    tr.createEl("td", { text: price });
  });
  const extras: string[] = [`Buys back at ${Math.round(m.buyback * 100)}%`];
  if (m.tax) extras.push(`tax ${Math.round(m.tax * 100)}%`);
  if (m.buys.length) extras.push(`buys only: ${m.buys.join(", ")}`);
  box.createDiv({ cls: "player-hub-muted", text: extras.join(" · ") });
}

function renderLoot(el: HTMLElement, hub: Hub, actions: Actions, src: string, path: string) {
  if (!hub.has("loot")) return moduleOff(el, "Loot");
  el.empty();
  let table;
  try {
    table = parseLootTable(parseYaml(src) ?? {}, hub.rules);
  } catch (e) {
    return error(el, `Loot table: ${(e as Error).message}`);
  }
  const box = el.createDiv({ cls: "player-hub-block" });
  const head = box.createDiv({ cls: "player-hub-head" });
  head.createSpan({ cls: "player-hub-title", text: "Loot table" });
  head.createSpan({ cls: "player-hub-muted", text: `${table.draws} draw(s)${table.stat ? ` · ${table.stat}` : ""}` });
  const total = table.entries.reduce((a, e) => a + Math.max(0, e.weight), 0);
  const t = box.createEl("table", { cls: "player-hub-table" });
  const hr = t.createEl("thead").createEl("tr");
  for (const h of ["Chance", "Item", "Qty", "Needs"]) hr.createEl("th", { text: h });
  const body = t.createEl("tbody");
  for (const e of table.entries) {
    const tr = body.createEl("tr");
    tr.createEl("td", { text: total ? `${Math.round((e.weight / total) * 1000) / 10}%` : "-" });
    link(tr.createEl("td"), hub, e.name ?? entryName({ ref: e.ref, qty: 1 }, hub.lookup(entryKey({ ref: e.ref, name: e.name, qty: 1 }))), e.ref ? hub.itemSheetPath({ ref: e.ref }) : undefined, path);
    tr.createEl("td", { text: e.qty });
    tr.createEl("td", { text: e.threshold !== undefined ? `roll ≥ ${e.threshold}` : "" });
  }
  const n = hub.activeCharacters().length;
  const btn = box.createDiv({ cls: "player-hub-buttons" }).createEl("button", { cls: "mod-cta", text: `Roll for active players (${n})` });
  btn.disabled = n === 0;
  btn.onclick = () => new LootModal(hub, actions, table, path).open();
}
