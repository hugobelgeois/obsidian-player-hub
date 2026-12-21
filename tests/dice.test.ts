import { describe, expect, it } from "vitest";
import { findDice, roll, rollShown } from "../src/web/dice";
import { seededRng } from "../src/kit/lib/expr";

const f = (t: string) => findDice(t).map((d) => [t.slice(d.start, d.end), d.formula]);

describe("dice text", () => {
  it("shows dice already rolled", () => {
    for (let v = 1; v <= 20; v++) expect(rollShown("1d20+3", [v])).toMatchObject({ total: v + 3, detail: `[${v}] + 3` });
    expect(rollShown("2d6 - 1d4", [6, 1, 4]).dice.map((d) => d.value)).toEqual([6, 1, 4]);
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
