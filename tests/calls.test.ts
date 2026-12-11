import { beforeEach, describe, expect, it, vi } from "vitest";

const asked: string[] = [];
let readsOf: (name: string) => string[] = () => [];
vi.mock("../src/web/api", () => ({
  callAction: async (name: string) => {
    asked.push(name);
    return { result: name, reads: readsOf(name), writes: [] };
  },
}));

const calls = await import("../src/web/calls");

describe("ctx.get answers", () => {
  beforeEach(() => {
    calls.changed(null);
    asked.length = 0;
    readsOf = (name) => [`${name}.md`];
  });

  it("are shared until a note they read changes", async () => {
    await calls.get("a", {});
    await calls.get("b", {});
    await calls.get("a", {});
    expect(asked).toEqual(["a", "b"]);
    calls.changed(["a.md"]);
    await calls.get("a", {});
    await calls.get("b", {});
    expect(asked).toEqual(["a", "b", "a"]);
  });

  it("drop answers not back yet on any change, and every answer when anything may have changed", async () => {
    const p = calls.get("a", {});
    calls.changed(["other.md"]);
    await p;
    await calls.get("a", {});
    expect(asked).toEqual(["a", "a"]);
    calls.changed(null);
    await calls.get("a", {});
    expect(asked).toEqual(["a", "a", "a"]);
  });

  it("keep at most 300, the least recently used going first", async () => {
    readsOf = () => [];
    await calls.get("keep", {});
    for (let i = 0; i < 400; i++) {
      await calls.get(`n${i}`, {});
      if (i % 50 === 0) await calls.get("keep", {});
    }
    asked.length = 0;
    await calls.get("keep", {});
    await calls.get("n399", {});
    await calls.get("n0", {});
    expect(asked).toEqual(["n0"]);
  });
});
