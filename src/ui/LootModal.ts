import { Modal, Notice } from "obsidian";
import type { Hub, CharacterRef } from "../hub";
import type { Actions } from "../session/actions";
import { rollLoot, type LootResult, type LootTable } from "../model/loot";
import { formatAmount, parseAmount } from "../model/money";
import { entryKey, entryName } from "../model/items";

interface Row {
  character: CharacterRef;
  stats: Record<string, number>;
  result: LootResult;
}

/** Rolls a loot table for every active character; the DM can edit before distributing. */
export class LootModal extends Modal {
  private rows: Row[] = [];

  constructor(private hub: Hub, private actions: Actions, private table: LootTable, private sourcePath: string) {
    super(hub.app);
  }

  async onOpen() {
    this.titleEl.setText(`Loot: ${this.hub.characterName(this.sourcePath)}`);
    const chars = this.hub.activeCharacters();
    if (!chars.length) {
      this.contentEl.setText("No active players. Tick them in the DM Session view.");
      return;
    }
    for (const c of chars) {
      const stats = await this.hub.stats(c.path);
      this.rows.push({ character: c, stats, result: rollLoot(this.table, this.hub.rules, stats, Math.random) });
    }
    this.draw();
  }

  private draw() {
    const el = this.contentEl;
    el.empty();
    el.addClass("player-hub-loot");
    const rules = this.hub.rules;
    for (const row of this.rows) {
      const r = row.result;
      const card = el.createDiv({ cls: "player-hub-block" });
      const head = card.createDiv({ cls: "player-hub-head" });
      head.createSpan({ cls: "player-hub-title", text: row.character.name });
      const statText = r.stat ? (r.statValue !== undefined ? `${r.stat} ${r.statValue} (${r.modifier >= 0 ? "+" : ""}${r.modifier})` : `${r.stat}: not found`) : "no stat";
      head.createSpan({ cls: "player-hub-muted", text: `Roll ${r.roll} + ${r.modifier} = ${r.total} · ${statText} · ${r.draws} draw(s)` });
      const reroll = head.createEl("button", { text: "Reroll" });
      reroll.onclick = () => {
        row.result = rollLoot(this.table, rules, row.stats, Math.random);
        this.draw();
      };
      if (!r.drops.length) card.createDiv({ cls: "player-hub-muted", text: "Nothing." });
      r.drops.forEach((d, i) => {
        const line = card.createDiv({ cls: "player-hub-loot-row" });
        if (d.coins !== undefined) {
          line.createSpan({ text: "Coins: " });
          const input = line.createEl("input", { type: "text", value: formatAmount(rules, d.coins) });
          input.onchange = () => {
            try {
              d.coins = Math.max(0, Math.round(parseAmount(rules, input.value)));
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
          line.createSpan({ text: ` × ${entryName(item, this.hub.lookup(entryKey(item)))}` });
          if (!this.hub.lookup(entryKey(item))) line.createSpan({ cls: "player-hub-tag is-unknown", text: "not in catalog" });
        }
        const del = line.createEl("button", { text: "✕", attr: { "aria-label": "Remove" } });
        del.onclick = () => {
          r.drops.splice(i, 1);
          this.draw();
        };
      });
    }
    const btns = el.createDiv({ cls: "player-hub-buttons" });
    const all = btns.createEl("button", { text: "Reroll all" });
    all.onclick = () => {
      for (const row of this.rows) row.result = rollLoot(this.table, rules, row.stats, Math.random);
      this.draw();
    };
    const go = btns.createEl("button", { cls: "mod-cta", text: "Distribute" });
    go.onclick = async () => {
      go.disabled = true;
      const source = this.hub.characterName(this.sourcePath);
      for (const row of this.rows) {
        if (!row.result.drops.length) continue;
        try {
          await this.actions.run({ kind: "dm" }, { type: "grant", path: row.character.path, drops: row.result.drops, source });
        } catch (e) {
          new Notice(`${row.character.name}: ${(e as Error).message}`);
        }
      }
      new Notice("Loot distributed.");
      this.close();
    };
  }

}
