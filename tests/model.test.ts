import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { evaluate, seededRng, parsePercent } from "../src/kit/lib/expr";
import { parseRuleset, readStat, RulesetError, statModifier } from "../src/kit/lib/ruleset";
import { adjustPurse, coinsValue, formatAmount, formatPurse, makeChange, parseAmount, parseCoins } from "../src/kit/lib/money";
import { addItem, characterCapacity, linkTarget, removeItem, usedCapacity, type ItemInfo } from "../src/kit/lib/items";
import { parseLootTable, rollLoot } from "../src/kit/lib/loot";
import { buyPrice, parseMerchant, rollStock, sellPrice } from "../src/kit/lib/trade";
import { withdrawNet } from "../src/kit/lib/bank";
import { parseContainerBlock, serializeContainerBlock } from "../src/kit/lib/blocks";
import { itemFromNote, itemsFromTables } from "../src/kit/lib/catalog";

const rules = parseRuleset(
  parseYaml(`
currencies:
  - { id: pc, value: 1 }
  - { id: pa, value: 100 }
  - { id: pe, value: 5000, display: false }
  - { id: po, value: 10000 }
  - { id: pp, value: 100000 }
capacity:
  mode: slots
  base: 20
  sizes: { Tiny: 0.5, Small: 1, Normal: 2, Large: 4 }
  defaultSize: Small
  coinsPerSlot: 500
stats:
  source: statblock
  field: stats
  names: [Force, Dex, Mental, Perception, Charisme]
  modifier: "floor((x - 10) / 2)"
trade:
  buyback: 50%
  tax: 5%
  market: { Normal: 1, Shortage: 2, Abundance: 0.5 }
bank:
  withdrawFee: 5%
loot:
  defaultStat: Perception
  baseline: 10
  extraDrawEvery: 5
`),
);

const catalog: Record<string, ItemInfo> = {
  "healing potion": { key: "healing potion", name: "Healing potion", price: 500, size: "Tiny", category: "Consumable", details: {} },
  "long sword": { key: "long sword", name: "Long sword", price: 20000, size: "Normal", category: "Weapon", details: {} },
  bag: { key: "bag", name: "Bag", price: 100, size: "Normal", holds: 6, details: {} },
};
const lookup = (k: string) => catalog[k];

describe("expr", () => {
  it("does arithmetic and functions", () => {
    expect(evaluate("floor((x - 10) / 2)", { vars: { x: 15 } })).toBe(2);
    expect(evaluate("floor((x - 10) / 2)", { vars: { x: 7 } })).toBe(-2);
    expect(evaluate("max(1, 2*3) - -1")).toBe(7);
  });
  it("rolls dice within range", () => {
    const rng = seededRng(1);
    for (let i = 0; i < 200; i++) {
      const v = evaluate("2d6 + 1", { rng });
      expect(v).toBeGreaterThanOrEqual(3);
      expect(v).toBeLessThanOrEqual(13);
    }
    expect(evaluate("d1")).toBe(1);
  });
  it("resolves variables case-insensitively", () => {
    expect(evaluate("1d1 + Charisme", { vars: { charisme: 3 } })).toBe(4);
  });
  it("rejects junk", () => {
    expect(() => evaluate("2 + ; drop")).toThrow();
    expect(() => evaluate("unknown")).toThrow();
  });
  it("parses percents", () => {
    expect(parsePercent("50%", 0)).toBe(0.5);
    expect(parsePercent(0.05, 0)).toBe(0.05);
    expect(parsePercent(5, 0)).toBe(0.05);
  });
});

describe("ruleset", () => {
  it("fills defaults", () => {
    const r = parseRuleset({});
    expect(r.currencies.length).toBe(1);
    expect(r.capacity.mode).toBe("none");
  });
  it("reports errors clearly", () => {
    expect(() => parseRuleset({ capacity: { mode: "bulk" } })).toThrow(RulesetError);
    expect(() => parseRuleset({ stats: { modifier: "x +" } })).toThrow(/stats.modifier/);
  });
  it("computes modifiers", () => {
    expect(statModifier(rules, 20)).toBe(5);
  });
  it("reads a base plus bonuses, for the modifier", () => {
    expect(readStat("16+2")).toEqual({ value: 18, base: 16 });
    expect(readStat(" 13 ")).toBe(13);
    expect(readStat("")).toBeNaN();
    const capped = parseRuleset({ stats: { modifier: "floor((min(min(base, 20) + bonus, 30) - 10) / 2)" } });
    expect(statModifier(capped, readStat("20+4"))).toBe(7);
    expect(statModifier(capped, readStat("22+4"))).toBe(7);
    expect(statModifier(capped, readStat("20+15"))).toBe(10);
    expect(statModifier(capped, 15)).toBe(2);
  });
});

