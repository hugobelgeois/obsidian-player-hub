import { describe, expect, it } from "vitest";
import { layoutSwitches, partsShown, sessionValues } from "../src/layout/switches";
import { newElement, type LayoutPart } from "../src/layout/model";
import { defaultTabLayout } from "../src/kit/layouts";

const part = (o: Partial<LayoutPart>): LayoutPart => ({ id: o.name ?? "p", name: "P", source: "none", elements: [], ...o });

describe("DM switches of the layouts", () => {
  it("one switch per key, in layout order; an element's switch is under its part's; labels default to names", () => {
    const a = part({
      name: "Shop",
      dmSwitch: { key: "town", notes: { key: "merchants", block: "merchant" } },
      elements: [newElement("group", { children: [newElement("button", { label: "Haggle {x}", dmSwitch: { key: "haggle" } })] })],
    });
    const b = part({ name: "Again", dmSwitch: { key: "town", label: "Other" } });
    const c = part({ name: "Open", elements: [newElement("text", { dmSwitch: { key: " " } })] });
    expect(layoutSwitches([{ parts: [a] }, undefined, { parts: [b, c] }])).toEqual([
      { key: "town", label: "Shop", desc: undefined, kind: "toggle", parent: undefined, buttons: undefined },
      { key: "merchants", label: "Open notes", kind: "notes", block: "merchant", folder: undefined, parent: "town", buttons: undefined },
      { key: "haggle", label: "Haggle", desc: undefined, kind: "toggle", parent: "town", buttons: undefined },
    ]);
  });
  it("a choice is a pick, not a gate: always shown, the first until the DM picks", () => {
    const p = part({ elements: [newElement("group", { label: "Place", dmSwitch: { key: "place", choices: ["Camp", "Town"] }, children: [newElement("text", { label: "Hi", dmSwitch: { key: "hi" } })] })] });
    const list = layoutSwitches([{ parts: [p] }]);
    expect(list.map((s) => [s.key, s.kind, s.parent])).toEqual([["place", "choice", undefined], ["hi", "toggle", undefined]]);
    expect(sessionValues(list, {})).toMatchObject({ place: "Camp", hi: false });
    expect(sessionValues(list, { place: "Town" }).place).toBe("Town");
    expect(sessionValues(list, { place: "Gone" }).place).toBe("Camp");
    expect(partsShown([p], sessionValues(list, { hi: true }))[0].elements[0].children).toHaveLength(1);
    expect(partsShown([p], sessionValues(list, {}))[0].elements[0].children).toHaveLength(0);
  });
  it("parts and elements whose switch is off are left out", () => {
    const layout = defaultTabLayout("inventory");
    const names = (values: Record<string, unknown>) => partsShown(layout.parts, values).map((p) => p.name);
    expect(names({})).toEqual(["Equipment", "Bag", "Bank, stashes and shops", "Text"]);
    // The places part's tabs: each sent only while its switch is on.
    const tabs = (values: Record<string, unknown>) => partsShown(layout.parts, values).find((p) => p.origin === "places")!.elements[0].children!.map((c) => c.label);
    expect(tabs({})).toEqual([]);
    expect(tabs({ bank: true, town: "yes" })).toEqual(["Bank"]);
    expect(tabs({ bank: true, stash: true, town: true })).toEqual(["Bank", "Stashes", "Shops"]);
    const shops = (values: Record<string, unknown>) => JSON.stringify(partsShown(layout.parts, values).find((p) => p.origin === "places"));
    expect(shops({ town: true })).not.toContain("Haggle (DC");
    expect(shops({ town: true, haggle: true })).toContain("Haggle (DC");
    // The layout itself is left as it was.
    expect(JSON.stringify(layout)).toContain("Haggle (DC");
  });
});

describe("text format", () => {
  it("becomes CSS, unsafe values left out", async () => {
    const { formatCss } = await import("../src/layout/model");
    expect(formatCss(undefined)).toBe("");
    expect(formatCss({ bold: true, italic: true, underline: true, strike: true, size: "1.4em", color: "#d04040", align: "center" })).toBe(
      "font-weight:700;font-style:italic;text-decoration:underline line-through;font-size:1.4em;color:#d04040;text-align:center",
    );
    expect(formatCss({ size: "1em;x:y", color: "red;background:url(x)" })).toBe("");
  });
});

describe("phone CSS in the live view", () => {
  it("goes under the view; the phone's page becomes the view; other body states are left out", async () => {
    const { scopeSelector } = await import("../src/ui/scopeCss");
    expect(scopeSelector(".ph-card", ".v")).toBe(".v .ph-card");
    expect(scopeSelector("html", ".v")).toBe(".v");
    expect(scopeSelector("body.player-hub-web *", ".v")).toBe(".v *");
    expect(scopeSelector("body.ph-dragging *", ".v")).toBeNull();
    expect(scopeSelector("bodyish", ".v")).toBe(".v bodyish");
  });
});
