import { beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { kitHub, linkDevices } from "./kit";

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
    linkDevices(k.settings, [A]);
    await expect(run("move", { from: inv(A), to: inv(D), index: 0, key: "potion", qty: 1 }, A)).rejects.toMatchObject({ status: 403 });
  });
  it("detects stale indexes", async () => {
    await expect(run("move", { from: inv(A), to: inv(D), index: 0, key: "sword", qty: 1 }, A)).rejects.toMatchObject({ status: 409 });
  });
  it("bank only when open, with capacity and withdrawal fee", async () => {
    const toBank = { from: inv(A), to: { kind: "bank", path: A }, index: 0, key: "potion", qty: 3 };
    await expect(run("move", toBank, A)).rejects.toThrow(/bank is not open/);
    // The Bank part has its own switch (not under the town).
    values.bank = true;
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

describe("place-view (bank, stash and merchant blocks read through)", () => {
  it("gives the place as the places setup knows it, with its fields at the top; null when not open to the player", async () => {
    const block = (lang: string, note: string) => ({ block: { lang, note, source: "" } });
    expect(await run("place-view", block("bank", A), A)).toBeNull();
    Object.assign(values, { bank: true, stash: true, stashes: [S], town: true, merchants: [M] });
    const bank = (await run("place-view", block("bank", A), A)) as Record<string, unknown>;
    expect(bank).toMatchObject({ id: "bank", label: "Bank", kind: "bank", purse: "5 gp", max: 4, myPurse: "1 gp", shop: null });
    expect((bank.stored as { loc: unknown }).loc).toEqual({ kind: "bank", path: A });
    expect(await run("place-view", block("stash", S), A)).toMatchObject({ kind: "stash", label: "Caravan", items: [] });
    // Dara has no access to the caravan.
    expect(await run("place-view", block("stash", S), D)).toBeNull();
    const shop = (await run("place-view", block("merchant", M), A)) as { label: string; items: { name: string; price: string }[]; shop: { sell: unknown[] } };
    expect(shop.label).toBe("Forge");
    expect(shop.items.map((x) => [x.name, x.price])).toEqual([["Sword", "1 gp"], ["Potion", "5 sp"]]);
    expect(shop.shop.sell).toHaveLength(2);
    // Through @blocks, as elements read it (the DM's picked merchants).
    const listed = (await run("@blocks", { lang: "merchant", from: "switch", key: "merchants", view: "place-view" }, A)) as { label: string }[];
    expect(listed.map((x) => x.label)).toEqual(["Forge"]);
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
  it("keeps the share of each rarity the DM set", async () => {
    const files = k.app.vault.files;
    files.set("Object/Gems.md", "| Name | Rarity |\n| - | - |\n| Quartz | Common |\n| Ruby | Rare |\n| Star | Legendary |\n");
    files.set("Loot/Rings.md", "```statblock\nname: Ring\nrarity: rare\n```\n");
    files.set(M, "```merchant\nname: Gems\n# stock\nstock:\n  - { name: Quartz, qty: 4 }\n  - { name: Ruby, qty: 10 }\n  - { ref: \"[[Loot/Rings#Ring]]\", qty: 10 }\n  - { name: Star, qty: 5 }\n  - { name: Rope, qty: 1 }\n  - { name: Relic, qty: 3, rarity: Legendary }\n```\nAfter\n");
    const stock = () => shops()[M].stock.map((s) => [s.name ?? "ring", s.qty]);
    const all = [["Quartz", 4], ["Ruby", 10], ["ring", 10], ["Star", 5], ["Rope", 1], ["Relic", 3]];
    await run("restock", { note: M }, null);
    expect(stock()).toEqual(all);

    await expect(run("shop-rarity", { note: M, ratios: { Rare: 0 } }, A)).rejects.toMatchObject({ status: 403 });
    await run("shop-rarity", { note: M, ratios: { Common: 1, Rare: 0.3, Legendary: 0 } }, null);
    expect(k.block(M, "merchant").rarity).toEqual({ Rare: 0.3, Legendary: 0 });
    // Saved for the next restock: today's stock stays.
    expect(stock()).toEqual(all);
    await run("restock", { note: M }, null);
    expect(stock()).toEqual([["Quartz", 4], ["Ruby", 3], ["ring", 3], ["Rope", 1]]);
    const source = files.get(M)!.split("```")[1].replace(/^merchant\n/, "");
    const view = (await run("merchant-view", { block: { lang: "merchant", note: M, source } }, null)) as { terms: string };
    expect(view.terms).toContain("rarities: Rare × 0.3, no Legendary");

    // All back to 1: the field goes, the rest of the note is as it was.
    await run("shop-rarity", { note: M, ratios: { Rare: 1, Legendary: 1 }, restock: true }, null);
    expect(files.get(M)).toContain("# stock\nstock:\n");
    expect(files.get(M)).toMatch(/Relic, qty: 3, rarity: Legendary \}\n```\nAfter\n$/);
    expect(k.block(M, "merchant").rarity).toBeUndefined();
    expect(stock()).toEqual(all);

    // Without ratios: the menu, a percent per rarity; what is typed is saved.
    expect(await run("shop-rarity", { note: M }, null)).toBeNull();
    const { id, vars } = k.menus[k.menus.length - 1];
    expect(id).toBe("shop-rarity");
    const rows = vars.rows as { name: string; i: number }[];
    const rare = rows.find((r) => r.name.toLowerCase() === "rare")!;
    (vars.input as { pct: Record<number, number> }).pct[rare.i] = 40;
    await (vars.save as (again: boolean) => Promise<unknown>)(false);
    expect(k.block(M, "merchant").rarity).toEqual({ [rare.name]: 0.4 });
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

describe("code blocks as elements' data (@blocks)", () => {
  it("reads a note's, the visible notes', or the DM's picks' blocks; players get only what they may see", async () => {
    const files = {
      "Players/Arek.md": "## Inventory\n```inventory\npurse: 3 gp\n```\n",
      "Players/Dara.md": "```inventory\npurse: 9 gp\n```\n",
      "Shops/Forge.md": "```shop\nname: Forge\n```\n",
      "Secret/Den.md": "```shop\nname: Den\n```\n",
    };
    const t = kitHub(files, { values: { merchants: ["Secret/Den.md"] } });
    await t.hub.rebuildIndex();
    t.settings.vaultAccess = { Shops: true };
    const A = "Players/Arek.md";
    expect(await t.run("@blocks", { lang: "inventory", from: "note", note: A }, A)).toMatchObject({ purse: "3 gp", note: A, title: "Arek" });
    // Another player's note: not theirs, not visible.
    expect(await t.run("@blocks", { lang: "inventory", from: "note", note: "Players/Dara.md" }, A)).toBeNull();
    expect(await t.run("@blocks", { lang: "inventory", from: "note", note: "Players/Dara.md" }, null)).toMatchObject({ purse: "9 gp" });
    // Every note with a ```shop block that the player may see; the DM sees all.
    expect(((await t.run("@blocks", { lang: "shop", from: "notes" }, A)) as { name: string }[]).map((x) => x.name)).toEqual(["Forge"]);
    expect(((await t.run("@blocks", { lang: "shop", from: "notes" }, null)) as { name: string }[]).map((x) => x.name)).toEqual(["Den", "Forge"]);
    expect(((await t.run("@blocks", { lang: "shop", from: "notes", folder: "Secret" }, null)) as { name: string }[]).map((x) => x.name)).toEqual(["Den"]);
    // The notes the DM picked for a session switch: even hidden ones.
    expect(((await t.run("@blocks", { lang: "shop", from: "switch", key: "merchants" }, A)) as { name: string }[]).map((x) => x.name)).toEqual(["Den"]);
    // Read through an action.
    const v = (await t.run("@blocks", { lang: "inventory", from: "note", note: A, view: "container-view" }, A)) as { title: string; purse: string };
    expect(v.title).toBe("Inventory");
    // The language in any case.
    expect(await t.run("@blocks", { lang: "Inventory", from: "note", note: A }, A)).toMatchObject({ purse: "3 gp" });
    // The inventory action reading a block: its fields at the top, no `me`.
    const inv = (await t.run("inventory", { block: { lang: "inventory", note: A, source: "" } }, A)) as Record<string, unknown>;
    expect(inv.me).toBeUndefined();
    expect(Array.isArray(inv.items)).toBe(true);
    expect("purse" in inv && "used" in inv && "equipment" in inv).toBe(true);
  });

  it("indexes code block languages: opening fences only, not the word after a closing one", async () => {
    const t = kitHub({ "A.md": "```shop\nname: Forge\n```\nLe marchand\n```\nplain\n```\nRedevient utilisable\n~~~loot\nx: 1\n~~~\n" });
    await t.hub.rebuildIndex();
    expect(t.hub.blockLangs().map(([p, l]) => [p, [...l].sort()])).toEqual([["A.md", ["loot", "shop"]]]);
  });

  it("knows whether players may open a note, and the active characters without a vault scan", async () => {
    const t = kitHub({ "Lore/A.md": "x", "Lore/Deep/B.md": "y", "Players/Dara.md": "", "Players/Arek.md": "" });
    expect(t.hub.hasVisibleNote()).toBe(false);
    t.settings.vaultAccess = { "Lore/Deep": true };
    expect(t.hub.hasVisibleNote()).toBe(true);
    expect(t.hub.characters().map((c) => c.path)).toEqual(["Players/Arek.md", "Players/Dara.md"]);
    linkDevices(t.settings, ["Players/Dara.md", "Players/Gone.md", "Lore/A.md", "Players/Arek.md", "Players/Dara.md"]);
    expect(t.hub.activeCharacters().map((c) => c.path)).toEqual(["Players/Arek.md", "Players/Dara.md"]);
  });

  it("finds the notes of a language in any case, and forgets renamed and deleted notes", async () => {
    const t = kitHub({ "A.md": "```Shop\nx: 1\n```\n", "B.md": "```shop\nx: 2\n```\n```loot\n```\n", "C.md": "text" });
    await t.hub.rebuildIndex();
    expect(t.hub.notesWith("SHOP")).toEqual(["A.md", "B.md"]);
    expect(t.hub.notesWithAny(["loot", "shop"])).toEqual(["A.md", "B.md"]);
    t.hub.renameIndexed("A.md", "Z.md");
    expect(t.hub.notesWith("shop")).toEqual(["B.md", "Z.md"]);
    t.hub.unindex("B.md");
    expect(t.hub.notesWith("shop")).toEqual(["Z.md"]);
    expect(t.hub.notesWith("loot")).toEqual([]);
    expect(t.hub.blockLangs().map(([p]) => p)).toEqual(["Z.md"]);
  });

  it("follows [[links]] to notes holding a code block (by #heading, by #name, or the note's first); players only to notes they may see", async () => {
    const files = {
      "Players/Arek.md": "```inventory\nitems:\n  - { ref: \"[[Gear#Sword]]\" }\n  - { ref: \"[[Gear#Shields]]\" }\n  - { ref: \"[[Secret]]\" }\n```\n",
      "Gear.md": "```statblock\nname: Sword\nprice: 5 gp\n```\n## Shields\n```statblock\nname: Buckler\nprice: 2 gp\n```\n",
      "Secret.md": "```statblock\nname: Hidden\n```\n",
    };
    const t = kitHub(files);
    await t.hub.rebuildIndex();
    t.settings.vaultAccess = { "Gear.md": true };
    const A = "Players/Arek.md";
    const items = (v: unknown) => (v as { items: { ref: unknown }[] }).items.map((x) => x.ref);
    const dm = items(await t.run("@blocks", { lang: "inventory", from: "note", note: A }, null));
    expect(dm).toEqual([
      { name: "Sword", price: "5 gp", $link: "[[Gear#Sword]]" },
      { name: "Buckler", price: "2 gp", $link: "[[Gear#Shields]]" },
      { name: "Hidden", $link: "[[Secret]]" },
    ]);
    expect(items(await t.run("@blocks", { lang: "inventory", from: "note", note: A }, A))[2]).toBe("[[Secret]]");
    expect(await t.run("@links", { links: ["[[Secret]]", "[[Gear#Sword]]"], note: A }, A)).toEqual({ "[[Gear#Sword]]": { name: "Sword", price: "5 gp" } });
    // The vault's code block languages (that the player may see).
    expect(await t.run("@langs", {}, null)).toEqual([{ lang: "statblock", notes: 2 }, { lang: "inventory", notes: 1 }]);
    expect(await t.run("@langs", {}, A)).toEqual([{ lang: "inventory", notes: 1 }, { lang: "statblock", notes: 1 }]);
  });
});

describe("buttons in the DM view", () => {
  it("lists the actions exporting a dmButton", () => {
    const t = kitHub({}, {
      settings: (s) => {
        s.scripts.actions.push(
          { id: "x", name: "party", code: 'Object.assign(exports, { run: () => null, dmButton: { label: "Party", icon: "users" } });' },
          { id: "y", name: "bare", code: "Object.assign(exports, { run: () => null, dmButton: {} });" },
          { id: "w", name: "time", code: 'Object.assign(exports, { run: () => null, dmButton: [{ label: "Next turn", args: { op: "turn" } }, null, { label: "Next day", icon: "sun", args: [1] }] });' },
          { id: "z", name: "broken", code: "throw new Error('no');" },
        );
      },
    });
    const mine = t.scripts.dmButtons().filter((b) => ["party", "bare", "broken", "time"].includes(b.action));
    expect(mine).toEqual([
      { action: "party", label: "Party", icon: "users" },
      { action: "bare", label: "bare", icon: "play" },
      { action: "time", label: "Next turn", icon: "play", args: { op: "turn" } },
      { action: "time", label: "Next day", icon: "sun" },
    ]);
  });
});

describe("notes read for phones", () => {
  it("are watched while the latest run of the same call reads them", async () => {
    const A = "Players/Arek.md";
    const t = kitHub({ [A]: "```inventory\npurse: 3 gp\n```\n", "Shops/Forge.md": "```shop\nname: Forge\n```\n" });
    await t.hub.rebuildIndex();
    t.settings.vaultAccess = { Shops: true };
    await t.run("@blocks", { lang: "shop", from: "notes" }, A);
    expect(t.scripts.isWatched("Shops/Forge.md")).toBe(true);
    // The DM's calls don't count.
    await t.run("@blocks", { lang: "inventory", from: "note", note: A }, null);
    expect(t.scripts.isWatched(A)).toBe(false);
    // The same call no longer reading it: no longer watched.
    t.settings.vaultAccess = {};
    await t.run("@blocks", { lang: "shop", from: "notes" }, A);
    expect(t.scripts.isWatched("Shops/Forge.md")).toBe(false);
  });
});
