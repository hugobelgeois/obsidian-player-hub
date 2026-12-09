/**
 * Block view for "loot" blocks: the table's chances, and "Roll for active players", which opens a
 * preview the DM can edit before the "grant" action hands the loot out.
 */
import { Modal, parseYaml } from "obsidian";
import type { BlockInfo, CharacterRef } from "../../scripts/api";
import { catalog, itemSheetPath, rules, stats } from "../lib/game";
import { parseLootTable, rollLoot, type LootResult, type LootTable } from "../lib/loot";
import { entryKey, entryName } from "../lib/items";
import { formatAmount, parseAmount } from "../lib/money";
import { box, dmCall, noteLink, showError, table } from "../lib/ui";

export async function render(el: HTMLElement, source: string, info: BlockInfo) {
  let t: LootTable;
  try {
    t = parseLootTable(parseYaml(source) ?? {}, rules());
  } catch (e) {
    return showError(el, `Loot table: ${(e as Error).message}`);
  }
  const cat = await catalog();
  el.empty();
  const { box: b } = box(el, "Loot table", `${t.draws} draw(s)${t.stat ? ` · ${t.stat}` : ""}`);
  const total = t.entries.reduce((a, e) => a + Math.max(0, e.weight), 0);
  const body = table(b, ["Chance", "Item", "Qty", "Needs"]);
  for (const e of t.entries) {
    const tr = body.createEl("tr");
    tr.createEl("td", { text: total ? `${Math.round((e.weight / total) * 1000) / 10}%` : "-" });
    const name = e.name ?? entryName({ ref: e.ref, qty: 1 }, cat.lookup(entryKey({ ref: e.ref, name: e.name, qty: 1 })));
    noteLink(tr.createEl("td"), name, e.ref ? itemSheetPath(cat, { ref: e.ref }) : undefined, info.path);
    tr.createEl("td", { text: e.qty });
    tr.createEl("td", { text: e.threshold !== undefined ? `roll ≥ ${e.threshold}` : "" });
  }
  const n = hub.active().length;
  const btn = b.createDiv({ cls: "player-hub-buttons" }).createEl("button", { cls: "mod-cta", text: `Roll for active players (${n})` });
  btn.disabled = n === 0;
  btn.onclick = () => new LootModal(t, info.path).open();
}

interface Row {
  character: CharacterRef;
  stats: Record<string, number>;
  result: LootResult;
}

/** Rolls a loot table for every active character; the DM can edit before distributing. */
class LootModal extends Modal {
  private rows: Row[] = [];

  constructor(private t: LootTable, private sourcePath: string) {
    super(hub.app);
  }

  async onOpen() {
    this.titleEl.setText(`Loot: ${hub.name(this.sourcePath)}`);
    const chars = hub.active();
    if (!chars.length) {
      this.contentEl.setText("No active players. Tick them in the DM view.");
      return;
    }
    for (const c of chars) {
      const s = await stats(c.path);
      this.rows.push({ character: c, stats: s, result: rollLoot(this.t, rules(), s, Math.random) });
    }
    await this.draw();
  }

  private async draw() {
    const el = this.contentEl;
    const r = rules();
    const cat = await catalog();
    el.empty();
    el.addClass("player-hub-loot");
    for (const row of this.rows) {
      const res = row.result;
      const card = el.createDiv({ cls: "player-hub-block" });
      const head = card.createDiv({ cls: "player-hub-head" });
      head.createSpan({ cls: "player-hub-title", text: row.character.name });
      const statText = res.stat ? (res.statValue !== undefined ? `${res.stat} ${res.statValue} (${res.modifier >= 0 ? "+" : ""}${res.modifier})` : `${res.stat}: not found`) : "no stat";
      head.createSpan({ cls: "player-hub-muted", text: `Roll ${res.roll} + ${res.modifier} = ${res.total} · ${statText} · ${res.draws} draw(s)` });
      head.createEl("button", { text: "Reroll" }).onclick = () => {
        row.result = rollLoot(this.t, r, row.stats, Math.random);
        void this.draw();
      };
      if (!res.drops.length) card.createDiv({ cls: "player-hub-muted", text: "Nothing." });
      res.drops.forEach((d, i) => {
        const line = card.createDiv({ cls: "player-hub-loot-row" });
        if (d.coins !== undefined) {
          line.createSpan({ text: "Coins: " });
          const input = line.createEl("input", { type: "text", value: formatAmount(r, d.coins) });
          input.onchange = () => {
            try {
              d.coins = Math.max(0, Math.round(parseAmount(r, input.value)));
              input.removeClass("is-invalid");
            } catch {
              input.addClass("is-invalid");
            }
          };
        } else if (d.item) {
          const item = d.item;
          const input = line.createEl("input", { type: "number", value: String(item.qty) });
          input.min = "0";
          input.onchange = () => (item.qty = Math.max(0, Number(input.value) || 0));
          const known = cat.lookup(entryKey(item));
          line.createSpan({ text: ` × ${entryName(item, known)}` });
          if (!known) line.createSpan({ cls: "player-hub-tag is-unknown", text: "not in catalog" });
        }
        line.createEl("button", { text: "✕", attr: { "aria-label": "Remove" } }).onclick = () => {
          res.drops.splice(i, 1);
          void this.draw();
        };
      });
    }
    const btns = el.createDiv({ cls: "player-hub-buttons" });
    btns.createEl("button", { text: "Reroll all" }).onclick = () => {
      for (const row of this.rows) row.result = rollLoot(this.t, r, row.stats, Math.random);
      void this.draw();
    };
    const go = btns.createEl("button", { cls: "mod-cta", text: "Distribute" });
    go.onclick = async () => {
      go.disabled = true;
      const source = hub.name(this.sourcePath);
      for (const row of this.rows) if (row.result.drops.length) await dmCall("grant", { path: row.character.path, drops: row.result.drops, source });
      hub.notice("Loot distributed.");
      this.close();
    };
  }
}
