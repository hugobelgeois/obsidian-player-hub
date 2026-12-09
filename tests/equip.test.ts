import { beforeEach, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { mockApp } from "./mocks/obsidian";
import { Hub } from "../src/hub";
import { Actions, type Actor } from "../src/session/actions";
import { MODULE_IDS, DEFAULT_SETTINGS, type HubSettings } from "../src/settings";
import { findBlocks } from "../src/vault/markdown";
import { entryKey } from "../src/model/items";

const RULESET = `
currencies: [{ id: gp, value: 1 }]
stats: { source: statblock, block: statblock, field: stats, names: [Strength, Dexterity], aliases: { Force: Strength }, qualifiedFactor: 2, modifier: "floor((x - 10) / 2)" }
pages:
  - { type: inventory, headings: [Inventory] }
`;

const item = (name: string, cat: string, extra = "") => `---\ncategory: ${cat}\n---\n\`\`\`statblock\nname: ${name}\ncategory: ${cat}\n${extra}\`\`\`\n`;

const A = "P/Arek.md";
const arek: Actor = { kind: "player", characterPath: A };
let app: ReturnType<typeof mockApp>;
let actions: Actions;
let hub: Hub;

beforeEach(async () => {
  app = mockApp({
    "ruleset.yaml": RULESET,
    "Object/Equipment/Axe.md": item("Axe", "1H"),
    "Object/Equipment/Claw.md": item("Claw", "2H"),
    "Object/Equipment/Plate.md": item("Plate", "body", "material:\n  - { name: M, desc: \"8 AC, 40 DR\" }\nenchant:\n  - { name: E, desc: \"+2 * Force(Paladin) DR\" }\nresistances:\n  - { name: Resist, desc: Fire }\n"),
    [A]: "## Sheet\n```statblock\nname: Arek\nstats: [20, 10]\nspeed: 4\n```\n## Inventory\n```inventory\npurse: 0\nitems:\n  - { ref: \"[[Axe]]\", qty: 1 }\n  - { ref: \"[[Claw]]\", qty: 1 }\n  - { ref: \"[[Plate]]\", qty: 1 }\n```\n",
  });
  const settings: HubSettings = structuredClone({ ...DEFAULT_SETTINGS, modules: [...MODULE_IDS], playersFolder: "P", logPath: "" });
  settings.equipment = {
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
  };
  hub = new Hub(app as never, settings, async () => {});
  await hub.importRules("ruleset.yaml");
  await hub.rebuildCatalog();
  actions = new Actions(hub);
});

const inv = () => parse(findBlocks(app.vault.files.get(A)!, "inventory")[0].body);
const sheet = () => parse(findBlocks(app.vault.files.get(A)!, "statblock")[0].body);

describe("equipment slots", () => {
  it("equips into slots, swaps two-handed items, and writes the sheet", async () => {
    await actions.run(arek, { type: "equip", path: A, index: 0, key: "axe", equipped: true, slot: "off" });
    await actions.run(arek, { type: "equip", path: A, index: 2, key: "plate", equipped: true });
    expect(inv().items.filter((e: { equipped?: boolean }) => e.equipped).map((e: { ref: string; slot: string }) => [e.ref, e.slot])).toEqual([
      ["[[Axe]]", "off"],
      ["[[Plate]]", "armor"],
    ]);
    // 8 AC; 40 DR + 2 × (Force mod 5 × 2) = 60 DR
    expect(sheet()).toMatchObject({ name: "Arek", equipped: ["Axe", "Plate"], ac: "8 +60", resistances: [{ name: "Resist", desc: "Fire" }], speed: 4 });

    // The claw takes both hands: the axe goes back to the bag.
    const claw = inv().items.findIndex((e: { ref: string }) => e.ref === "[[Claw]]");
    await actions.run(arek, { type: "equip", path: A, index: claw, key: "claw", equipped: true, slot: "main" });
    const after = inv().items;
    expect(after.find((e: { ref: string }) => e.ref === "[[Axe]]").equipped).toBeUndefined();
    expect([...sheet().equipped].sort()).toEqual(["Claw", "Plate"]);
    const clawNow = inv().items.findIndex((e: { ref: string }) => e.ref === "[[Claw]]");
    await expect(actions.run(arek, { type: "equip", path: A, index: clawNow, key: "claw", equipped: true, slot: "armor" })).rejects.toThrow(/slot/);
  });
  it("removes mapped fields when nothing matches", async () => {
    await actions.run(arek, { type: "equip", path: A, index: 2, key: "plate", equipped: true });
    const plate = inv().items.findIndex((e: { ref: string }) => e.ref === "[[Plate]]");
    await actions.run(arek, { type: "equip", path: A, index: plate, key: "plate", equipped: false });
    expect(sheet().ac).toBeUndefined();
    expect(sheet().equipped).toBeUndefined();
  });
});

describe("item notes with several statblocks", () => {
  const WEAPONS = "Object/Equipment/Weapons.md";
  beforeEach(async () => {
    app.vault.files.set(
      WEAPONS,
      "# Weapons\n" +
        item("Dagger", "1H", 'dices: 1d4\nmaterial:\n  - { name: M, desc: "5 DMG" }\nenchant:\n  - { name: E, desc: "+Force DMG" }\n') +
        "\n" +
        item("Bow", "2H", "dices: 1d8\n"),
    );
    hub.settings.equipment.types[0].summary = `"{first(dices)} {sum(tag('DMG', material, enchant))} DMG"`;
    hub.settings.equipment.types[0].icon = "sword";
    await hub.rebuildCatalog();
  });
  it("indexes each statblock as an item", () => {
    expect(hub.lookup("dagger")).toMatchObject({ name: "Dagger", category: "1H", notePath: WEAPONS, block: "Dagger" });
    expect(hub.lookup("bow")).toMatchObject({ category: "2H", block: "Bow" });
    // A note holding several items is not an item itself.
    expect(hub.lookup("weapons")).toBeUndefined();
    // A note with one statblock is also found by its file name.
    expect(hub.lookup("axe")?.block).toBe("Axe");
  });
  it("tells apart items with the same name in different notes", async () => {
    app.vault.files.set("Object/Equipment/Leoric.md", "# Leoric\n" + item("Dagger", "2H") + "\n" + item("Shield", "1H"));
    await hub.rebuildCatalog();
    expect(hub.lookup(entryKey({ ref: "[[Object/Equipment/Leoric#Dagger]]", qty: 1 }))?.category).toBe("2H");
    expect(hub.lookup(entryKey({ ref: "[[Weapons#Dagger]]", qty: 1 }))?.category).toBe("1H");
    expect(hub.itemNotePath({ ref: "[[Leoric#Dagger]]" })).toBe("Object/Equipment/Leoric.md");
    // By name alone, the first note found keeps it.
    expect(hub.lookup("dagger")?.notePath).toBe(WEAPONS);
    const [line] = await hub.equipment.lines([{ ref: "[[Leoric#Dagger]]", qty: 1 }], A);
    expect(line.type?.match).toBe("2H");
  });
  it("reads the right block for slots, sheet fields and line values", async () => {
    const lines = [
      { ref: "[[Weapons#Dagger]]", qty: 1 },
      { name: "Bow", qty: 1 },
    ];
    const out = await hub.equipment.lines(lines, A);
    // 5 DMG + Force modifier (20 -> +5)
    expect(out.map((l) => [l.type?.match, l.summary])).toEqual([
      ["1H", "1d4 10 DMG"],
      ["2H", undefined],
    ]);
    expect((await hub.equipment.item(lines[0])).link).toBe("[[Weapons#Dagger]]");
  });
});