describe("money", () => {
  it("shows a bank purse as change, other purses as their coins", () => {
    // pp makes change here (display is on); 3548371 pc = 35 pp 4 po 83 pa 71 pc.
    expect(formatPurse(rules, parseCoins(rules, 3548371), true)).toBe("35 pp 4 po 83 pa 71 pc");
    expect(formatPurse(rules, parseCoins(rules, 3548371), false)).toBe("3548371 pc");
    const noPp = parseRuleset({ currencies: [{ id: "pc", value: 1 }, { id: "pa", value: 100 }, { id: "po", value: 10000 }, { id: "pp", value: 100000, display: false }] });
    expect(formatPurse(noPp, parseCoins(noPp, "3548371"), true)).toBe("354 po 83 pa 71 pc");
  });
  it("parses and formats", () => {
    expect(parseAmount(rules, "2 po 15 pa 30 pc")).toBe(21530);
    expect(parseAmount(rules, "2po")).toBe(20000);
    expect(parseAmount(rules, 15)).toBe(15);
    expect(formatAmount(rules, 21530)).toBe("2 po 15 pa 30 pc");
    expect(() => parseCoins(rules, "3 zz")).toThrow(/Unknown currency/);
  });
  it("skips non-display currencies when making change", () => {
    expect(makeChange(rules, 5000)).toEqual({ pa: 50 });
  });
  it("pays and refuses overspending", () => {
    const purse = parseCoins(rules, "1 po");
    expect(coinsValue(rules, adjustPurse(rules, purse, -250))).toBe(9750);
    expect(() => adjustPurse(rules, purse, -20000)).toThrow(/Not enough money/);
    expect(adjustPurse(rules, purse, 30)).toEqual({ po: 1, pc: 30 });
  });
});

describe("items & capacity", () => {
  it("reads link targets", () => {
    expect(linkTarget("[[Folder/Long sword|Sword]]")).toBe("Long sword");
  });
  it("stacks, removes and counts capacity", () => {
    let c = { purse: parseCoins(rules, "600 pc"), items: [] as any[] };
    c = addItem(c, { name: "Healing potion", qty: 2 });
    c = addItem(c, { ref: "[[Healing potion]]", qty: 1 });
    expect(c.items).toHaveLength(1);
    expect(c.items[0].qty).toBe(3);
    c = addItem(c, { ref: "[[Long sword]]", qty: 1, equipped: true });
    c = addItem(c, { ref: "[[Long sword]]", qty: 1 });
    // potions 3*0.5 + unequipped sword 2 + coins ceil(600/500)=2
    expect(usedCapacity(rules, c, lookup)).toBe(5.5);
    const r = removeItem(c, { key: "long sword" }, 1);
    expect(r.container.items.find((e) => e.equipped)).toBeTruthy();
    expect(r.container.items).toHaveLength(2);
    expect(() => removeItem(c, { key: "healing potion" }, 9)).toThrow(/Only 3/);
  });
  it("rounds each line, or each category when stacked", () => {
    const info: Record<string, ItemInfo> = {
      a: { key: "a", name: "A", capacity: 0.3, category: "Bone", details: {} },
      b: { key: "b", name: "B", capacity: 0.6, category: "bone", details: {} },
      c: { key: "c", name: "C", capacity: 1.5, category: "1H", details: {} },
    };
    const look = (k: string) => info[k];
    const c = { purse: {}, items: [{ name: "A", qty: 1 }, { name: "B", qty: 1 }, { name: "C", qty: 1, equipped: true }] };
    const cap = (round: string, stackByCategory: boolean) => ({ ...rules, capacity: { ...rules.capacity, round, stackByCategory } }) as typeof rules;
    expect(usedCapacity(cap("up", false), c, look)).toBe(2); // 1 + 1, the equipped C is free
    expect(usedCapacity(cap("up", true), c, look)).toBe(1); // 0.9 -> 1
    expect(usedCapacity(cap("up", true), c, look, true)).toBe(3); // + 1.5 -> 2
    expect(usedCapacity(cap("down", false), c, look, true)).toBe(1);
    expect(usedCapacity(cap("none", true), c, look, true)).toBe(2.4);
  });
  it("adds container capacity", () => {
    const c = { purse: {}, items: [{ name: "Bag", qty: 1 }] };
    expect(characterCapacity(rules, c, lookup)).toBe(26);
    expect(characterCapacity(rules, c, lookup, 10)).toBe(10);
  });
});

