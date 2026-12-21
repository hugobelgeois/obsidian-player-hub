/**
 * Action "merchant-view": what the "Merchant block" part shows in the vault (a `merchant` code
 * block): open or closed, the stock with its prices (the rolled stock once the shop was opened),
 * the purse and the buyback terms. Args: { block: { lang, note, source } }.
 */
import { parseYaml } from "obsidian";
import { catalog, isMissing, itemSheetPath, loadLinks, openMerchants, rules } from "../lib/game";
import { shopStates } from "../lib/shops";
import { buyPrice, parseMerchant } from "../lib/trade";
import { entryKey, entryName } from "../lib/items";
import { formatAmount } from "../lib/money";

export async function run(args: { block?: { note: string; source: string } }) {
  const b = args.block;
  if (!b) throw hub.error("This part draws merchant code blocks in notes.");
  const r = rules();
  const path = b.note;
  const m = parseMerchant(parseYaml(b.source) ?? {}, r, hub.name(path));
  const cat = await catalog();
  const state = shopStates()[path];
  const shown = state ? { ...m, stock: state.stock as never, purse: state.purse } : m;
  await loadLinks(shown.stock);
  const terms = [`Buys back at ${Math.round(m.buyback * 100)}%`];
  if (m.tax) terms.push(`tax ${Math.round(m.tax * 100)}%`);
  if (m.buys.length) terms.push(`buys only: ${m.buys.join(", ")}`);
  const kept = Object.entries(m.rarity).filter(([, n]) => n !== 1);
  if (kept.length) terms.push(`rarities: ${kept.map(([k, n]) => (n ? `${k} × ${n}` : `no ${k}`)).join(", ")}`);
  return {
    name: m.name,
    note: path,
    open: openMerchants().includes(path),
    stocked: !!state,
    purse: shown.purse === null ? null : formatAmount(r, shown.purse),
    terms: terms.join(" · "),
    stock: shown.stock.map((line) => {
      const name = entryName(line, cat.lookup(entryKey(line)));
      const sheet = itemSheetPath(cat, line);
      let price: string;
      try {
        const p = buyPrice(r, shown, line, cat.lookup);
        price = isMissing(cat, line) ? "not found" : p === undefined ? "no price" : formatAmount(r, p);
      } catch (e) {
        price = (e as Error).message;
      }
      return { key: entryKey(line), qty: line.qty, name, link: sheet ? `[[${sheet}|${name}]]` : name, price };
    }),
  };
}
