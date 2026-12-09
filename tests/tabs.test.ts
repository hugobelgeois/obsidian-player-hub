import { describe, expect, it } from "vitest";
import { matchRule, planTabs, tabMarkdown, titlesIn } from "../src/pages/tabs";
import { type TabRule } from "../src/settings";
import { defaultTabLayout } from "../src/kit/layouts";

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
  it("applies rules: hidden, and each tab's own layout", () => {
    const inventory = defaultTabLayout("inventory");
    const tabs = planTabs(
      NOTE,
      tpl([
        { match: "secrets", display: "hidden" },
        { match: "Inventaire", display: "tab", layout: inventory },
        { match: "/^notes$/", display: "hidden" },
        { match: "Personnage", display: "tab", layout: { parts: [] } },
      ]),
      "Arek",
    );
    expect(tabs.map((t) => t.title)).toEqual(["Arek", "Personnage", "Inventaire", "Journal perso"]);
    expect(tabs[2].layout).toBe(inventory);
    // An empty layout: the tab shows its text as in the vault.
    expect(tabs[1].layout).toBeUndefined();
  });
  it("matches accent/case-insensitively and lists titles", () => {
    expect(matchRule([{ match: "competences", display: "tab" }], "Compétences")).toBeTruthy();
    expect(titlesIn([NOTE, "## Notes\n"], 2).find((t) => t.title === "Notes")?.count).toBe(2);
  });
});