describe("loot", () => {
  const table = parseLootTable(
    parseYaml(`
draws: 1
entries:
  - { weight: 50, name: Coins, qty: "2d6 pa" }
  - { weight: 50, ref: "[[Healing potion]]", qty: 1d2 }
  - { weight: 1000, ref: "[[Long sword]]", threshold: 30 }
`),
    rules,
  );
  it("uses the default stat and is deterministic with a seed", () => {
    expect(table.stat).toBe("Perception");
    const a = rollLoot(table, rules, { Perception: 14 }, seededRng(7));
    const b = rollLoot(table, rules, { Perception: 14 }, seededRng(7));
    expect(a).toEqual(b);
    expect(a.modifier).toBe(2);
  });
  it("never gives threshold items below the threshold", () => {
    for (let s = 0; s < 100; s++) {
      const r = rollLoot(table, rules, { Perception: 10 }, seededRng(s));
      expect(r.drops.some((d) => d.item?.ref === "[[Long sword]]")).toBe(false);
      for (const d of r.drops) if (d.coins) expect(d.coins % 100).toBe(0);
    }
  });
  it("gives extra draws on high rolls", () => {
    const r = rollLoot(table, rules, { Perception: 30 }, seededRng(3));
    expect(r.total).toBeGreaterThanOrEqual(11);
    expect(r.draws).toBe(1 + Math.floor((r.total - 10) / 5));
  });
});

describe("trade & bank", () => {
  const m = parseMerchant(
    { name: "Forge", market: { Weapon: "Shortage" }, stock: [{ ref: "[[Long sword]]", qty: "1d1+1" }, { name: "Healing potion", qty: 3, price: "6 pa" }] },
    rules,
    "x",
  );
  it("prices with market state and overrides", () => {
    expect(buyPrice(rules, m, m.stock[0], lookup)).toBe(40000);
    expect(buyPrice(rules, m, m.stock[1], lookup)).toBe(600);
    // 20000 * 0.5 * 2 * 0.95
    expect(sellPrice(rules, m, { ref: "[[Long sword]]", qty: 1 }, lookup)).toBe(19000);
    expect(sellPrice(rules, m, { name: "Unknown", qty: 1 }, lookup)).toBeUndefined();
  });
  it("rolls stock", () => {
    expect(m.rolled).toBe(false);
    expect(rollStock(m, seededRng(1)).stock[0].qty).toBe(2);
  });
  it("a rarity's ratio: what is left of a unit is a chance", () => {
    const rare = parseMerchant({ rarity: { rare: "30%", Epic: 7, Bad: "x" }, stock: [{ name: "Ruby", qty: 2, rarity: "Rare" }] }, rules, "x");
    expect(rare.rarity).toEqual({ rare: 0.3, Epic: 0.07, Bad: 1 });
    expect(rollStock(rare, () => 0.59).stock.map((s) => s.qty)).toEqual([1]);
    expect(rollStock(rare, () => 0.61).stock).toEqual([]);
  });
  it("takes the withdraw fee", () => {
    expect(withdrawNet(rules, 10000)).toEqual({ net: 9500, fee: 500 });
  });
});

describe("blocks", () => {
  it("round-trips an inventory block", () => {
    const raw = parseYaml(`
purse: 2 po 15 pa
note: keep me
items:
  - { ref: "[[Long sword]]", qty: 1, equipped: true }
  - { name: Healing potion, qty: 3, quality: fine }
`);
    const b = parseContainerBlock("inventory", raw, rules);
    const text = serializeContainerBlock(b, rules);
    expect(text).toContain(`purse: 2 po 15 pa`);
    expect(text).toContain(`- { ref: "[[Long sword]]", qty: 1, equipped: true }`);
    expect(text).toContain(`note: keep me`);
    const again = parseContainerBlock("inventory", parseYaml(text), rules);
    expect(again).toEqual(b);
  });
  it("parses stash access", () => {
    const b = parseContainerBlock("stash", { access: ["[[Arek]]", "Dara"] }, rules);
    expect(b.access).toEqual(["Arek", "Dara"]);
  });
});

describe("catalog", () => {
  it("reads markdown tables", () => {
    const items = itemsFromTables(
      `# Potions\n\n| Name | Price | Size | Effect |\n| --- | --- | --- | --- |\n| Healing potion | 5 pa | Tiny | Heals 2d4 |\n| [[Elixir]] | 2 po | Tiny | |\n`,
      rules,
      "Object/Catalog/Potions.md",
    );
    expect(items.map((i) => i.name)).toEqual(["Healing potion", "Elixir"]);
    expect(items[0].price).toBe(500);
    expect(items[0].details.Effect).toBe("Heals 2d4");
  });
  it("reads item notes", () => {
    const it = itemFromNote("Hache 1", { price: "3 po", rarity: "Rare", tags: ["x"] }, rules, "Object/Equipment/Hache 1.md");
    expect(it?.price).toBe(30000);
    expect(it?.key).toBe("hache 1");
  });
});
