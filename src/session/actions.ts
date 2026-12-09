import { TFile, normalizePath, parseYaml } from "obsidian";
import type { Hub } from "../hub";
import type { ContainerBlock } from "../model/blocks";
import { evaluate } from "../model/expr";
import { addItem, assertCapacity, entryKey, entryName, removeItem, type StackEntry } from "../model/items";
import { adjustPurse, coinsValue, formatAmount, parseAmount } from "../model/money";
import type { LootDrop } from "../model/loot";
import { buyPrice, parseMerchant, rollStock, sellPrice, type Merchant } from "../model/trade";
import { withdrawNet } from "../model/bank";
import { findBlocks } from "../vault/markdown";
import { autoSlot, equipInSlot, SlotError, unequip } from "../model/equipment";

export type Actor = { kind: "dm" } | { kind: "player"; characterPath: string };

export interface Loc {
  kind: "inventory" | "bank" | "stash";
  path: string;
}

export type Action =
  | { type: "move"; from: Loc; to: Loc; index: number; key: string; qty: number }
  | { type: "money"; from: Loc; to: Loc; amount: string }
  /**
   * `slot`: where to equip it (default: a free slot its type allows). `from`: the slot it leaves,
   * for a line with one unit in each of several slots (also when unequipping just that unit).
   */
  | { type: "equip"; path: string; index: number; key: string; equipped: boolean; slot?: string; from?: string }
  | { type: "buy"; merchant: string; index: number; key: string; qty: number }
  | { type: "sell"; merchant: string; index: number; key: string; qty: number }
  | { type: "haggle"; merchant: string }
  | { type: "grant"; path: string; drops: LootDrop[]; source: string };

export class ActionError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export interface ActionResult {
  message: string;
}

/**
 * Validates and applies every change made through the plugin (phone or DM UI).
 * Actions run one at a time; each write re-reads the note so hand edits are never lost.
 */
export class Actions {
  private queue: Promise<unknown> = Promise.resolve();
  /** Last log lines, newest first, for the DM view. */
  recent: string[] = [];

  constructor(private hub: Hub) {}

  run(actor: Actor, action: Action): Promise<ActionResult> {
    const p = this.queue.then(async () => {
      const r = await this.apply(actor, action);
      await this.updateSheets(actor, action);
      return r;
    });
    this.queue = p.catch(() => undefined);
    return p;
  }

  /** Character sheets whose equipped items may have changed. */
  private async updateSheets(actor: Actor, a: Action) {
    const paths = new Set<string>();
    if (a.type === "sell" && actor.kind === "player") paths.add(actor.characterPath);
    if (a.type === "equip") paths.add(a.path);
    if (a.type === "move") for (const l of [a.from, a.to]) if (l.kind === "inventory") paths.add(l.path);
    for (const path of paths) {
      try {
        await this.hub.equipment.applySheet(path);
      } catch (e) {
        console.error("Player Hub: sheet update failed", e);
      }
    }
  }

  // ---------- permissions ----------

  private get session() {
    return this.hub.settings.session;
  }

  private who(actor: Actor): string {
    return actor.kind === "dm" ? "DM" : this.hub.characterName(actor.characterPath);
  }

  private async checkLoc(actor: Actor, loc: Loc, role: "from" | "to", other?: Loc): Promise<void> {
    if (actor.kind === "dm") return;
    const me = actor.characterPath;
    const deny = (why: string) => {
      throw new ActionError(why, 403);
    };
    if (loc.kind === "inventory") {
      if (loc.path === me) return;
      const giving = role === "to" && other?.kind === "inventory" && other.path === me;
      if (giving && this.session.activePlayers.includes(loc.path)) return;
      deny("You can only change your own inventory.");
    }
    if (loc.kind === "bank") {
      if (loc.path !== me) deny("You can only use your own bank.");
      if (!this.hub.modeOpen("bank")) deny("The bank is not open.");
      return;
    }
    if (loc.kind === "stash") {
      if (!this.hub.modeOpen("stash") || !this.session.stashes.includes(loc.path)) deny("This stash is not open.");
      const stash = await this.hub.readContainer(loc.path, "stash");
      if (!this.hub.stashAllows(stash, me)) deny("You don't have access to this stash.");
    }
  }

  private checkShop(actor: Actor, merchant: string) {
    if (actor.kind === "dm") return;
    if (!this.hub.modeOpen("town") || !this.session.merchants.includes(merchant))
      throw new ActionError("This merchant is not open.", 403);
  }

