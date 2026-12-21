/**
 * Merchants: a note's `merchant` block, and its stock for the session (rolled when the shop is first
 * opened, then changed by what players buy and sell). Kept in the plugin's script state.
 */
import { parseYaml } from "obsidian";
import { findBlocks } from "../../vault/markdown";
import { catalog, loadLinks, rules } from "./game";
import { parseMerchant, rollStock, type Merchant } from "./trade";

/** Stock and purse of each open shop, by merchant note. */
export interface ShopState {
  stock: Record<string, unknown>[];
  purse: number | null;
}

export function shopStates(): Record<string, ShopState> {
  return hub.state.get<Record<string, ShopState>>("shops") ?? {};
}

export async function saveShop(path: string, state: ShopState | null): Promise<void> {
  const all = { ...shopStates() };
  if (state) all[path] = state;
  else delete all[path];
  await hub.state.set("shops", all);
}

/** Haggle results: "character|merchant" -> success. */
export function haggled(): Record<string, boolean> {
  return hub.state.get<Record<string, boolean>>("haggled") ?? {};
}

export async function setHaggled(key: string, ok: boolean): Promise<void> {
  await hub.state.set("haggled", { ...haggled(), [key]: ok });
}

/** The merchant block of a note, as written. */
export async function readMerchant(path: string): Promise<Merchant> {
  const block = findBlocks(await hub.read(path), "merchant")[0];
  if (!block) throw hub.error(`No merchant block in ${path}.`, 404);
  let raw: unknown;
  try {
    raw = parseYaml(block.body);
  } catch (e) {
    throw hub.error(`Invalid YAML in the merchant block: ${(e as Error).message}`);
  }
  return parseMerchant(raw, rules(), hub.name(path));
}

/** The merchant with its session stock (rolled when the shop is first opened). */
export async function shop(path: string): Promise<Merchant> {
  const m = await readMerchant(path);
  let state = shopStates()[path];
  if (!state) {
    const cat = await catalog();
    // (their rarities are read from their notes)
    await loadLinks(m.stock);
    const rolled = rollStock(m, Math.random, cat.lookup);
    state = { stock: rolled.stock as unknown as Record<string, unknown>[], purse: m.purse };
    await saveShop(path, state);
  }
  await loadLinks(state.stock);
  return { ...m, stock: state.stock as never, purse: state.purse, rolled: true };
}

/** Forgets the shop's stock: it is rolled again from its note. */
export async function restock(path: string): Promise<void> {
  await saveShop(path, null);
  await shop(path);
}

