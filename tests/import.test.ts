import { beforeEach, describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { kitHub } from "./kit";
import { findBlocks } from "../src/vault/markdown";
import type { EquipmentConfig } from "../src/kit/lib/equipment";

/** The notes each render was made from and with as the open note. */
const renders: unknown[][] = [];
vi.mock("../src/render/html", async (original) => ({
  ...(await original<object>()),
  renderMarkdownToHtml: async (...a: unknown[]) => (renders.push([a[2], a[6]]), { html: a[1], css: "" }),
}));

const RULES = parse(`
currencies: [{ id: gp, value: 1 }]
stats: { source: statblock, block: statblock, field: stats, names: [Strength], aliases: { Strength: Force }, qualifiedFactor: 2, modifier: "floor((x - 10) / 2)" }
`);
const EQUIPMENT: EquipmentConfig = {
  typeField: "category",
  itemBlock: "statblock",
  sheetBlock: "statblock",
  slots: [
    { id: "main", name: "Main hand" },
    { id: "armor", name: "Armor" },
  ],
  types: [
    { match: "1H", slots: ["main"], all: false, summary: `"{sum(tag('DMG', enchant))} DMG"` },
    { match: "body", slots: ["armor"], all: false, summary: `"{sum(tag('AC', enchant))} AC"` },
  ],
  mappings: [{ target: "ac", formula: "sum(tag('AC', enchant))", types: ["body"] }],
};
const A = "Players/Arek.md";
const GEAR = "Campaign/Loot/Arek.md";
const SHOP = "Campaign/Shop.md";
const block = (name: string, cat: string, desc: string) => `\`\`\`statblock\nname: ${name}\ncategory: ${cat}\nenchant:\n  - { name: E, desc: "${desc}" }\n\`\`\`\n`;
const GEAR_TEXT = block("Axe", "1H", "+Strength DMG") + block("Plate [old]", "body", "5 AC") + "```statblock\ncategory: 1H\n```\n";
const REF = "[[Campaign/Loot/Arek#Plate old]]";

type View = { items: { name: string; summary?: string; missing: boolean; index: number; key: string; link: string }[] };
let k: ReturnType<typeof kitHub>;
/** The note's nth block of this language, as an element drawing it passes it. */
const ref = (note: string, lang: string, n = 0) => ({ lang, note, source: findBlocks(k.app.vault.files.get(note)!, lang)[n].body.trimEnd() });
const refs = (note: string, lang: string) => (k.block(note, lang)[lang === "merchant" ? "stock" : "items"] ?? []).map((e: { ref?: string; name?: string }) => e.ref ?? e.name);

beforeEach(() => {
  k = kitHub(
    {
      [GEAR]: GEAR_TEXT,
      [A]: "## Sheet\n```statblock\nname: Arek\nstats: [20]\n```\n## Inventory\n```inventory\n# mine\npurse: 0 gp\nitems: []\nmood: good\n```\n## Bank\n```bank\n```\n",
      [SHOP]: "```merchant\nname: Shop\n# prices\nstock:\n  - { name: Beer, qty: \"2d4\" }\n\n  - { name: Rope, qty: 1 }\npurse: 5 gp\n```\n",
    },
    { config: { RULES, EQUIPMENT }, settings: (s) => (s.logPath = "") },
  );
});

describe("items linked in any note", () => {
  it("reads the block the link names, with the player's stats; a missing one is not another item", async () => {
    k.app.vault.files.set(A, k.app.vault.files.get(A)!.replace("items: []", `items:\n  - { ref: "${REF}", qty: 1 }\n  - { ref: "[[Campaign/Loot/Arek#Axe]]", qty: 1 }\n  - { ref: "[[Campaign/Loot/Arek#Bow]]", qty: 1 }\n  - { ref: "[[Gone#Bow]]", qty: 1 }`));
    const v = ((await k.run("inventory", {}, A)) as { me: View }).me;
    expect(v.items.map((i) => [i.name, i.summary, i.missing])).toEqual([
      ["Plate [old]", "5 AC", false],
      ["Axe", "5 DMG", false],
      ["Bow", "Not found", true],
      ["Bow", "Not found", true],
    ]);
    // The player's stats changed.
    k.app.vault.files.set(A, k.app.vault.files.get(A)!.replace("[20]", "[14]"));
    expect(((await k.run("inventory", {}, A)) as { me: View }).me.items[1].summary).toBe("2 DMG");
  });
  it("updates the sheet when the note of an equipped item changes", async () => {
    k.app.vault.files.set(A, k.app.vault.files.get(A)!.replace("items: []", `items:\n  - { ref: "${REF}", qty: 1, equipped: true, slot: armor }`));
    await k.hub.rebuildIndex();
    await k.scripts.modified(A);
    expect(k.block(A, "statblock").ac).toBe(5);
    k.app.vault.files.set(GEAR, GEAR_TEXT.replace("5 AC", "7 AC"));
    await k.scripts.modified(GEAR);
    expect(k.block(A, "statblock").ac).toBe(7);
  });
  it("draws an item's sheet with the player's note as the open one, and again when that note changes", async () => {
    const args = { key: "campaign/loot/arek#axe", ref: "[[Campaign/Loot/Arek#Axe]]" };
    const r = await k.scripts.call("item-note", args, A);
    expect((r.result as { html: string }).html).toContain("name: Axe");
    expect(renders.pop()).toEqual([GEAR, A]);
    expect(r.reads).toEqual(expect.arrayContaining([GEAR, A]));
  });
  it("a tapped link opens another note's item only for a player who has it", async () => {
    expect(await k.run("link", { link: "[[Campaign/Loot/Arek#Axe]]", from: A }, A)).toBeNull();
    await k.run("items-import", { block: ref(A, "bank"), from: GEAR }, null);
    expect(await k.run("link", { link: "[[Campaign/Loot/Arek#Axe]]", from: A }, A)).toMatchObject({ title: "Axe" });
  });
});

describe("items without a category", () => {
  it("take the title they are under, and go in the tab of this name", async () => {
    const it2 = (name: string, category = "") => `\`\`\`statblock\nname: ${name}\n${category}\`\`\`\n`;
    const files = {
      [GEAR]: `# Bag\n## Invocations\n${it2("Owlbear")}### Bayle\n${it2("Bayle", "category:\n")}## Armes\n${it2("Axe", "category: 1H\n")}`,
      [A]: "```inventory\nitems:\n" + ["Owlbear", "Bayle", "Axe"].map((n) => `  - { ref: "[[Campaign/Loot/Arek#${n}]]" }\n`).join("") + "```\n",
    };
    k = kitHub(files, { config: { RULES, EQUIPMENT, CATEGORY_TABS: [{ name: "Invocations", categories: "Invocation" }] }, settings: (s) => (s.logPath = "") });
    const { items } = ((await k.run("inventory", {}, A)) as { me: { items: { category?: string; tab: string }[] } }).me;
    expect(items.map((i) => [i.category, i.tab])).toEqual([
      ["Invocations", "Invocations"],
      ["Invocations", "Invocations"],
      ["1H", "Other"],
    ]);
  });
});

describe("importing and removing lines", () => {
  it("imports a note's named items once, keeping the block's other fields", async () => {
    const r = (await k.run("items-import", { block: ref(A, "inventory"), from: GEAR }, null)) as { message: string };
    expect(r.message).toContain("imported 2 item(s)");
    expect(r.message).toContain("1 block(s)");
    expect(refs(A, "inventory")).toEqual(["[[Campaign/Loot/Arek#Axe]]", REF]);
    expect(k.app.vault.files.get(A)).toContain("# mine\npurse: 0 gp\nitems:\n");
    expect(k.block(A, "inventory").mood).toBe("good");
    const before = k.app.vault.files.get(A);
    expect(await k.run("items-import", { block: ref(A, "inventory"), from: GEAR }, null)).toMatchObject({ message: expect.stringContaining("Nothing new") });
    expect(k.app.vault.files.get(A)).toBe(before);
    // An empty block; and a character's own sheet is not an item.
    await k.run("items-import", { block: ref(A, "bank"), from: GEAR }, null);
    expect(refs(A, "bank")).toHaveLength(2);
    await expect(k.run("items-import", { block: ref(A, "bank"), from: A }, null)).rejects.toThrow(/no named item/);
  });
  it("removes a line, not the item; refuses players and blocks that changed", async () => {
    await k.run("items-import", { block: ref(A, "inventory"), from: GEAR }, null);
    const b = ref(A, "inventory");
    const v = (await k.run("container-view", { block: b }, null)) as View;
    const { index, key } = v.items[0];
    await expect(k.run("item-remove", { block: b, index, key }, A)).rejects.toThrow(/DM/);
    await expect(k.run("item-remove", { block: b, index: 1, key }, null)).rejects.toThrow(/changed/);
    await k.run("item-remove", { block: b, index, key }, null);
    expect(refs(A, "inventory")).toEqual([REF]);
    expect(k.app.vault.files.get(GEAR)).toBe(GEAR_TEXT);
    await expect(k.run("item-remove", { block: b, index, key }, null)).rejects.toThrow(/changed/);
  });
  it("changes a merchant's note and the stock of its open shop, keeping dice", async () => {
    await k.run("shop-open", { note: SHOP, open: true }, null);
    await k.run("items-import", { block: ref(SHOP, "merchant"), from: GEAR }, null);
    expect(k.block(SHOP, "merchant").stock.slice(0, 2)).toEqual([{ name: "Beer", qty: "2d4" }, { name: "Rope", qty: 1 }]);
    expect(refs(SHOP, "merchant")).toHaveLength(4);
    expect(k.block(SHOP, "merchant").purse).toBe("5 gp");
    const view = async () => (await k.run("merchant-view", { block: ref(SHOP, "merchant") }, null)) as { stock: { key: string; name: string }[] };
    expect((await view()).stock.map((s) => s.name)).toEqual(["Beer", "Rope", "Axe", "Plate [old]"]);
    await k.run("item-remove", { block: ref(SHOP, "merchant"), index: 0, key: "beer" }, null);
    expect((await view()).stock.map((s) => s.name)).toEqual(["Rope", "Axe", "Plate [old]"]);
    expect(k.block(SHOP, "merchant").stock[0].name).toBe("Rope");
  });
});