  private label(loc: Loc, c?: ContainerBlock): string {
    const n = this.hub.characterName(loc.path);
    if (loc.kind === "inventory") return n;
    if (loc.kind === "bank") return `${n}'s bank`;
    return c?.name ?? n;
  }

  // ---------- shops ----------

  async readMerchant(path: string): Promise<Merchant> {
    const text = await this.hub.app.vault.cachedRead(this.hub.file(path));
    const block = findBlocks(text, "merchant")[0];
    if (!block) throw new ActionError(`No merchant block in ${path}.`, 404);
    let raw: unknown;
    try {
      raw = parseYaml(block.body);
    } catch (e) {
      throw new ActionError(`Invalid YAML in the merchant block: ${(e as Error).message}`);
    }
    return parseMerchant(raw, this.hub.rules, this.hub.characterName(path));
  }

  /** The merchant with its session stock (rolled when the shop is first opened). */
  async shop(path: string): Promise<Merchant> {
    const m = await this.readMerchant(path);
    let state = this.session.shops[path];
    if (!state) {
      const rolled = rollStock(m, Math.random);
      state = { stock: rolled.stock as unknown as Record<string, unknown>[], purse: m.purse };
      this.session.shops[path] = state;
      await this.hub.saveSettings();
    }
    return { ...m, stock: state.stock as never, purse: state.purse, rolled: true };
  }

  async restock(path: string): Promise<void> {
    delete this.session.shops[path];
    await this.shop(path);
    this.hub.trigger("session");
  }

  // ---------- apply ----------

