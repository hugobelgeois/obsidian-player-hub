import { describe, expect, it } from "vitest";
import { matchRule, planTabs, tabMarkdown, titlesIn } from "../src/pages/tabs";
import { DEFAULT_LAYOUTS, type TabRule } from "../src/settings";

const NOTE = `---
x: 1
---
\`\`\`statblock
name: Arek
\`\`\`
## Personnage
stats
### Compétences
skills
## Inventaire
\`\`\`inventory
items: []
\`\`\`
## Secrets
hidden
## Notes
a
## [[Carnet|Journal]] *perso*
b
## Notes
c
`;

const tpl = (rules: TabRule[] = []) => ({ rules, tabLevel: 2 });

describe("tabs", () => {
  it("makes the top of the note and each ## a tab by default", () => {
    const tabs = planTabs(NOTE, tpl(), "Arek");
    expect(tabs.map((t) => [t.id, t.title])).toEqual([
      ["intro", "Arek"],
      ["h:Personnage", "Personnage"],
      ["h:Inventaire", "Inventaire"],
      ["h:Secrets", "Secrets"],
      ["h:Notes", "Notes"],
      ["h:Journal perso", "Journal perso"],
      ["h:Notes#2", "Notes"],
    ]);
    expect(tabMarkdown(NOTE, tabs[1])).toBe("stats\n### Compétences\nskills\n");
    expect(tabMarkdown(NOTE, tabs[0])).not.toContain("x: 1");
  });
  it("applies rules: hidden, layout and label", () => {
    const tabs = planTabs(
      NOTE,
      tpl([
        { match: "secrets", display: "hidden" },
        { match: "Inventaire", display: "tab", layout: "inventory", label: "Bag" },
        { match: "/^notes$/", display: "hidden" },
        { match: "", display: "tab", label: "Sheet" },
        { match: "Personnage", display: "tab", layout: "gone" },
      ]),
      "Arek",
      DEFAULT_LAYOUTS,
    );
    expect(tabs.map((t) => t.title)).toEqual(["Sheet", "Personnage", "Bag", "Journal perso"]);
    expect(tabs[2].layout?.id).toBe("inventory");
    // A deleted layout: the tab shows its text as in the vault.
    expect(tabs[1].layout).toBeUndefined();
  });
  it("matches accent/case-insensitively and lists titles", () => {
    expect(matchRule([{ match: "competences", display: "tab" }], "Compétences")).toBeTruthy();
    expect(titlesIn([NOTE, "## Notes\n"], 2).find((t) => t.title === "Notes")?.count).toBe(2);
  });
});
