/**
 * Block view for "inventory", "bank" and "stash" blocks: the purse, the capacity bar, and the items
 * with their type, value and price (category tabs when the config sets them).
 */
import { setIcon } from "obsidian";
import type { BlockInfo } from "../../scripts/api";
import { capacityOf, catalog, categoryTabs, hasMoney, itemSheetPath, parseBlock, rules } from "../lib/game";
import { lines } from "../lib/equip";
import { categoryTab, shownTabs } from "../lib/categories";
import { entryKey, entryName, linesCapacity, unitCapacity, usedCapacity } from "../lib/items";
import { formatAmount, formatPurse } from "../lib/money";
import { box, noteLink, showError, table } from "../lib/ui";
import type { BlockKind, ContainerBlock } from "../lib/blocks";

/** Chosen category tab per block (note + block), kept across redraws. */
const chosenTab = new Map<string, string>();

export async function render(el: HTMLElement, source: string, info: BlockInfo) {
  let c: ContainerBlock;
  try {
    c = parseBlock(info.lang as BlockKind, source);
  } catch (e) {
    return showError(el, (e as Error).message);
  }
  await draw(el, c, info.path);
}

async function draw(el: HTMLElement, c: ContainerBlock, sourcePath: string) {
  const r = rules();
  const cat = await catalog();
  // Equipment type and stats of each line (stats use this note's character).
  const ls = await lines(c.items, sourcePath).catch(() => c.items.map(() => ({}) as { type?: undefined; summary?: undefined }));
  const typed = ls.some((l) => l.type);
  const money = hasMoney();
  el.empty();
  const { box: b, head } = box(el, c.kind === "stash" ? (c.name ?? "Stash") : c.kind === "bank" ? "Bank" : "Inventory");
  if (money) head.createSpan({ cls: "player-hub-purse", text: formatPurse(r, c.purse, c.kind === "bank") });
  const max = capacityOf(c, cat);
  if (max !== null) {
    const used = usedCapacity(r, c, cat.lookup);
    const all = usedCapacity(r, c, cat.lookup, true);
    const cap = b.createDiv({ cls: "player-hub-cap" + (used > max ? " is-full" : "") });
    cap.createSpan({ text: `${used}${all !== used ? ` (${all})` : ""} / ${max} ${r.capacity.unit}`, attr: all !== used ? { title: `${used} carried, ${all} with equipped items` } : {} });
    cap.createDiv({ cls: "player-hub-bar" }).createDiv().style.width = `${Math.min(100, max ? (used / max) * 100 : 100)}%`;
  }
  if (c.kind === "stash") b.createDiv({ cls: "player-hub-muted", text: `Access: ${c.access === "all" || !c.access ? "everyone" : c.access.join(", ")}` });
  if (!c.items.length) {
    b.createDiv({ cls: "player-hub-muted", text: "No items." });
    return;
  }
  const tabsCfg = categoryTabs();
  const itemTabs = c.items.map((e) => categoryTab(tabsCfg, (e.category as string | undefined) ?? cat.lookup(entryKey(e))?.category));
  const tabs = shownTabs(tabsCfg, itemTabs);
  const tabKey = `${sourcePath}|${c.kind}|${c.name ?? ""}`;
  const cur = tabs.includes(chosenTab.get(tabKey) ?? "") ? chosenTab.get(tabKey)! : null;
  if (tabs.length) {
    const bar = b.createDiv({ cls: "player-hub-cat-tabs" });
    for (const name of [null, ...tabs]) {
      const btn = bar.createEl("button", { text: name ?? "All", cls: name === cur ? "is-active" : "" });
      btn.onclick = () => {
        if (name === null) chosenTab.delete(tabKey);
        else chosenTab.set(tabKey, name);
        void draw(el, c, sourcePath);
      };
    }
    // Capacity of the open tab (the whole list on "All").
    if (r.capacity.mode !== "none") {
      const v = cur === null ? { used: usedCapacity(r, c, cat.lookup), all: usedCapacity(r, c, cat.lookup, true) } : linesCapacity(r, c.items.filter((_, i) => itemTabs[i] === cur), cat.lookup);
      bar.createSpan({ cls: "player-hub-tab-cap", text: `${v.used}${v.all !== v.used ? ` (${v.all})` : ""} ${r.capacity.unit}` });
    }
  }
  const body = table(b, ["Qty", "Item", ...(typed ? ["Type", "Stats"] : []), ...(r.capacity.mode === "none" ? [] : [r.capacity.unit]), ...(money ? ["Value"] : [])]);
  for (const [i, e] of c.items.entries()) {
    if (cur !== null && itemTabs[i] !== cur) continue;
    const info = cat.lookup(entryKey(e));
    const tr = body.createEl("tr");
    tr.createEl("td", { text: String(e.qty) });
    const td = tr.createEl("td");
    noteLink(td, entryName(e, info), itemSheetPath(cat, e) ?? info?.details["Catalog"], sourcePath);
    if (e.equipped) td.createSpan({ cls: "player-hub-tag", text: "equipped" });
    if (!info && !e.price) td.createSpan({ cls: "player-hub-tag is-unknown", text: "not in catalog", attr: { title: "Not found in the object folder" } });
    if (typed) {
      const type = ls[i]?.type;
      const typeTd = tr.createEl("td", { cls: "player-hub-type" });
      if (type?.icon) setIcon(typeTd.createSpan({ cls: "player-hub-type-icon" }), type.icon);
      if (type) typeTd.appendText(type.match);
      tr.createEl("td", { cls: "player-hub-stats", text: ls[i]?.summary ?? "" });
    }
    if (r.capacity.mode !== "none") {
      const capTd = tr.createEl("td");
      const v = String(Math.round(unitCapacity(r, e, info) * e.qty * 100) / 100);
      // Equipped items don't count (equippedFree): their value is struck through.
      if (e.equipped && r.capacity.equippedFree) capTd.createEl("s", { text: v, attr: { title: "Equipped: not counted" } });
      else capTd.setText(v);
    }
    if (money) tr.createEl("td", { text: info?.price !== undefined ? formatAmount(r, info.price) : "" });
  }
}