  private async apply(actor: Actor, a: Action): Promise<ActionResult> {
    const rules = this.hub.rules;
    const lookup = this.hub.lookup;
    switch (a.type) {
      case "move": {
        if (!(a.qty > 0)) throw new ActionError("Quantity must be positive.");
        if (a.from.kind === a.to.kind && a.from.path === a.to.path) throw new ActionError("Same place.");
        await this.checkLoc(actor, a.from, "from", a.to);
        await this.checkLoc(actor, a.to, "to", a.from);
        // Dry run on current content.
        const src = await this.hub.readContainer(a.from.path, a.from.kind);
        const { removed } = this.tryRemove(src, a.index, a.key, a.qty);
        const dst = await this.hub.readContainer(a.to.path, a.to.kind);
        if (actor.kind !== "dm") this.capacity(addItem(dst, removed), a.to);
        // Write.
        await this.hub.writeContainer(a.from.path, a.from.kind, (c) => this.tryRemove(c, a.index, a.key, a.qty).container);
        await this.hub.writeContainer(a.to.path, a.to.kind, (c) => {
          const next = { ...c, ...addItem(c, removed) };
          if (actor.kind !== "dm") this.capacity(next, a.to);
          return next;
        });
        const name = entryName(removed, lookup(entryKey(removed)));
        return this.done(actor, `moved ${a.qty} × ${name} from ${this.label(a.from, src)} to ${this.label(a.to, dst)}`);
      }

      case "money": {
        await this.checkLoc(actor, a.from, "from", a.to);
        await this.checkLoc(actor, a.to, "to", a.from);
        let amount: number;
        try {
          amount = parseAmount(rules, a.amount);
        } catch (e) {
          throw new ActionError((e as Error).message);
        }
        if (!(amount > 0)) throw new ActionError("Amount must be positive.");
        const fee = a.from.kind === "bank" && a.to.kind !== "bank" ? withdrawNet(rules, amount).fee : 0;
        const src = await this.hub.readContainer(a.from.path, a.from.kind);
        this.pay(src, amount);
        const dst = await this.hub.readContainer(a.to.path, a.to.kind);
        if (actor.kind !== "dm") this.capacity({ ...dst, purse: adjustPurse(rules, dst.purse, amount - fee) }, a.to);
        await this.hub.writeContainer(a.from.path, a.from.kind, (c) => ({ ...c, purse: this.pay(c, amount) }));
        await this.hub.writeContainer(a.to.path, a.to.kind, (c) => ({ ...c, purse: adjustPurse(rules, c.purse, amount - fee) }));
        const feeText = fee ? ` (fee ${formatAmount(rules, fee)})` : "";
        return this.done(actor, `moved ${formatAmount(rules, amount)} from ${this.label(a.from, src)} to ${this.label(a.to, dst)}${feeText}`);
      }

      case "equip": {
        await this.checkLoc(actor, { kind: "inventory", path: a.path }, "from");
        const eq = this.hub.equipment;
        const typeOf = await eq.typeResolver((await this.hub.readContainer(a.path, "inventory")).items);
        let name = "";
        let where = "";
        await this.hub.writeContainer(a.path, "inventory", (c) => {
          const line = c.items[a.index];
          if (!line || entryKey(line) !== a.key) throw new ActionError("The inventory changed, please retry.", 409);
          name = entryName(line, lookup(a.key));
          let items: StackEntry[];
          try {
            const type = eq.hasSlots ? typeOf(line) : undefined;
            if (a.equipped && type) {
              const slot = a.slot ?? autoSlot(c.items, type, typeOf)!;
              items = equipInSlot(c.items, a.index, slot, typeOf, a.from);
              where = this.hub.settings.equipment.slots.find((s) => s.id === slot)?.name ?? slot;
            } else if (a.equipped) {
              if (a.slot) throw new ActionError(`${name} has no equipment type that fits a slot.`);
              items = c.items.map((e) => ({ ...e }));
              if (line.qty > 1) {
                // Equip one unit out of a stack.
                items[a.index].qty -= 1;
                items.splice(a.index + 1, 0, { ...line, qty: 1, equipped: true });
              } else items[a.index].equipped = true;
            } else items = unequip(c.items, a.index, a.from);
          } catch (e) {
            if (e instanceof SlotError) throw new ActionError(e.message);
            throw e;
          }
          const next = { ...c, items };
          if (actor.kind !== "dm" && !a.equipped) this.capacity(next, { kind: "inventory", path: a.path });
          return next;
        });
        return this.done(actor, `${a.equipped ? "equipped" : "unequipped"} ${name}${where ? ` (${where})` : ""}`);
      }

      case "buy": {
        if (actor.kind === "dm") throw new ActionError("Buying is done by players.");
        this.checkShop(actor, a.merchant);
        if (!(a.qty > 0)) throw new ActionError("Quantity must be positive.");
        const me = actor.characterPath;
        const shop = await this.shop(a.merchant);
        const line = shop.stock[a.index];
        if (!line || entryKey(line) !== a.key) throw new ActionError("The shop changed, please retry.", 409);
        if (line.qty < a.qty) throw new ActionError(`Only ${line.qty} in stock.`);
        const unit = buyPrice(rules, shop, line, lookup);
        if (unit === undefined) throw new ActionError("This item has no price.");
        const total = unit * a.qty;
        const inv = await this.hub.readContainer(me, "inventory");
        const { price: _p, ...template } = line;
        const bought: StackEntry = { ...template, qty: a.qty };
        this.pay(inv, total);
        this.capacity({ ...addItem(inv, bought), purse: adjustPurse(rules, inv.purse, -total) }, { kind: "inventory", path: me });
        await this.hub.writeContainer(me, "inventory", (c) => ({ ...addItem(c, bought), purse: this.pay(c, total) }));
        const st = this.session.shops[a.merchant];
        st.stock[a.index] = { ...st.stock[a.index], qty: line.qty - a.qty };
        if (st.purse !== null) st.purse += total;
        await this.hub.saveSettings();
        this.hub.trigger("session");
        const name = entryName(line, lookup(a.key));
        return this.done(actor, `bought ${a.qty} × ${name} from ${shop.name} for ${formatAmount(rules, total)}`);
      }

      case "sell": {
        if (actor.kind === "dm") throw new ActionError("Selling is done by players.");
        this.checkShop(actor, a.merchant);
        if (!(a.qty > 0)) throw new ActionError("Quantity must be positive.");
        const me = actor.characterPath;
        const shop = await this.shop(a.merchant);
        const inv = await this.hub.readContainer(me, "inventory");
        const line = inv.items[a.index];
        if (!line || entryKey(line) !== a.key) throw new ActionError("The inventory changed, please retry.", 409);
        const haggled = !!this.session.haggled[`${me}|${a.merchant}`];
        const unit = sellPrice(rules, shop, line, lookup, haggled);
        if (unit === undefined) throw new ActionError(`${shop.name} doesn't buy this item.`);
        const total = unit * a.qty;
        const st = this.session.shops[a.merchant];
        if (st.purse !== null && st.purse < total) throw new ActionError(`${shop.name} can't afford it (${formatAmount(rules, st.purse)} left).`);
        this.tryRemove(inv, a.index, a.key, a.qty);
        let removed: StackEntry | undefined;
        await this.hub.writeContainer(me, "inventory", (c) => {
          const r = this.tryRemove(c, a.index, a.key, a.qty);
          removed = r.removed;
          return { ...r.container, purse: adjustPurse(rules, c.purse, total) };
        });
        // The merchant now stocks it (resold at the normal price).
        const existing = st.stock.findIndex((s) => entryKey(s as StackEntry) === a.key);
        if (existing >= 0) st.stock[existing] = { ...st.stock[existing], qty: Number(st.stock[existing].qty) + a.qty };
        else st.stock.push({ ...removed!, qty: a.qty });
        if (st.purse !== null) st.purse -= total;
        await this.hub.saveSettings();
        this.hub.trigger("session");
        const name = entryName(line, lookup(a.key));
        return this.done(actor, `sold ${a.qty} × ${name} to ${shop.name} for ${formatAmount(rules, total)}`);
      }

      case "haggle": {
        if (actor.kind === "dm") throw new ActionError("Haggling is done by players.");
        this.checkShop(actor, a.merchant);
        const h = rules.trade.haggle;
        if (!h || !this.session.haggle) throw new ActionError("Haggling is not allowed right now.", 403);
        const key = `${actor.characterPath}|${a.merchant}`;
        if (key in this.session.haggled) throw new ActionError("You already haggled with this merchant.");
        const stats = await this.hub.stats(actor.characterPath);
        const vars: Record<string, number> = {};
        for (const [k, v] of Object.entries(stats)) vars[k] = this.modifier(v);
        let total: number;
        try {
          total = evaluate(h.roll, { vars });
        } catch (e) {
          throw new ActionError(`Haggle roll: ${(e as Error).message}`);
        }
        const ok = total >= h.dc;
        this.session.haggled[key] = ok;
        await this.hub.saveSettings();
        const shop = await this.shop(a.merchant);
        return this.done(actor, `haggled with ${shop.name}: ${total} vs ${h.dc}, ${ok ? "success" : "failure"}`);
      }

      case "grant": {
        if (actor.kind !== "dm") throw new ActionError("Only the DM can hand out loot.", 403);
        let coins = 0;
        const items: StackEntry[] = [];
        for (const d of a.drops) {
          if (d.coins) coins += d.coins;
          if (d.item && d.item.qty > 0) items.push(d.item);
        }
        await this.hub.writeContainer(a.path, "inventory", (c) => {
          let next: ContainerBlock = { ...c };
          for (const it of items) next = { ...next, ...addItem(next, it) };
          if (coins) next.purse = adjustPurse(rules, next.purse, coins);
          return next;
        });
        const parts = items.map((i) => `${i.qty} × ${entryName(i, lookup(entryKey(i)))}`);
        if (coins) parts.push(formatAmount(rules, coins));
        return this.done(actor, `gave ${this.hub.characterName(a.path)} ${parts.join(", ") || "nothing"} (${a.source})`);
      }
    }
  }

