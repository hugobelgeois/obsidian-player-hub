import { describe, expect, it } from "vitest";
import { evaluateFormula, type FormulaEnv, type FormulaItem } from "../src/kit/lib/formula";
import { setTopLevelKeys } from "../src/kit/lib/sheet";
import { equipInSlot, typeFor, unequip, autoSlot, slotContents, type EquipType } from "../src/kit/lib/equipment";
import { removeItem, type StackEntry } from "../src/kit/lib/items";

const STATS: Record<string, number> = { strength: 20, dexterity: 10 };
const ALIASES: Record<string, string> = { force: "strength", dexterite: "dexterity", "dextérité": "dexterity" };
const stat = (name: string, qualified: boolean) => {
  const n = name.toLowerCase();
  const v = STATS[n] ?? STATS[ALIASES[n] ?? ""];
  if (v === undefined) return null;
  const mod = Math.floor((v - 10) / 2);
  return qualified ? Math.max(0, mod * 2) : mod;
};

const armor: FormulaItem = {
  name: "Armure Os Dragon",
  link: "[[Armure Os Dragon]]",
  fields: {
    category: "body",
    material: [{ name: "Matériau", desc: "Os (légendaire) (8 AC, 40 DR)" }],
    enchant: [
      { name: "Modificateur", desc: "+Dextérité AC" },
      { name: "Impénétrable", desc: "+2 * Force(Paladin) DR" },
      { name: "Renforcement", desc: "A chaque fois que vous perdez des HP" },
    ],
    resistances: [
      { name: "Invulnérable", desc: "Feu" },
      { name: "Résistance", desc: "Contondant, Foudre, Air" },
    ],
  },
};
const shield: FormulaItem = {
  name: "Bouclier Dragon",
  link: "[[Bouclier Dragon]]",
  fields: {
    category: "shield",
    material: [{ name: "Matériau (100%)", desc: "Os (légendaire) (-4 AC, 40 DR)" }],
    resistances: [{ name: "Résistance", desc: "Feu, Foudre" }],
    gem: ["Simple", "-", "-", "Air"],
  },
};
const env = (items: FormulaItem[]): FormulaEnv => ({ items, sheet: { lvl: 16 }, stat });

describe("formulas", () => {
  it("sums tagged values with stats, like the sheet's armor class", () => {
    const f = `"{sum(tag('AC', material, enchant))} {signed(sum(tag('DR', material, enchant) + at(gem, 1)))}"`;
    expect(evaluateFormula(f, env([armor, shield]))).toBe("4 +100");
    expect(evaluateFormula("sum(tag('AC', material, enchant))", env([armor, shield]))).toBe(4);
  });
  it("merges named lists and lists names/links", () => {
    expect(evaluateFormula("merge(resistances)", env([armor, shield]))).toEqual([
      { name: "Invulnérable", desc: "Feu" },
      { name: "Résistance", desc: "Contondant, Foudre, Air, Feu" },
    ]);
    expect(evaluateFormula("names()", env([armor, shield]))).toEqual(["Armure Os Dragon", "Bouclier Dragon"]);
    expect(evaluateFormula("links()", env([shield]))).toEqual(["[[Bouclier Dragon]]"]);
    expect(evaluateFormula('list("{name}: {category}")', env([armor]))).toEqual(["Armure Os Dragon: body"]);
    expect(evaluateFormula("lvl + count()", env([armor]))).toBe(17);
  });
});

describe("sheet fields", () => {
  const BODY = `layout: Player
name: Arek
equipped: ["Old"]
resistances:
  - name: X
    desc: Y
speed: 4
stats: [1, 2]`;
  it("replaces, removes and adds top-level keys in place", () => {
    const out = setTopLevelKeys(BODY, { equipped: ["Hache 1", "Cape"], resistances: [{ name: "Résistance", desc: "Feu, Foudre" }], speed: undefined, ac: "4 +100" });
    expect(out).toBe(`layout: Player
name: Arek
equipped: ["Hache 1", "Cape"]
resistances:
  - name: Résistance
    desc: Feu, Foudre
stats: [1, 2]
ac: 4 +100`);
  });
});

