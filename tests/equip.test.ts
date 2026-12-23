import { beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { kitHub } from "./kit";
import { entryKey } from "../src/kit/lib/items";
import type { EquipmentConfig } from "../src/kit/lib/equipment";

const RULES = parse(`
currencies: [{ id: gp, value: 1 }]
stats: { source: statblock, block: statblock, field: stats, names: [Strength, Dexterity], aliases: { Force: Strength }, qualifiedFactor: 2, modifier: "floor((x - 10) / 2)" }
`);

const item = (name: string, cat: string, extra = "") => `---\ncategory: ${cat}\n---\n\`\`\`statblock\nname: ${name}\ncategory: ${cat}\n${extra}\`\`\`\n`;

const A = "Players/Arek.md";
const WEAPONS = "Object/Equipment/Weapons.md";

const EQUIPMENT = (): EquipmentConfig => ({
  typeField: "category",
  itemBlock: "statblock",
  sheetBlock: "statblock",
  slots: [
    { id: "main", name: "Main hand" },
    { id: "off", name: "Off hand" },
    { id: "armor", name: "Armor" },
  ],
  types: [
    { match: "1H", slots: ["main", "off"], all: false },
    { match: "2H", slots: ["main", "off"], all: true },
    { match: "body", slots: ["armor"], all: false },
  ],
  mappings: [
    { target: "equipped", formula: "names()", types: [] },
    { target: "ac", formula: `"{sum(tag('AC', material, enchant))} {signed(sum(tag('DR', material, enchant)))}"`, types: ["body"] },
    { target: "resistances", formula: "merge(resistances)", types: [] },
  ],
});

let k: ReturnType<typeof kitHub>;

function setup(eq: EquipmentConfig, extra: Record<string, string> = {}) {
  k = kitHub(
    {
      "Object/Equipment/Axe.md": item("Axe", "1H"),
      "Object/Equipment/Claw.md": item("Claw", "2H"),
      "Object/Equipment/Plate.md": item("Plate", "body", "material:\n  - { name: M, desc: \"8 AC, 40 DR\" }\nenchant:\n  - { name: E, desc: \"+2 * Force(Paladin) DR\" }\nresistances:\n  - { name: Resist, desc: Fire }\n"),
      [A]: "## Sheet\n```statblock\nname: Arek\nstats: [20, 10]\nspeed: 4\n```\n## Inventory\n```inventory\npurse: 0\nitems:\n  - { ref: \"[[Axe]]\", qty: 1 }\n  - { ref: \"[[Claw]]\", qty: 1 }\n  - { ref: \"[[Plate]]\", qty: 1 }\n```\n",
      ...extra,
    },
    { config: { RULES, EQUIPMENT: eq }, settings: (s) => (s.logPath = "") },
  );
}

/** Equips (or not) as Arek, then lets the "sheet" action react to the change, as Obsidian does. */
async function equip(args: Record<string, unknown>) {
  await k.run("equip", { path: A, ...args }, A);
  await k.scripts.modified(A);
}

const inv = () => k.block(A, "inventory");
const sheet = () => k.block(A, "statblock");

describe("equipment slots", () => {
  beforeEach(() => setup(EQUIPMENT()));
  it("equips into slots, swaps two-handed items, and writes the sheet", async () => {
    await equip({ index: 0, key: "axe", equipped: true, slot: "off" });
    await equip({ index: 2, key: "plate", equipped: true });
    expect(inv().items.filter((e: { equipped?: boolean }) => e.equipped).map((e: { ref: string; slot: string }) => [e.ref, e.slot])).toEqual([
      ["[[Axe]]", "off"],
      ["[[Plate]]", "armor"],
    ]);
    // 8 AC; 40 DR + 2 × (Force mod 5 × 2) = 60 DR
    expect(sheet()).toMatchObject({ name: "Arek", equipped: ["Axe", "Plate"], ac: "8 +60", resistances: [{ name: "Resist", desc: "Fire" }], speed: 4 });

    // The claw takes both hands: the axe goes back to the bag.
    const claw = inv().items.findIndex((e: { ref: string }) => e.ref === "[[Claw]]");
    await equip({ index: claw, key: "claw", equipped: true, slot: "main" });
    const after = inv().items;
    expect(after.find((e: { ref: string }) => e.ref === "[[Axe]]").equipped).toBeUndefined();
    expect([...sheet().equipped].sort()).toEqual(["Claw", "Plate"]);
    const clawNow = inv().items.findIndex((e: { ref: string }) => e.ref === "[[Claw]]");
    await expect(equip({ index: clawNow, key: "claw", equipped: true, slot: "armor" })).rejects.toThrow(/slot/);
  });
  it("removes mapped fields when nothing matches", async () => {
    await equip({ index: 2, key: "plate", equipped: true });
    const plate = inv().items.findIndex((e: { ref: string }) => e.ref === "[[Plate]]");
    await equip({ index: plate, key: "plate", equipped: false });
    expect(sheet().ac).toBeUndefined();
    expect(sheet().equipped).toBeUndefined();
  });
  it("computes an 'always' field with nothing equipped, and stat bonuses from items over the stat's base", async () => {
    const eq = EQUIPMENT();
    eq.mappings.push({ target: "armour", formula: "18 + sum(tag('AC', material))", types: ["body"], always: true });
    eq.mappings.push({ target: "bonus", formula: `"{sum(tag('Strength', enchant))}, 0"`, types: [], always: true });
    const rules = { ...RULES, stats: { ...RULES.stats, bonusField: "bonus", modifier: "floor((min(min(base, 20) + bonus, 30) - 10) / 2)" } };
    k = kitHub(
      {
        "Object/Equipment/Ring.md": item("Ring", "body", "material:\n  - { name: M, desc: \"-2 AC\" }\nenchant:\n  - { name: E, desc: \"+4 Strength\" }\n"),
        [A]: "## Sheet\n```statblock\nname: Arek\nstats: [20+5, 10]\n```\n## Inventory\n```inventory\npurse: 0\nitems:\n  - { ref: \"[[Ring]]\", qty: 1 }\n```\n",
      },
      { config: { RULES: rules, EQUIPMENT: eq }, settings: (s) => (s.logPath = "") },
    );
    await k.scripts.modified(A);
    expect(sheet()).toMatchObject({ armour: 18, bonus: "0, 0" });
    // 20+5 is a base of 25: no bonus, +5.
    expect(await k.lib("game").stats(A as never)).toEqual({ Strength: 25, Dexterity: 10 });
    await equip({ index: 0, key: "ring", equipped: true });
    expect(sheet()).toMatchObject({ armour: 16, bonus: "4, 0" });
    const st = (await k.lib("game").stats(A as never)) as Record<string, unknown>;
    expect(st.Strength).toEqual({ value: 29, base: 25 });
    expect(k.lib<{ statModifier: (r: unknown, s: unknown) => number }>("ruleset").statModifier(k.lib<{ rules: () => unknown }>("game").rules(), st.Strength)).toBe(7);
  });
  it("previews the sheet fields", async () => {
    await equip({ index: 2, key: "plate", equipped: true });
    const out = (await k.run("sheet", { preview: A }, null)) as { target: string; value: string }[];
    expect(out.find((x) => x.target === "ac")?.value).toBe('"8 +60"');
  });
});

describe("item notes with several statblocks", () => {
  const weapons = "# Weapons\n" + item("Dagger", "1H", 'dices: 1d4\nmaterial:\n  - { name: M, desc: "5 DMG" }\nenchant:\n  - { name: E, desc: "+Force DMG" }\n') + "\n" + item("Bow", "2H", "dices: 1d8\n");
  type Info = { name?: string; category?: string; notePath?: string; block?: string };
  const lookup = async (key: string) => ((await k.lib("game").catalog()) as { lookup: (k: string) => Info | undefined }).lookup(key);
  beforeEach(() => {
    const eq = EQUIPMENT();
    eq.types[0].summary = `"{first(dices)} {sum(tag('DMG', material, enchant))} DMG"`;
    eq.types[0].icon = "sword";
    setup(eq, { [WEAPONS]: weapons });
  });
  it("indexes each statblock as an item", async () => {
    expect(await lookup("dagger")).toMatchObject({ name: "Dagger", category: "1H", notePath: WEAPONS, block: "Dagger" });
    expect(await lookup("bow")).toMatchObject({ category: "2H", block: "Bow" });
    // A note holding several items is not an item itself.
    expect(await lookup("weapons")).toBeUndefined();
    // A note with one statblock is also found by its file name.
    expect((await lookup("axe"))?.block).toBe("Axe");
  });
  it("a tapped link to an item opens its sheet: [[Note#Item]], [[\"Note/Item\"]]; other links are left to the phone", async () => {
    type Sheet = { title: string; page?: { action: string; args: { key: string } } } | null;
    const link = async (l: string) => (await k.run("link", { link: l, from: A }, A)) as Sheet;
    for (const l of ["[[Object/Equipment/Weapons#Dagger]]", '"Object/Equipment/Weapons/Dagger"', "Weapons/Bow"]) expect((await link(l))?.title, l).toBe(l.includes("Bow") ? "Bow" : "Dagger");
    expect((await link('"Object/Equipment/Weapons/Dagger"'))?.page).toEqual({ action: "item-note", args: { key: entryKey({ ref: "[[Object/Equipment/Weapons#Dagger]]", qty: 1 }), ref: "[[Object/Equipment/Weapons#Dagger]]" } });
    expect(await link("[[Weapons]]")).toBeNull();
    expect(await link("[[Nowhere/Thing]]")).toBeNull();
  });
  it("tells apart items with the same name in different notes", async () => {
    k.app.vault.files.set("Object/Equipment/Leoric.md", "# Leoric\n" + item("Dagger", "2H") + "\n" + item("Shield", "1H"));
    expect((await lookup(entryKey({ ref: "[[Object/Equipment/Leoric#Dagger]]", qty: 1 })))?.category).toBe("2H");
    expect((await lookup(entryKey({ ref: "[[Weapons#Dagger]]", qty: 1 })))?.category).toBe("1H");
    const game = k.lib("game") as unknown as { catalog: () => Promise<unknown>; itemNotePath: (c: unknown, e: unknown) => string | undefined };
    expect(game.itemNotePath(await game.catalog(), { ref: "[[Leoric#Dagger]]" })).toBe("Object/Equipment/Leoric.md");
    // By name alone, the first note found keeps it.
    expect((await lookup("dagger"))?.notePath).toBe(WEAPONS);
    const lines = k.lib("equip").lines as unknown as (l: unknown[], p: string) => Promise<{ type?: { match: string } }[]>;
    const [line] = await lines([{ ref: "[[Leoric#Dagger]]", qty: 1 }], A);
    expect(line.type?.match).toBe("2H");
  });
  it("reads the right block for slots, sheet fields and line values", async () => {
    const entries = [
      { ref: "[[Weapons#Dagger]]", qty: 1 },
      { name: "Bow", qty: 1 },
    ];
    const equipLib = k.lib("equip") as unknown as {
      lines: (l: unknown[], p: string) => Promise<{ type?: { match: string }; summary?: string }[]>;
      item: (e: unknown) => Promise<{ link: string }>;
    };
    const out = await equipLib.lines(entries, A);
    // 5 DMG + Force modifier (20 -> +5)
    expect(out.map((l) => [l.type?.match, l.summary])).toEqual([
      ["1H", "1d4 10 DMG"],
      ["2H", undefined],
    ]);
    expect((await equipLib.item(entries[0])).link).toBe("[[Weapons#Dagger]]");
  });
});
