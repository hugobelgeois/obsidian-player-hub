import { describe, expect, it } from "vitest";
import { matchRule, planTabs, tabMarkdown, titlesIn } from "../src/pages/tabs";
import type { TabRule } from "../src/settings";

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

const tpl = (rules: TabRule[] = [], otherTitles: "tab" | "inside" | "hidden" = "tab") => ({ rules, tabLevel: 2, otherTitles });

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
  it("applies rules: hidden, inside, type and label", () => {
    const tabs = planTabs(
      NOTE,
      tpl([
        { match: "secrets", display: "hidden", type: "page" },
        { match: "Inventaire", display: "tab", type: "inventory", label: "Bag" },
        { match: "/^notes$/", display: "inside", type: "page" },
        { match: "", display: "tab", type: "page", label: "Sheet" },
      ]),
      "Arek",
    );
    expect(tabs.map((t) => t.title)).toEqual(["Sheet", "Personnage", "Bag", "Journal perso"]);
    expect(tabs[2].type).toBe("inventory");
    // "Notes" is shown inside the tab before it (Inventaire), heading included.
    expect(tabMarkdown(NOTE, tabs[2])).toContain("## Notes\na\n");
    expect(tabMarkdown(NOTE, tabs[3])).toContain("## Notes\nc\n");
  });
  it("other titles can default to hidden", () => {
    const tabs = planTabs(NOTE, tpl([{ match: "Personnage", display: "tab", type: "page" }], "hidden"), "Arek");
    expect(tabs.map((t) => t.id)).toEqual(["intro", "h:Personnage"]);
  });
  it("matches accent/case-insensitively and lists titles", () => {
    expect(matchRule([{ match: "competences", display: "tab", type: "page" }], "Compétences")).toBeTruthy();
    expect(titlesIn([NOTE, "## Notes\n"], 2).find((t) => t.title === "Notes")?.count).toBe(2);
  });
});
