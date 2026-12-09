import { beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { mockApp } from "./mocks/obsidian";
import { Hub } from "../src/hub";
import { Actions, type Actor } from "../src/session/actions";
import { MODULE_IDS, DEFAULT_SETTINGS, type HubSettings } from "../src/settings";
import { findBlocks } from "../src/vault/markdown";

const RULESET = `
currencies:
  - { id: cp, value: 1 }
  - { id: sp, value: 10 }
  - { id: gp, value: 100 }
capacity: { mode: slots, base: 10, sizes: { Small: 1, Normal: 2 }, defaultSize: Small }
stats: { source: frontmatter, field: stats, names: [Str, Cha], modifier: "floor((x - 10) / 2)" }
trade: { buyback: 50%, tax: 0%, haggle: { roll: "20 + Cha", dc: 15, bonus: 25% } }
bank: { withdrawFee: 10% }
pages:
  - { type: character, headings: [""] }
  - { type: inventory, headings: [Inventory] }
  - { type: bank, headings: [Bank] }
`;

const char = (name: string, inv: string, bank = "") => `---
stats: { Str: 12, Cha: 14 }
---
# ${name}

## Inventory
\`\`\`inventory
${inv}
\`\`\`
${bank ? `\n## Bank\n\`\`\`bank\n${bank}\n\`\`\`\n` : ""}`;

let app: ReturnType<typeof mockApp>;
let hub: Hub;
let actions: Actions;
const A = "Players/Arek.md";
const D = "Players/Dara.md";
const S = "Stashes/Caravan.md";
const M = "Town/Forge.md";
const arek: Actor = { kind: "player", characterPath: A };
const dara: Actor = { kind: "player", characterPath: D };
const dm: Actor = { kind: "dm" };

function block(path: string, lang: string) {
  return parse(findBlocks(app.vault.files.get(path)!, lang)[0].body);
}

beforeEach(async () => {
  app = mockApp({
    "ruleset.yaml": RULESET,
    "Object/Catalog.md": `| Name | Price | Size | Category |\n| - | - | - | - |\n| Potion | 5 sp | Small | Consumable |\n| Sword | 1 gp | Normal | Weapon |\n`,
    [A]: char("Arek", `purse: 1 gp\nitems:\n  - { name: Potion, qty: 3 }\n  - { name: Sword, qty: 1, equipped: true }`, `capacity: 4\npurse: 5 gp\nitems: []`),
    [D]: char("Dara", `purse: 0 cp\nitems: []`),
    "Players/00 Template.md": char("T", "items: []"),
    [S]: "# Caravan\n```stash\nname: Caravan\naccess: [Arek]\ncapacity: 5\nitems: []\n```\n",
    [M]: "```merchant\nname: Forge\nstock:\n  - { name: Sword, qty: 2 }\n  - { name: Potion, qty: \"1d1\" }\n```\n",
  });
  const settings: HubSettings = structuredClone({ ...DEFAULT_SETTINGS, modules: [...MODULE_IDS], playersFolder: "Players", logPath: "log.md" });
  settings.session.activePlayers = [A, D];
  hub = new Hub(app as never, settings, async () => {});
  await hub.importRules("ruleset.yaml");
  expect(hub.rulesError).toBeNull();
  await hub.rebuildCatalog();
  actions = new Actions(hub);
});

describe("characters & stats", () => {
  it("lists characters, ignoring templates", () => {
    expect(hub.characters().map((c) => c.name)).toEqual(["Arek", "Dara"]);
  });
  it("reads stats from frontmatter", async () => {
    expect(await hub.stats(A)).toEqual({ Str: 12, Cha: 14 });
  });
});

describe("vault browser visibility", () => {
  it("closest rule wins, default hidden", () => {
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
    await actions.run(arek, { type: "move", from: { kind: "inventory", path: A }, to: { kind: "inventory", path: D }, index: 0, key: "potion", qty: 2 });
    expect(block(A, "inventory").items[0]).toEqual({ name: "Potion", qty: 1 });
    expect(block(D, "inventory").items).toEqual([{ name: "Potion", qty: 2 }]);
    expect(app.vault.files.get("log.md")).toMatch(/Arek moved 2 × Potion from Arek to Dara/);
  });
  it("refuses to take from another player's inventory", async () => {
    await expect(
      actions.run(dara, { type: "move", from: { kind: "inventory", path: A }, to: { kind: "inventory", path: D }, index: 0, key: "potion", qty: 1 }),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("refuses giving to an inactive player", async () => {
    hub.settings.session.activePlayers = [A];
    await expect(
      actions.run(arek, { type: "move", from: { kind: "inventory", path: A }, to: { kind: "inventory", path: D }, index: 0, key: "potion", qty: 1 }),
    ).rejects.toMatchObject({ status: 403 });
  });
  it("detects stale indexes", async () => {
    await expect(
      actions.run(arek, { type: "move", from: { kind: "inventory", path: A }, to: { kind: "inventory", path: D }, index: 0, key: "sword", qty: 1 }),
    ).rejects.toMatchObject({ status: 409 });
  });
  it("bank only when open, with capacity and withdrawal fee", async () => {
    const toBank = { type: "move" as const, from: { kind: "inventory" as const, path: A }, to: { kind: "bank" as const, path: A }, index: 0, key: "potion", qty: 3 };
    await expect(actions.run(arek, toBank)).rejects.toThrow(/bank is not open/);
    // The bank is part of the town: on its own it stays closed.
    hub.settings.session.modes = ["bank"];
    await expect(actions.run(arek, toBank)).rejects.toThrow(/bank is not open/);
    hub.settings.session.modes = ["town", "bank"];
    await actions.run(arek, toBank);
    expect(block(A, "bank").items).toEqual([{ name: "Potion", qty: 3 }]);
    // Withdraw 1 gp from the bank: 10% fee.
    await actions.run(arek, { type: "money", from: { kind: "bank", path: A }, to: { kind: "inventory", path: A }, amount: "1 gp" });
    expect(block(A, "bank").purse).toBe("4 gp");
    expect(block(A, "inventory").purse).toBe("1 gp 9 sp");
    // This bank sets capacity: 4. 3 potions + a sword (2) is too much.
    await actions.run(arek, { type: "equip", path: A, index: 0, key: "sword", equipped: false });
    await expect(
      actions.run(arek, { type: "move", from: { kind: "inventory", path: A }, to: { kind: "bank", path: A }, index: 0, key: "sword", qty: 1 }),
    ).rejects.toThrow(/full/);
  });
  it("a bank without capacity has no item limit", async () => {
    hub.settings.session.modes = ["town", "bank"];
    await actions.run(dm, { type: "grant", path: D, drops: [{ item: { name: "Sword", qty: 4 }, label: "Sword" }], source: "test" });
    await actions.run(dara, { type: "move", from: { kind: "inventory", path: D }, to: { kind: "bank", path: D }, index: 0, key: "sword", qty: 4 });
    expect(block(D, "bank").items).toEqual([{ name: "Sword", qty: 4 }]);
  });
  it("stash access list and open state are enforced", async () => {
    const put = (who: Actor, path: string) =>
      actions.run(who, { type: "money", from: { kind: "inventory", path }, to: { kind: "stash", path: S }, amount: "0 gp 1 sp" });
    await expect(put(arek, A)).rejects.toThrow(/not open/);
    hub.settings.session.modes = ["stash"];
    hub.settings.session.stashes = [S];
    await put(arek, A);
    expect(block(S, "stash").purse).toBe("1 sp");
    await expect(put(dara, D)).rejects.toThrow(/access/);
  });
  it("blocks overfilling the inventory, but not the DM", async () => {
    // Capacity 10: potions 3 + coins 0; giving 10 swords (20 slots) overflows.
    await expect(
      actions.run(arek, { type: "move", from: { kind: "inventory", path: D }, to: { kind: "inventory", path: A }, index: 0, key: "x", qty: 1 }),
    ).rejects.toMatchObject({ status: 403 });
    await actions.run(dm, { type: "grant", path: A, drops: [{ item: { name: "Sword", qty: 10 }, label: "Sword" }, { coins: 250, label: "Coins" }], source: "test" });
    const inv = block(A, "inventory");
    expect(inv.items.find((i: { name: string; equipped?: boolean }) => i.name === "Sword" && !i.equipped).qty).toBe(10);
    expect(inv.purse).toBe("3 gp 5 sp");
  });
});

describe("shops", () => {
  beforeEach(() => {
    hub.settings.session.modes = ["town"];
    hub.settings.session.merchants = [M];
  });
  it("buys with dice-rolled stock and pays", async () => {
    const shop = await actions.shop(M);
    expect(shop.stock[1].qty).toBe(1);
    await actions.run(arek, { type: "buy", merchant: M, index: 0, key: "sword", qty: 1 });
    const inv = block(A, "inventory");
    expect(inv.purse).toBe("0 cp");
    expect(inv.items.filter((i: { name: string }) => i.name === "Sword")).toHaveLength(2);
    expect(hub.settings.session.shops[M].stock[0].qty).toBe(1);
    await expect(actions.run(arek, { type: "buy", merchant: M, index: 1, key: "potion", qty: 1 })).rejects.toThrow(/Not enough money/);
  });
  it("sells an equipped item straight from its slot", async () => {
    await actions.run(arek, { type: "sell", merchant: M, index: 1, key: "sword", qty: 1 });
    expect(block(A, "inventory").items.some((i: { name: string }) => i.name === "Sword")).toBe(false);
    const sold = hub.settings.session.shops[M].stock.find((s) => s.name === "Sword");
    expect(sold?.equipped).toBeUndefined();
  });
  it("sells at buyback and haggles once", async () => {
    await actions.run(arek, { type: "sell", merchant: M, index: 0, key: "potion", qty: 2 });
    expect(block(A, "inventory").purse).toBe("1 gp 5 sp");
    hub.settings.session.haggle = true;
    await actions.run(arek, { type: "haggle", merchant: M });
    await expect(actions.run(arek, { type: "haggle", merchant: M })).rejects.toThrow(/already/);
    // 5 sp * (50% + 25%) = 37.5 -> 37 cp
    await actions.run(arek, { type: "sell", merchant: M, index: 0, key: "potion", qty: 1 });
    expect(block(A, "inventory").purse).toBe("1 gp 8 sp 7 cp");
    const potion = hub.settings.session.shops[M].stock.find((s) => s.name === "Potion");
    expect(potion?.qty).toBe(4);
  });
  it("several modes can be open at once", async () => {
    hub.settings.session.modes = ["town", "bank"];
    await actions.run(arek, { type: "sell", merchant: M, index: 0, key: "potion", qty: 1 });
    await actions.run(arek, { type: "money", from: { kind: "inventory", path: A }, to: { kind: "bank", path: A }, amount: "5 sp" });
    expect(block(A, "bank").purse).toBe("5 gp 5 sp");
    await expect(
      actions.run(arek, { type: "money", from: { kind: "inventory", path: A }, to: { kind: "stash", path: S }, amount: "1 cp" }),
    ).rejects.toThrow(/not open/);
  });
  it("closed merchants refuse players", async () => {
    hub.settings.session.merchants = [];
    await expect(actions.run(arek, { type: "buy", merchant: M, index: 0, key: "sword", qty: 1 })).rejects.toMatchObject({ status: 403 });
  });
});
