import { describe, expect, it } from "vitest";
import { loadSettings } from "../src/migrate";
import { newTemplate } from "../src/settings";
import { cloneElement, clonePart, newElement, newPart, type LayoutElement } from "../src/layout/model";
import { hasLoop, holdsElement, linkGlobalElements, localElement, makeGlobalElement, unlinkElement } from "../src/layout/globals";

describe("older global parts", () => {
  it("become global elements: each tab holding one gets a part of its own (its data, setup, CSS) holding the element", () => {
    const g = { ...newPart("Shared", { source: "action", action: "inventory", setup: "return {}", css: ".x{}", elements: [newElement("text", { label: "hi" })] }), global: "" };
    g.global = g.id;
    const t = newTemplate("P");
    t.rules = [
      { match: "A", display: "tab", layout: { parts: [g] } },
      { match: "B", display: "tab", layout: { parts: [g, { ...newPart("Gone"), global: "nope" } as never] } },
    ];
    const saved = JSON.parse(JSON.stringify({ templates: [t], globalParts: [g], scripts: { libs: [], actions: [], blocks: [] }, layoutsVersion: 4 }));
    const s = loadSettings(saved);
    const [a, b] = s.templates[0].rules.map((r) => r.layout!.parts);
    const E = s.globalElements.find((e) => e.globalName === "Shared")!;
    expect(E).toMatchObject({ id: `${g.id}-el`, type: "group", global: `${g.id}-el` });
    expect(E.children![0].label).toBe("hi");
    // Parts of their own, holding the same element.
    expect(a[0]).not.toBe(b[0]);
    expect(a[0]).toMatchObject({ id: g.id, name: "Shared", source: "action", action: "inventory", setup: "return {}", css: ".x{}" });
    expect("global" in a[0]).toBe(false);
    expect(a[0].elements[0]).toBe(E);
    expect(b[0].elements[0]).toBe(E);
    // A part linked to a global part that is gone becomes the tab's own.
    expect("global" in b[1]).toBe(false);
    expect("globalParts" in s).toBe(false);
  });

  it("one drawing code blocks in notes becomes an element reading the block drawn (its CSS goes global)", () => {
    const saved = { templates: [], scripts: { libs: [], actions: [], blocks: [] }, globalCss: "", layoutsVersion: 3 };
    const s = loadSettings(saved);
    const inv = s.globalElements.find((e) => e.vaultBlocks === "inventory, bank, stash")!;
    expect(inv.source).toEqual({ lang: "inventory, bank, stash", view: "container-view" });
    expect(s.globalElements.map((e) => e.vaultBlocks)).toEqual(["inventory, bank, stash", "merchant", "loot"]);
    expect(s.globalCss).toContain(".ph-struck");
  });
});

describe("global elements", () => {
  const card = () => newElement("group", { label: "Card", children: [newElement("text", { label: "inside" })] });

  it("making an element global keeps it in place, linked; copies are not linked", () => {
    const globals: LayoutElement[] = [];
    const e = card();
    makeGlobalElement(e, globals);
    expect(e.global).toBe(e.id);
    expect(e.globalName).toBe("Card");
    expect(globals).toEqual([e]);
    const c = cloneElement(e);
    expect(c.global).toBeUndefined();
    expect(c.globalName).toBeUndefined();
    // A part copied with a global element in it holds a copy of its own.
    const p = newPart("P", { elements: [e] });
    expect(clonePart(p).elements[0].global).toBeUndefined();
  });

  it("saved settings hold one object per global element, in every part and tab, inside global ones too", () => {
    const inner = newElement("text", { label: "inner" });
    const g = card();
    const globals: LayoutElement[] = [];
    makeGlobalElement(inner, globals);
    g.children!.push(inner);
    makeGlobalElement(g, globals);
    const gp = { ...newPart("Shared", { elements: [g] }), global: "" };
    gp.global = gp.id;
    const t = newTemplate("P");
    t.rules = [
      { match: "A", display: "tab", layout: { parts: [newPart("A", { elements: [newElement("row", { children: [g] })] })] } },
      { match: "B", display: "tab", layout: { parts: [gp, newPart("B", { elements: [{ ...newElement("text"), global: "nope" }] })] } },
    ];
    const saved = JSON.parse(
      JSON.stringify({ templates: [t], globalParts: [gp], globalElements: globals, scripts: { libs: [], actions: [], blocks: [] }, layoutsVersion: 99 }),
    );
    const s = loadSettings(saved);
    const [I, G] = s.globalElements;
    // (the older global part became a global element too: a group holding G)
    const [a, b] = s.templates[0].rules.map((r) => r.layout!.parts);
    expect(a[0].elements[0].children![0]).toBe(G);
    expect(b[0].elements[0].children![0]).toBe(G);
    expect(G.children![1]).toBe(I);
    // Linked to a global element that is gone: a copy of its own.
    expect(b[1].elements[0].global).toBeUndefined();
    G.label = "Renamed";
    expect(b[0].elements[0].children![0].label).toBe("Renamed");
  });

  it("Ctrl+Z puts the content back into the global element itself", () => {
    const globals: LayoutElement[] = [];
    const g = card();
    makeGlobalElement(g, globals);
    const parts = [newPart("P", { elements: [g] })];
    const snap = structuredClone(parts);
    g.label = "Changed";
    g.children!.length = 0;
    linkGlobalElements(snap.map((p) => p.elements), globals, true);
    expect(snap[0].elements[0]).toBe(g);
    expect(g.label).toBe("Card");
    expect(g.children).toHaveLength(1);
    expect(g.globalName).toBe("Card");
  });

  it("unlinking makes copies of their own; global elements inside stay linked", () => {
    const globals: LayoutElement[] = [];
    const inner = newElement("text");
    makeGlobalElement(inner, globals);
    const g = newElement("group", { children: [inner] });
    makeGlobalElement(g, globals);
    const local = localElement(g, globals);
    expect(local.global).toBeUndefined();
    expect(local.id).toBe(g.id);
    expect(local.children![0]).toBe(inner);
    const a = [g];
    const b = [newElement("row", { children: [g] })];
    unlinkElement([a, b], g, globals);
    expect(a[0]).not.toBe(g);
    expect(a[0].global).toBeUndefined();
    expect(b[0].children![0]).not.toBe(g);
    expect(holdsElement([a, b], g)).toBe(false);
    expect(holdsElement([a, b], inner)).toBe(true);
  });

  it("finds an element put inside itself, and cuts the loop when linking", () => {
    const globals: LayoutElement[] = [];
    const g = newElement("group");
    makeGlobalElement(g, globals);
    g.children!.push(g);
    expect(hasLoop([[g]])).toBe(true);
    const list = [g];
    linkGlobalElements([list], globals);
    expect(hasLoop([list])).toBe(false);
  });
});
