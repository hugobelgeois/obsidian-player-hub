/**
 * Action "shop-rarity": the DM sets how much of each rarity a merchant stocks, from 0 (none) to 1
 * (all that its note lists). Args: { note: path } opens a window to set them; with
 * { ratios: { Rare: 0.3 }, restock? } they are written in the merchant block (`rarity`), and the
 * stock is rolled again when `restock` is true. A rarity left out counts as 1.
 */
import { Modal, Setting, parseYaml } from "obsidian";
import { findBlocks, replaceBlockBody } from "../../vault/markdown";
import { catalog, loadLinks } from "../lib/game";
import { readMerchant, restock, shopStates } from "../lib/shops";
import { setTopLevelKeys } from "../lib/sheet";
import { parseRatio, rarityOf, rarityRatio } from "../lib/trade";
import { dmCall } from "../lib/ui";

type Ratios = Record<string, number>;

export async function run(args: { note?: string; ratios?: Record<string, unknown>; restock?: boolean }, player: string | null) {
  if (player !== null) throw hub.error("Only the DM can change what a shop stocks.", 403);
  const path = args.note;
  if (!path) throw hub.error("Which merchant?");
  if (!args.ratios) {
    const rows = await rarities(path);
    if (!rows.length) throw hub.error("No item of the catalog has a rarity.");
    new RarityModal(path, rows, !!shopStates()[path]).open();
    return null;
  }
  const ratios: Ratios = {};
  for (const [name, v] of Object.entries(args.ratios)) {
    const n = parseRatio(v);
    if (n !== 1) ratios[name] = n;
  }
  await write(path, ratios);
  if (args.restock) await restock(path);
  hub.refresh();
  return { message: `${hub.name(path)}: rarities saved${args.restock ? ", restocked" : ""}.` };
}

/** Every rarity of the catalog (in its order), of the merchant's stock and of its block, with its ratio. */
async function rarities(path: string): Promise<{ name: string; ratio: number; lines: number }[]> {
  const m = await readMerchant(path);
  const cat = await catalog();
  await loadLinks(m.stock);
  const stocked = m.stock.map((line) => rarityOf(line, cat.lookup));
  const names = new Map<string, string>();
  for (const name of [...cat.rarities(), ...stocked, ...Object.keys(m.rarity)]) {
    const key = name?.trim().toLowerCase();
    if (key && !names.has(key)) names.set(key, name!.trim());
  }
  return [...names].map(([key, name]) => ({ name, ratio: rarityRatio(m, name), lines: stocked.filter((r) => r?.trim().toLowerCase() === key).length }));
}

/** Writes the merchant block's `rarity` (none left: the field goes). The rest of the block stays as it is. */
async function write(path: string, ratios: Ratios): Promise<void> {
  const any = Object.keys(ratios).length > 0;
  await hub.process(path, (text) => {
    const block = findBlocks(text, "merchant")[0];
    if (!block) throw hub.error(`No merchant block in ${path}.`, 404);
    const body = setTopLevelKeys(block.body, { rarity: any ? ratios : undefined }, (key, v) => `${key}: { ${Object.entries(v as Ratios).map(([k, n]) => `${JSON.stringify(k)}: ${n}`).join(", ")} }`);
    let saved: unknown;
    try {
      saved = (parseYaml(body) as { rarity?: unknown } | null)?.rarity;
    } catch {
      /* refused below */
    }
    if (JSON.stringify(saved ?? {}) !== JSON.stringify(ratios)) throw hub.error("Can't change this merchant block: write its fields one per line.");
    return replaceBlockBody(text, block, body);
  });
}

/** One slider per rarity. */
class RarityModal extends Modal {
  constructor(
    private path: string,
    private rows: { name: string; ratio: number; lines: number }[],
    private stocked: boolean,
  ) {
    super(hub.app);
  }

  onOpen() {
    this.titleEl.setText(`Rarities: ${hub.name(this.path)}`);
    this.contentEl.createEl("p", { cls: "player-hub-muted", text: "How much of each rarity the shop has when its stock is rolled: 1 = all that its note lists, 0 = none." });
    for (const row of this.rows) {
      const s = new Setting(this.contentEl).setName(row.name).setDesc(row.lines ? `${row.lines} item(s) in this shop` : "None in this shop");
      const value = s.controlEl.createSpan({ text: String(row.ratio) });
      s.addSlider((sl) =>
        sl
          .setLimits(0, 1, 0.05)
          .setValue(row.ratio)
          .onChange((v) => {
            row.ratio = Math.round(v * 100) / 100;
            value.setText(String(row.ratio));
          }),
      );
      // The slider reports its value once released; the number follows it meanwhile.
      s.controlEl.querySelector("input")?.addEventListener("input", (ev) => value.setText((ev.target as HTMLInputElement).value));
    }
    const buttons = new Setting(this.contentEl);
    const save = async (again: boolean) => {
      const ratios = Object.fromEntries(this.rows.map((r) => [r.name, r.ratio]));
      if (await dmCall("shop-rarity", { note: this.path, ratios, restock: again })) this.close();
    };
    buttons.addButton((b) => b.setButtonText(this.stocked ? "Save for the next restock" : "Save").onClick(() => void save(false)));
    if (this.stocked) buttons.addButton((b) => b.setCta().setButtonText("Save and restock").onClick(() => void save(true)));
  }
}
