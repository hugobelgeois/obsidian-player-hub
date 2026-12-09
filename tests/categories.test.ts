import { describe, expect, it } from "vitest";
import { categoryTab, shownTabs, OTHER_TAB } from "../src/kit/lib/categories";

const tabs = [
  { name: "Equipment", categories: "body, cape, 1H, 2H, shield" },
  { name: "Potions", categories: "potion, Ingrédients" },
];

describe("category tabs", () => {
  it("puts an item in the first tab listing its category, case and accent insensitive", () => {
    expect(categoryTab(tabs, "1h")).toBe("Equipment");
    expect(categoryTab(tabs, "ingredients")).toBe("Potions");
    expect(categoryTab(tabs, "Invocation")).toBe(OTHER_TAB);
    expect(categoryTab(tabs, undefined)).toBe(OTHER_TAB);
  });
  it("shows only tabs holding items, Other last, and none when a single Other tab", () => {
    expect(shownTabs(tabs, ["Potions", "Other", "Equipment"])).toEqual(["Equipment", "Potions", "Other"]);
    expect(shownTabs(tabs, ["Other", "Other"])).toEqual([]);
    expect(shownTabs(tabs, ["Equipment"])).toEqual(["Equipment"]);
  });
});
