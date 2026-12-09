import { Modal, Notice, Setting, TFile, normalizePath, parseYaml } from "obsidian";
import type { Hub } from "../hub";
import { serializeContainerBlock, emptyContainer, type ContainerBlock } from "../model/blocks";
import { addItem, type StackEntry } from "../model/items";
import { findBlocks, findSection, parseTables, upsertBlock } from "../vault/markdown";

const QTY_COLS = ["qty", "quantity", "qté", "qte", "quantité", "quantite", "nb", "count"];
const NAME_COLS = ["name", "item", "nom", "objet"];

interface ItemNote {
  path: string;
  content: string;
}

interface Plan {
  path: string;
  name: string;
  before: string;
  after: string;
  notes: ItemNote[];
  summary: string[];
}

interface Options {
  equipmentHeadings: string[];
  statblockLang: string;
}

/**
 * Converts existing character notes to the plugin's blocks:
 * - the inventory section's table becomes an `inventory` block;
 * - statblocks in the equipment section become item notes (embedded back in place) and equipped items;
 * - statblocks in the bank section become item notes and bank items.
 * Shows every change before writing.
 */
export class MigrationModal extends Modal {
  private opts: Options = { equipmentHeadings: ["Equipment", "Equipement", "Équipement"], statblockLang: "statblock" };
  private plans: Plan[] = [];

  constructor(private hub: Hub) {
    super(hub.app);
  }

  onOpen() {
    this.titleEl.setText("Migrate player notes");
    this.drawOptions();
  }

  private drawOptions() {
    const el = this.contentEl;
    el.empty();
    el.createEl("p", {
      text: `For each character in "${this.hub.settings.playersFolder || "(vault root)"}", the inventory table becomes an inventory block, and item statblocks become notes in "${this.hub.settings.objectFolder}/Equipment". You review every change before anything is written.`,
    });
    new Setting(el)
      .setName("Equipment headings")
      .setDesc("Statblocks under these headings become equipped items. Comma separated.")
      .addText((t) => t.setValue(this.opts.equipmentHeadings.join(", ")).onChange((v) => (this.opts.equipmentHeadings = v.split(",").map((x) => x.trim()).filter(Boolean))));
    new Setting(el)
      .setName("Item block language")
      .setDesc("Code blocks of this language with a `name` are treated as items.")
      .addText((t) => t.setValue(this.opts.statblockLang).onChange((v) => (this.opts.statblockLang = v.trim())));
    new Setting(el).addButton((b) => b.setCta().setButtonText("Preview").onClick(() => void this.preview()));
  }

  private async preview() {
    this.plans = [];
    const reserved = new Map<string, string>();
    for (const c of this.hub.characters()) {
      const f = this.hub.file(c.path);
      const text = await this.app.vault.read(f);
      this.plans.push(await this.plan(c.path, c.name, text, reserved));
    }
    this.drawPreview();
  }

