/**
 * Block view for "merchant" blocks: the stock with its prices, and buttons to open or close the
 * shop for the players (the "town" and "merchants" session switches) and to restock it.
 */
import { parseYaml } from "obsidian";
import type { BlockInfo } from "../../scripts/api";
import { catalog, itemSheetPath, openMerchants, rules } from "../lib/game";
import { shop, shopStates } from "../lib/shops";
import { buyPrice, parseMerchant, type Merchant } from "../lib/trade";
import { entryKey, entryName } from "../lib/items";
import { formatAmount } from "../lib/money";
import { box, dmCall, noteLink, showError, table } from "../lib/ui";

export async function render(el: HTMLElement, source: string, info: BlockInfo) {
  const r = rules();
  const path = info.path;
  let m: Merchant;
  try {
    m = parseMerchant(parseYaml(source) ?? {}, r, hub.name(path));
  } catch (e) {
    return showError(el, `Merchant: ${(e as Error).message}`);
  }
  const cat = await catalog();
  const isOpen = openMerchants().includes(path);
  const state = shopStates()[path];
  el.empty();
  const { box: b } = box(el, m.name, isOpen ? "Open (town)" : "Closed");
  const btns = b.createDiv({ cls: "player-hub-buttons" });
  btns.createEl("button", { text: isOpen ? "Close shop" : "Open shop" }).onclick = async () => {
    const list = ((hub.values.merchants as string[] | undefined) ?? []).filter((p) => p !== path);
    if (isOpen) await hub.setValue("merchants", list);
    else {
      await hub.setValue("town", true);
      await hub.setValue("merchants", [...list, path]);
      await shop(path);
    }
  };
  if (state) btns.createEl("button", { text: "Restock" }).onclick = () => void dmCall("restock", { note: path });
  const shown = state ? { ...m, stock: state.stock as never, purse: state.purse } : m;
  if (shown.purse !== null) b.createDiv({ cls: "player-hub-muted", text: `Purse: ${formatAmount(r, shown.purse)}` });
  const body = table(b, ["Qty", "Item", "Price"]);
  for (const line of shown.stock) {
    const tr = body.createEl("tr");
    tr.createEl("td", { text: String(line.qty) });
    noteLink(tr.createEl("td"), entryName(line, cat.lookup(entryKey(line))), itemSheetPath(cat, line), path);
    let price = "";
    try {
      const p = buyPrice(r, shown, line, cat.lookup);
      price = p === undefined ? "no price" : formatAmount(r, p);
    } catch (e) {
      price = (e as Error).message;
    }
    tr.createEl("td", { text: price });
  }
  const extras: string[] = [`Buys back at ${Math.round(m.buyback * 100)}%`];
  if (m.tax) extras.push(`tax ${Math.round(m.tax * 100)}%`);
  if (m.buys.length) extras.push(`buys only: ${m.buys.join(", ")}`);
  b.createDiv({ cls: "player-hub-muted", text: extras.join(" · ") });
}
