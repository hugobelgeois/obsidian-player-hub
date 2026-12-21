/**
 * Action "loot-roll": the DM rolls a loot table for every active player (the loot block's button);
 * a window shows the results, which the DM can edit or roll again before "Distribute" hands them
 * out (the "grant" action). Args: { note: path, source: the block's YAML }.
 */
import { Modal, parseYaml } from "obsidian";
import type { CharacterRef } from "../../scripts/api";
import { catalog, loadLinks, rules, stats } from "../lib/game";
import { parseLootTable, rollLoot, type LootResult, type LootTable } from "../lib/loot";
import { entryKey, entryName } from "../lib/items";
import { formatAmount, parseAmount } from "../lib/money";
import { dmCall } from "../lib/ui";

export async function run(args: { note?: string; source?: string; block?: { note: string; source: string } }, player: string | null) {
  if (player !== null) throw hub.error("Only the DM rolls loot.", 403);
  const note = args.note ?? args.block?.note;
  const source = args.source ?? args.block?.source;
  if (!note || source === undefined) throw hub.error("Which loot table?");
  if (!hub.active().length) throw hub.error("No active players. Link a phone to a character in the DM view.");
  const t = parseLootTable(parseYaml(source) ?? {}, rules());
  new LootModal(t, note).open();
  return null;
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
      this.contentEl.setText("No active players. Link a phone to a character in the DM view.");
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
    await loadLinks(this.rows.flatMap((x) => x.result.drops.flatMap((d) => d.item ?? [])));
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