  private async plan(path: string, name: string, text: string, reserved: Map<string, string>): Promise<Plan> {
    const rules = this.hub.rules;
    const summary: string[] = [];
    const notes: ItemNote[] = [];
    let after = text;
    const invHeadings = this.hub.headingsFor("inventory");
    const bankHeadings = this.hub.headingsFor("bank");
    let inv: ContainerBlock = emptyContainer("inventory");
    let bank: ContainerBlock = emptyContainer("bank");
    const hasInv = findBlocks(text, "inventory").length > 0;
    const hasBank = findBlocks(text, "bank").length > 0;

    const extract = async (headings: string[], onItem: (e: StackEntry) => void, embed: boolean) => {
      const sec = findSection(after, headings) ?? findSection(after, headings, 3);
      if (!sec) return;
      const blocks = findBlocks(after.slice(sec.bodyStart, sec.end), this.opts.statblockLang).map((b) => ({ ...b, start: b.start + sec.bodyStart, end: b.end + sec.bodyStart }));
      for (const b of blocks.reverse()) {
        let data: Record<string, unknown>;
        try {
          data = parseYaml(b.body) ?? {};
        } catch {
          continue;
        }
        if (!data.name) continue;
        const itemName = String(data.name).replace(/[\\/:*?"<>|#^[\]]/g, "-");
        const notePath = await this.itemNotePath(itemName, name, b.body, reserved);
        if (!this.app.vault.getAbstractFileByPath(notePath) && !notes.some((n) => n.path === notePath))
          notes.push({ path: notePath, content: `---\nprice:\nrarity:\ncategory:\n---\n\`\`\`${this.opts.statblockLang}\n${b.body}\n\`\`\`\n` });
        const base = notePath.split("/").pop()!.replace(/\.md$/, "");
        onItem({ ref: `[[${base}]]`, qty: 1 });
        const replacement = embed ? `![[${base}]]\n` : "";
        after = after.slice(0, b.start) + replacement + after.slice(b.end);
        summary.push(`${embed ? "Equipment" : "Bank"} statblock “${data.name}” → ${notePath}`);
      }
    };

    if (!hasInv) await extract(this.opts.equipmentHeadings, (e) => (inv = { ...inv, ...addItem(inv, { ...e, equipped: true }) }), true);
    if (!hasBank) await extract(bankHeadings, (e) => (bank = { ...bank, ...addItem(bank, e) }), false);

    if (!hasInv) {
      const sec = findSection(after, invHeadings);
      if (sec) {
        const body = after.slice(sec.bodyStart, sec.end);
        for (const t of parseTables(body)) {
          const nameCol = t.headers.find((h) => NAME_COLS.includes(h.trim().toLowerCase()));
          if (!nameCol) continue;
          const qtyCol = t.headers.find((h) => QTY_COLS.includes(h.trim().toLowerCase()));
          for (const row of t.rows) {
            const n = row[nameCol]?.trim();
            if (!n) continue;
            const q = qtyCol ? parseFloat(row[qtyCol]) : 1;
            const entry: StackEntry = /^\[\[.*\]\]$/.test(n) ? { ref: n, qty: isNaN(q) ? 1 : q } : { name: n, qty: isNaN(q) ? 1 : q };
            for (const [h, v] of Object.entries(row)) if (h !== nameCol && h !== qtyCol && v) entry[h.toLowerCase()] = v;
            inv = { ...inv, ...addItem(inv, entry) };
            summary.push(`Table row “${n}” ×${entry.qty} → inventory`);
          }
          // Remove the table: it's now in the block.
          const start = sec.bodyStart + t.start;
          const tableText = body.slice(t.start).split("\n");
          let len = 0;
          for (const line of tableText) {
            if (!line.includes("|")) break;
            len += line.length + 1;
          }
          after = after.slice(0, start) + after.slice(start + len);
          break;
        }
      }
      after = upsertBlock(after, "inventory", serializeContainerBlock(inv, rules), invHeadings, invHeadings[0]);
      summary.push(`Inventory block (${inv.items.length} line(s))`);
    }
    if (!hasBank) {
      after = upsertBlock(after, "bank", serializeContainerBlock(bank, rules), bankHeadings, bankHeadings[0]);
      summary.push(`Bank block (${bank.items.length} item(s))`);
    }
    if (hasInv && hasBank) summary.push("Already migrated.");
    return { path, name, before: text, after, notes, summary };
  }

  private async itemNotePath(itemName: string, owner: string, body: string, reserved: Map<string, string>): Promise<string> {
    const folder = normalizePath(`${this.hub.settings.objectFolder}/Equipment`);
    const same = (p: string, existingBody: string) => existingBody.trim() === body.trim();
    for (const candidate of [itemName, `${itemName} (${owner})`]) {
      const p = `${folder}/${candidate}.md`;
      const r = reserved.get(p);
      if (r !== undefined) {
        if (same(p, r)) return p;
        continue;
      }
      const f = this.app.vault.getAbstractFileByPath(p);
      if (f instanceof TFile) {
        const existing = findBlocks(await this.app.vault.read(f), this.opts.statblockLang)[0]?.body ?? "";
        if (same(p, existing)) return p;
        continue;
      }
      reserved.set(p, body);
      return p;
    }
    let i = 2;
    while (reserved.has(`${folder}/${itemName} (${owner} ${i}).md`)) i++;
    const p = `${folder}/${itemName} (${owner} ${i}).md`;
    reserved.set(p, body);
    return p;
  }

  private drawPreview() {
    const el = this.contentEl;
    el.empty();
    const changed = this.plans.filter((p) => p.before !== p.after || p.notes.length);
    if (!changed.length) {
      el.createEl("p", { text: "Nothing to migrate." });
      return;
    }
    for (const p of this.plans) {
      const d = el.createEl("details", { cls: "player-hub-migrate" });
      d.createEl("summary", { text: `${p.name}: ${p.summary.length} change(s)` });
      const ul = d.createEl("ul");
      for (const s of p.summary) ul.createEl("li", { text: s });
      if (p.before !== p.after) d.createEl("pre", { cls: "player-hub-pre", text: p.after });
    }
    el.createEl("p", { cls: "player-hub-muted", text: "Tip: commit your vault first, so you can review the diff in git." });
    new Setting(el)
      .addButton((b) => b.setButtonText("Back").onClick(() => this.drawOptions()))
      .addButton((b) =>
        b
          .setCta()
          .setButtonText(`Migrate ${changed.length} note(s)`)
          .onClick(async () => {
            b.setDisabled(true);
            await this.apply(changed);
          }),
      );
  }

  private async apply(plans: Plan[]) {
    const vault = this.app.vault;
    for (const p of plans) {
      for (const n of p.notes) {
        const dir = n.path.split("/").slice(0, -1).join("/");
        if (dir && !vault.getAbstractFileByPath(dir)) await vault.createFolder(dir).catch(() => undefined);
        if (!vault.getAbstractFileByPath(n.path)) await vault.create(n.path, n.content);
      }
      const f = this.hub.file(p.path);
      let skipped = false;
      await vault.process(f, (current) => {
        if (current !== p.before) {
          skipped = true;
          return current;
        }
        return p.after;
      });
      if (skipped) new Notice(`${p.name} changed during migration: skipped. Run it again.`);
    }
    await this.hub.rebuildCatalog();
    new Notice(`Migrated ${plans.length} note(s).`);
    this.close();
  }
}