  private modifier(v: number): number {
    return evaluate(this.hub.rules.stats.modifier, { vars: { x: v } });
  }

  private tryRemove(c: ContainerBlock, index: number, key: string, qty: number) {
    try {
      const r = removeItem(c, { index, key }, qty);
      return { container: { ...c, ...r.container }, removed: r.removed };
    } catch (e) {
      throw new ActionError((e as Error).message, 409);
    }
  }

  private pay(c: ContainerBlock, amount: number) {
    try {
      return adjustPurse(this.hub.rules, c.purse, -amount);
    } catch (e) {
      throw new ActionError((e as Error).message);
    }
  }

  private capacity(c: ContainerBlock, loc: Loc) {
    try {
      assertCapacity(this.hub.rules, c, this.hub.lookup, this.hub.capacityOf(c), this.label(loc, c));
    } catch (e) {
      throw new ActionError((e as Error).message);
    }
  }

  private async done(actor: Actor, text: string): Promise<ActionResult> {
    const line = `${this.who(actor)} ${text}`;
    this.recent.unshift(`${new Date().toLocaleTimeString()} · ${line}`);
    this.recent.length = Math.min(this.recent.length, 50);
    await this.appendLog(line);
    this.hub.trigger("log", line);
    return { message: line.charAt(0).toUpperCase() + line.slice(1) };
  }

  private async appendLog(line: string) {
    const path = normalizePath(this.hub.settings.logPath);
    if (!path) return;
    const vault = this.hub.app.vault;
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const entry = `- ${stamp} · ${line}\n`;
    const f = vault.getAbstractFileByPath(path);
    if (f instanceof TFile) await vault.process(f, (t) => (t.endsWith("\n") || t === "" ? t : t + "\n") + entry);
    else {
      const dir = path.split("/").slice(0, -1).join("/");
      if (dir && !vault.getAbstractFileByPath(dir)) await vault.createFolder(dir);
      await vault.create(path, `# Inventory log\n\n${entry}`);
    }
  }

  /** Value of a container's purse, for display. */
  purseValue(c: ContainerBlock): number {
    return coinsValue(this.hub.rules, c.purse);
  }
}
