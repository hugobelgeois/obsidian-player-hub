import { describe, expect, it } from "vitest";
import { loadSettings } from "../src/migrate";
import { newTemplate } from "../src/settings";
import { clonePart, newElement, newPart } from "../src/layout/model";
import { linkGlobalParts, localCopy, makeGlobal, setPartContent } from "../src/layout/globals";

describe("global parts", () => {
  it("making a part global keeps it in its tab, linked; copies are not linked", () => {
    const globals: ReturnType<typeof newPart>[] = [];
    const p = newPart("Shared", { elements: [newElement("text", { label: "hi" })] });
    makeGlobal(p, globals);
    expect(p.global).toBe(p.id);
    expect(globals).toEqual([p]);
    expect(clonePart(p).global).toBeUndefined();
    const own = localCopy(p);
    expect(own.global).toBeUndefined();
    expect(own.id).toBe(p.id);
  });

  it("saved settings hold one object per global part, in every tab", () => {
    const g = newPart("Shared", { elements: [newElement("text", { label: "hi" })] });
    makeGlobal(g, []);
    const t = newTemplate("P");
    t.rules = [
      { match: "A", display: "tab", layout: { parts: [g] } },
      { match: "B", display: "tab", layout: { parts: [g, { ...newPart("Gone"), global: "nope" }] } },
    ];
    const saved = JSON.parse(JSON.stringify({ templates: [t], globalParts: [g], scripts: { libs: [], actions: [], blocks: [] }, layoutsVersion: 99 }));
    const s = loadSettings(saved);
    const [a, b] = s.templates[0].rules.map((r) => r.layout!.parts);
    expect(a[0]).toBe(s.globalParts[0]);
    expect(b[0]).toBe(s.globalParts[0]);
    // A part linked to a global part that is gone becomes the tab's own.
    expect(b[1].global).toBeUndefined();
    // Edits through one tab show in the other.
    a[0].name = "Renamed";
    expect(b[0].name).toBe("Renamed");
  });

  it("puts content back into a global part without changing its object", () => {
    const g = newPart("G");
    makeGlobal(g, []);
    const before = structuredClone(g);
    g.name = "Changed";
    g.elements.push(newElement("text"));
    setPartContent(g, before);
    expect(g.name).toBe("G");
    expect(g.elements).toHaveLength(0);
    expect(g.global).toBe(g.id);
  });

  it("links the tabs given", () => {
    const g = newPart("G");
    makeGlobal(g, []);
    const l = { parts: [structuredClone(g)] };
    linkGlobalParts([l], [g]);
    expect(l.parts[0]).toBe(g);
  });
});
