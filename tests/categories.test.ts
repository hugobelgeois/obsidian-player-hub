import { describe, expect, it } from "vitest";
import { categoryTab, OTHER_TAB } from "../src/kit/lib/categories";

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
});
