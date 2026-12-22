import { describe, expect, it } from "vitest";
import { findDice, roll, rollShown } from "../src/web/dice";
import { seededRng } from "../src/kit/lib/expr";

const f = (t: string) => findDice(t).map((d) => [t.slice(d.start, d.end), d.formula]);

describe("dice text", () => {
  it("shows dice already rolled", () => {
    for (let v = 1; v <= 20; v++) expect(rollShown("1d20+3", [v])).toMatchObject({ total: v + 3, detail: `[${v}] + 3` });
    expect(rollShown("2d6 - 1d4", [6, 1, 4]).dice.map((d) => d.value)).toEqual([6, 1, 4]);
  });
  it("keeps the highest or lowest dice (advantage, disadvantage)", () => {
    expect(rollShown("2d20kh1+3", [4, 17])).toMatchObject({ total: 20, detail: "(4) [17] + 3" });
    expect(rollShown("2d20kl1+3", [4, 17])).toMatchObject({ total: 7, detail: "[4] (17) + 3" });
    expect(rollShown("2d20kh1", [9, 9]).dice.map((d) => !!d.dropped)).toEqual([false, true]);
    expect(rollShown("4d6kh3", [1, 6, 3, 5]).total).toBe(14);
    expect(f("Avantage : 2d20kh1+3")).toEqual([["2d20kh1+3", "2d20kh1+3"]]);
  });
  it("drops, explodes, counts and averages", () => {
    expect(rollShown("4d6dl1", [1, 6, 3, 5])).toMatchObject({ total: 14, detail: "(1) [6] [3] [5]" });
    expect(rollShown("3d6dh1", [2, 6, 3]).total).toBe(5);
    expect(rollShown("2d6!", [6, 2, 6, 1]).dice.map((d) => d.value)).toEqual([6, 2, 6, 1]);
    expect(rollShown("2d6!", [6, 2, 6, 1]).total).toBe(15);
    // Waves: the first throw, then what its 6 adds, then what that 6 adds.
    expect(rollShown("2d6!", [6, 2, 6, 1]).dice.map((d) => [d.wave, !!d.exploded])).toEqual([[0, true], [0, false], [1, true], [2, false]]);
    expect(rollShown("2d6", [6, 6]).dice[0].wave).toBeUndefined();
    expect(rollShown("3d6!", [6, 6, 1, 2, 6, 3]).dice.map((d) => d.wave)).toEqual([0, 0, 0, 1, 1, 2]);
    expect(rollShown("1d1!", [1]).dice).toHaveLength(1);
    expect(rollShown("5d6odd", [1, 2, 3, 4, 5])).toMatchObject({ total: 3, detail: "[1] [2] [3] [4] [5] → 3 odd" });
    expect(rollShown("5d6even+1", [1, 2, 3, 4, 5]).total).toBe(3);
    expect(rollShown("3d6kh2odd", [1, 3, 5]).total).toBe(2);
    expect(roll("2d6avg+1", () => 0.99)).toMatchObject({ total: 8, dice: [] });
    expect(roll("3d6avg").total).toBe(10);
    expect(f("Roll 4d6dl1, 3d6! or 5d6odd, 2D6AVG")).toEqual([
      ["4d6dl1", "4d6dl1"],
      ["3d6!", "3d6!"],
      ["5d6odd", "5d6odd"],
      ["2D6AVG", "2d6avg"],
    ]);
  });
  it("finds dice with modifiers", () => {
    expect(f("Hit: 1d8+5 damage")).toEqual([["1d8+5", "1d8+5"]]);
    expect(f("Axe (1d6) +3")).toEqual([["(1d6) +3", "1d6+3"]]);
    expect(f("9+5 (1d8+5)")).toEqual([["(1d8+5)", "1d8+5"]]);
    expect(f("2d6 + 1d4 - 1, d20")).toEqual([["2d6 + 1d4 - 1", "2d6+1d4-1"], ["d20", "d20"]]);
    expect(f("(roll 1d4)")).toEqual([["1d4", "1d4"]]);
  });
  it("ignores words and plain numbers", () => {
    expect(f("AC 7 +80, 3rd, add5d, 12")).toEqual([]);
  });
  it("rolls and sums", () => {
    const r = roll("2d6+1d4-1", seededRng(3));
    expect(r.dice).toHaveLength(3);
    expect(r.total).toBe(r.dice.reduce((s, d) => s + d.value, 0) - 1);
    expect(r.dice.every((d) => d.value >= 1 && d.value <= d.sides)).toBe(true);
    expect(r.detail).toMatch(/^\[\d\] \+ \[\d\] \+ \[\d\] − 1$/);
  });
});