describe("slots", () => {
  const TYPES: EquipType[] = [
    { match: "1H", slots: ["main", "off"], all: false },
    { match: "2H", slots: ["main", "off"], all: true },
    { match: "shield", slots: ["off"], all: false },
  ];
  const cat: Record<string, string> = { axe: "1H", sword: "1H", claw: "2H", shield: "shield", potion: "" };
  const typeOf = (e: StackEntry) => typeFor(TYPES, cat[String(e.name)]);
  const bag = (): StackEntry[] => [
    { name: "axe", qty: 1, equipped: true, slot: "main" },
    { name: "shield", qty: 1, equipped: true, slot: "off" },
    { name: "sword", qty: 2 },
    { name: "claw", qty: 1 },
    { name: "potion", qty: 3 },
  ];
  it("swaps the item already in the slot back to the bag", () => {
    const out = equipInSlot(bag(), 2, "main", typeOf);
    expect(out.filter((e) => e.equipped).map((e) => [e.name, e.slot])).toEqual([["shield", "off"], ["sword", "main"]]);
    expect(out.find((e) => e.name === "sword" && !e.equipped)?.qty).toBe(1);
    expect(out.find((e) => e.name === "axe")).toEqual({ name: "axe", qty: 1 });
  });
  it("a two-handed item frees both hands", () => {
    const out = equipInSlot(bag(), 3, "main", typeOf);
    expect(out.filter((e) => e.equipped).map((e) => e.name)).toEqual(["claw"]);
    expect(autoSlot(out, TYPES[0], typeOf)).toBe("main");
  });
  it("a stack can have one unit in each hand", () => {
    // The second sword joins the first: one line, slot "main,off". The axe and shield go back to the bag.
    let out = equipInSlot(bag(), 2, "main", typeOf);
    const i = out.findIndex((e) => e.name === "sword" && !e.equipped);
    out = equipInSlot(out, i, "off", typeOf);
    expect(out.filter((e) => e.equipped)).toEqual([{ name: "sword", qty: 2, equipped: true, slot: "main,off" }]);
    const j = out.findIndex((e) => e.name === "sword");
    expect(slotContents(out, [{ id: "main", name: "M" }, { id: "off", name: "O" }], typeOf)).toEqual(new Map([["main", j], ["off", j]]));
    expect(out.find((e) => e.name === "shield")).toEqual({ name: "shield", qty: 1 });

    // Unequip only the one in the off hand.
    let one = unequip(out, j, "off");
    expect(one.filter((e) => e.name === "sword")).toEqual([
      { name: "sword", qty: 1, equipped: true, slot: "main" },
      { name: "sword", qty: 1 },
    ]);

    // A two-handed item replaces both: both swords go back to one bag stack.
    one = equipInSlot(out, out.findIndex((e) => e.name === "claw"), "main", typeOf);
    expect(one.filter((e) => e.name === "sword")).toEqual([{ name: "sword", qty: 2 }]);

    // Already in that slot: no change.
    expect(equipInSlot(out, j, "main", typeOf, "off")).toEqual(out);

    // A 1H in the off hand sends just that sword back.
    one = equipInSlot(out, out.findIndex((e) => e.name === "axe"), "off", typeOf);
    expect(one.filter((e) => e.equipped)).toEqual([
      { name: "sword", qty: 1, equipped: true, slot: "main" },
      { name: "axe", qty: 1, equipped: true, slot: "off" },
    ]);
    expect(one.find((e) => e.name === "sword" && !e.equipped)?.qty).toBe(1);
  });
  it("selling one of two equipped units keeps one slot", () => {
    const c = { purse: {}, items: [{ name: "sword", qty: 2, equipped: true, slot: "main,off" }] as StackEntry[] };
    expect(removeItem(c, { index: 0 }, 1).container.items).toEqual([{ name: "sword", qty: 1, equipped: true, slot: "main" }]);
  });
  it("refuses the wrong slot and unequips", () => {
    expect(() => equipInSlot(bag(), 1, "main", typeOf)).toThrow();
    expect(() => equipInSlot(bag(), 4, "main", typeOf)).toThrow();
    const out = unequip(bag(), 0);
    expect(out.find((e) => e.name === "axe")).toEqual({ name: "axe", qty: 1 });
  });
});

describe("max / min with several numbers", () => {
  const env: FormulaEnv = { items: [{ name: "Dagger", link: "[[Dagger]]", fields: { material: [{ desc: "5 DMG" }], gem: ["x", -9] } }], sheet: {}, stat: () => null };
  it("never goes below 0", () => {
    expect(evaluateFormula(`"{max(sum(tag('DMG', material) + at(gem, 1)), 0)} DMG"`, env)).toBe("0 DMG");
    expect(evaluateFormula("min(3, 7, 5)", env)).toBe(3);
    expect(evaluateFormula("max(sum(tag('DMG', material)), 0)", env)).toBe(5);
  });
});
