import { beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { kitHub } from "./kit";

/** The kit's inventory scripts, run as the plugin runs them (actions called for a player or the DM). */

const RULES = parse(`
currencies:
  - { id: cp, value: 1 }
  - { id: sp, value: 10 }
  - { id: gp, value: 100 }
capacity: { mode: slots, base: 10, sizes: { Small: 1, Normal: 2 }, defaultSize: Small }
stats: { source: frontmatter, field: stats, names: [Str, Cha], modifier: "floor((x - 10) / 2)" }
trade: { buyback: 50%, tax: 0%, haggle: { roll: "20 + Cha", dc: 15, bonus: 25% } }
bank: { withdrawFee: 10% }
`);

const char = (name: string, inv: string, bank = "") => `---
stats: { Str: 12, Cha: 14 }
---
# ${name}

## Inventory
\`\`\`inventory
${inv}
\`\`\`
${bank ? `\n## Bank\n\`\`\`bank\n${bank}\n\`\`\`\n` : ""}`;

const A = "Players/Arek.md";
const D = "Players/Dara.md";
const S = "Stashes/Caravan.md";
const M = "Town/Forge.md";

let k: ReturnType<typeof kitHub>;
let values: Record<string, unknown>;
const run = (name: string, args: unknown, player: string | null) => k.run(name, args, player);
const inv = (path: string) => ({ kind: "inventory", path });

beforeEach(() => {
  k = kitHub(
    {
      "Object/Catalog.md": `| Name | Price | Size | Category |\n| - | - | - | - |\n| Potion | 5 sp | Small | Consumable |\n| Sword | 1 gp | Normal | Weapon |\n`,
      [A]: char("Arek", `purse: 1 gp\nitems:\n  - { name: Potion, qty: 3 }\n  - { name: Sword, qty: 1, equipped: true }`, `capacity: 4\npurse: 5 gp\nitems: []`),
      [D]: char("Dara", `purse: 0 cp\nitems: []`),
      "Players/00 Template.md": char("T", "items: []"),
      [S]: "# Caravan\n```stash\nname: Caravan\naccess: [Arek]\ncapacity: 5\nitems: []\n```\n",
      [M]: "```merchant\nname: Forge\nstock:\n  - { name: Sword, qty: 2 }\n  - { name: Potion, qty: \"1d1\" }\n```\n",
    },
    { config: { RULES }, active: [A, D] },
  );
  values = k.settings.session.values;
});

describe("characters & stats", () => {
  it("lists characters, ignoring templates", () => {
    expect(k.hub.characters().map((c) => c.name)).toEqual(["Arek", "Dara"]);
  });
  it("reads stats from frontmatter", async () => {
    expect(await k.lib("game").stats(A as never)).toEqual({ Str: 12, Cha: 14 });
  });
});

describe("vault browser visibility", () => {
  it("closest rule wins, default hidden", () => {
    const hub = k.hub;
    hub.settings.vaultAccess = { Lore: true, "Lore/Secrets": false, "Lore/Secrets/Public.md": true };
    expect(hub.isVisible("Lore/Gods.md")).toBe(true);
    expect(hub.isVisible("Lore/Secrets/Plot.md")).toBe(false);
    expect(hub.isVisible("Lore/Secrets/Public.md")).toBe(true);
    expect(hub.isVisible("Players/Arek.md")).toBe(false);
    hub.settings.vaultAccess["/"] = true;
    expect(hub.isVisible("Players/Arek.md")).toBe(true);
  });
});

describe("moves and permissions", () => {
  it("gives an item to another active player", async () => {
    await run("move", { from: inv(A), to: inv(D), index: 0, key: "potion", qty: 2 }, A);
    expect(k.block(A, "inventory").items[0]).toEqual({ name: "Potion", qty: 1 });
    expect(k.block(D, "inventory").items).toEqual([{ name: "Potion", qty: 2 }]);
    expect(k.app.vault.files.get("log.md")).toMatch(/Arek moved 2 × Potion from Arek to Dara/);
  });
  it("tells what it read and wrote", async () => {
    const r = await k.scripts.call("move", { from: inv(A), to: inv(D), index: 0, key: "potion", qty: 1 }, A);
    expect(r.writes.sort()).toEqual([A, D]);
    expect(r.reads).toContain("Object/Catalog.md");
  });
  it("refuses to take from another player's inventory", async () => {
    await expect(run("move", { from: inv(A), to: inv(D), index: 0, key: "potion", qty: 1 }, D)).rejects.toMatchObject({ status: 403 });
  });
  it("refuses giving to an inactive player", async () => {
    k.settings.session.activePlayers = [A];
    await expect(run("move", { from: inv(A), to: inv(D), index: 0, key: "potion", qty: 1 }, A)).rejects.toMatchObject({ status: 403 });
  });
  it("detects stale indexes", async () => {
    await expect(run("move", { from: inv(A), to: inv(D), index: 0, key: "sword", qty: 1 }, A)).rejects.toMatchObject({ status: 409 });
  });
  it("bank only when open, with capacity and withdrawal fee", async () => {
    const toBank = { from: inv(A), to: { kind: "bank", path: A }, index: 0, key: "potion", qty: 3 };
    await expect(run("move", toBank, A)).rejects.toThrow(/bank is not open/);
    // The bank switch is under the town: on its own it stays closed.
    values.bank = true;
    await expect(run("move", toBank, A)).rejects.toThrow(/bank is not open/);
    values.town = true;
    await run("move", toBank, A);
    expect(k.block(A, "bank").items).toEqual([{ name: "Potion", qty: 3 }]);
    // Withdraw 1 gp from the bank: 10% fee.
    await run("pay", { from: { kind: "bank", path: A }, to: inv(A), amount: "1 gp" }, A);
    expect(k.block(A, "bank").purse).toBe("4 gp");
    expect(k.block(A, "inventory").purse).toBe("1 gp 9 sp");
    // This bank sets capacity: 4. 3 potions + a sword (2) is too much.
    await run("equip", { path: A, index: 0, key: "sword", equipped: false }, A);
    await expect(run("move", { from: inv(A), to: { kind: "bank", path: A }, index: 0, key: "sword", qty: 1 }, A)).rejects.toThrow(/full/);
  });
  it("a bank without capacity has no item limit", async () => {
    Object.assign(values, { town: true, bank: true });
    await run("grant", { path: D, drops: [{ item: { name: "Sword", qty: 4 }, label: "Sword" }], source: "test" }, null);
    await run("move", { from: inv(D), to: { kind: "bank", path: D }, index: 0, key: "sword", qty: 4 }, D);
    expect(k.block(D, "bank").items).toEqual([{ name: "Sword", qty: 4 }]);
  });
  it("stash access list and open state are enforced", async () => {
    const put = (who: string) => run("pay", { from: inv(who), to: { kind: "stash", path: S }, amount: "0 gp 1 sp" }, who);
    await expect(put(A)).rejects.toThrow(/not open/);
    Object.assign(values, { stash: true, stashes: [S] });
    await put(A);
    expect(k.block(S, "stash").purse).toBe("1 sp");
    await expect(put(D)).rejects.toThrow(/access/);
  });
  it("blocks overfilling the inventory, but not the DM", async () => {
    await expect(run("move", { from: inv(D), to: inv(A), index: 0, key: "x", qty: 1 }, A)).rejects.toMatchObject({ status: 403 });
    await run("grant", { path: A, drops: [{ item: { name: "Sword", qty: 10 }, label: "Sword" }, { coins: 250, label: "Coins" }], source: "test" }, null);
    const i = k.block(A, "inventory");
    expect(i.items.find((x: { name: string; equipped?: boolean }) => x.name === "Sword" && !x.equipped).qty).toBe(10);
    expect(i.purse).toBe("3 gp 5 sp");
  });
  it("only the DM hands out loot", async () => {
    await expect(run("grant", { path: A, drops: [] }, A)).rejects.toMatchObject({ status: 403 });
  });
});

describe("shops", () => {
  const shops = () => k.settings.state.shops as Record<string, { stock: { name: string; qty: number; equipped?: boolean }[] }>;
  beforeEach(() => Object.assign(values, { town: true, merchants: [M] }));
  it("buys with dice-rolled stock and pays", async () => {
    const shop = (await k.lib("shops").shop(M as never)) as { stock: { qty: number }[] };
    expect(shop.stock[1].qty).toBe(1);
    await run("buy", { merchant: M, index: 0, key: "sword", qty: 1 }, A);
    const i = k.block(A, "inventory");
    expect(i.purse).toBe("0 cp");
    expect(i.items.filter((x: { name: string }) => x.name === "Sword")).toHaveLength(2);
    expect(shops()[M].stock[0].qty).toBe(1);
    await expect(run("buy", { merchant: M, index: 1, key: "potion", qty: 1 }, A)).rejects.toThrow(/Not enough money/);
  });
  it("sells an equipped item straight from its slot", async () => {
    await run("sell", { merchant: M, index: 1, key: "sword", qty: 1 }, A);
    expect(k.block(A, "inventory").items.some((x: { name: string }) => x.name === "Sword")).toBe(false);
    const sold = shops()[M].stock.find((s) => s.name === "Sword");
    expect(sold?.equipped).toBeUndefined();
  });
  it("sells at buyback and haggles once", async () => {
    await run("sell", { merchant: M, index: 0, key: "potion", qty: 2 }, A);
    expect(k.block(A, "inventory").purse).toBe("1 gp 5 sp");
    await expect(run("haggle", { merchant: M }, A)).rejects.toMatchObject({ status: 403 });
    values.haggle = true;
    await run("haggle", { merchant: M }, A);
    await expect(run("haggle", { merchant: M }, A)).rejects.toThrow(/already/);
    // 5 sp * (50% + 25%) = 37.5 -> 37 cp
    await run("sell", { merchant: M, index: 0, key: "potion", qty: 1 }, A);
    expect(k.block(A, "inventory").purse).toBe("1 gp 8 sp 7 cp");
    expect(shops()[M].stock.find((s) => s.name === "Potion")?.qty).toBe(4);
    // The DM resets the haggle results.
    await run("haggle", { reset: true }, null);
    await run("haggle", { merchant: M }, A);
  });
  it("several switches can be on at once", async () => {
    values.bank = true;
    await run("sell", { merchant: M, index: 0, key: "potion", qty: 1 }, A);
    await run("pay", { from: inv(A), to: { kind: "bank", path: A }, amount: "5 sp" }, A);
    expect(k.block(A, "bank").purse).toBe("5 gp 5 sp");
    await expect(run("pay", { from: inv(A), to: { kind: "stash", path: S }, amount: "1 cp" }, A)).rejects.toThrow(/not open/);
  });
  it("closed merchants refuse players", async () => {
    values.merchants = [];
    await expect(run("buy", { merchant: M, index: 0, key: "sword", qty: 1 }, A)).rejects.toMatchObject({ status: 403 });
  });
  it("closing the town closes its merchants", async () => {
    values.town = false;
    await expect(run("buy", { merchant: M, index: 0, key: "sword", qty: 1 }, A)).rejects.toMatchObject({ status: 403 });
  });
  it("the inventory action shows what is open", async () => {
    values.bank = true;
    const data = (await run("inventory", {}, A)) as { me: { purse: string; items: unknown[] }; bank: unknown; shops: { name: string; sell: unknown[] }[]; others: { name: string }[]; money: boolean };
    expect(data.me.purse).toBe("1 gp");
    expect(data.me.items).toHaveLength(2);
    expect(data.bank).not.toBeNull();
    expect(data.shops.map((s) => s.name)).toEqual(["Forge"]);
    expect(data.shops[0].sell).toEqual(["2 sp 5 cp", "5 sp"]);
    expect(data.others.map((o) => o.name)).toEqual(["Dara"]);
    expect(data.money).toBe(true);
  });
});
