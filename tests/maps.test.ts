import { describe, expect, it } from "vitest";
import { addTo, count, dropOldest, pushTo, removeFrom, setLatest } from "../src/maps";

describe("map helpers", () => {
  it("keeps the latest entries, a value put again counting as new", () => {
    const m = new Map<string, number>();
    for (const k of ["a", "b", "c"]) setLatest(m, k, 1, 3);
    setLatest(m, "a", 2, 3);
    setLatest(m, "d", 1, 3);
    expect([...m.keys()]).toEqual(["c", "a", "d"]);
    const dropped: string[] = [];
    dropOldest(m, 1, (k) => (dropped.push(k), m.delete(k)));
    expect(dropped).toEqual(["c", "a"]);
  });
  it("indexes sets, lists and counts, leaving out what is emptied", () => {
    const sets = new Map<string, Set<number>>();
    addTo(sets, "x", 1);
    addTo(sets, "x", 2);
    removeFrom(sets, "x", 1);
    expect([...sets.get("x")!]).toEqual([2]);
    removeFrom(sets, "x", 2);
    removeFrom(sets, "y", 2);
    expect(sets.size).toBe(0);
    const lists = new Map<string, number[]>();
    pushTo(lists, "x", 1);
    pushTo(lists, "x", 2);
    expect(lists.get("x")).toEqual([1, 2]);
    const counts = new Map<string, number>();
    count(counts, "x", 1);
    count(counts, "x", 1);
    count(counts, "x", -1);
    expect(counts.get("x")).toBe(1);
    count(counts, "x", -1);
    expect(counts.has("x")).toBe(false);
  });
});
