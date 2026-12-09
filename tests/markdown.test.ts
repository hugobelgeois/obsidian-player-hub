import { describe, expect, it } from "vitest";
import { findBlocks, findSection, parseTables, splitSections, upsertBlock } from "../src/vault/markdown";

const NOTE = `---
tags: [x]
---
\`\`\`statblock
name: Arek
\`\`\`

## Compétences
| A | B |
| - | - |

## Inventaire
Some text
\`\`\`inventory
purse: 1 po
items: []
\`\`\`

\`\`\`md
## Not a heading
\`\`\`

## Banque
\`\`\`statblock
name: Bank thing
\`\`\`
`;

describe("sections", () => {
  it("splits at ## headings, ignoring fences and frontmatter", () => {
    const s = splitSections(NOTE);
    expect(s.map((x) => x.heading)).toEqual(["", "Compétences", "Inventaire", "Banque"]);
    expect(NOTE.slice(s[0].start, s[0].end)).toContain("name: Arek");
    expect(NOTE.slice(s[0].start, s[0].end)).not.toContain("tags");
  });
  it("finds sections accent/case-insensitively, first alias wins", () => {
    const s = findSection(NOTE, ["Inventory", "inventaire"]);
    expect(s?.heading).toBe("Inventaire");
    expect(findSection(NOTE, ["competences"])?.heading).toBe("Compétences");
    expect(findSection(NOTE, [""])?.level).toBe(0);
  });
});

describe("blocks", () => {
  it("finds fenced blocks by language", () => {
    const b = findBlocks(NOTE, "inventory");
    expect(b).toHaveLength(1);
    expect(b[0].body).toBe("purse: 1 po\nitems: []");
    expect(findBlocks(NOTE, "statblock")).toHaveLength(2);
  });
  it("replaces an existing block", () => {
    const out = upsertBlock(NOTE, "inventory", "purse: 2 po\nitems: []\n", ["Inventory", "Inventaire"]);
    expect(findBlocks(out, "inventory")[0].body).toBe("purse: 2 po\nitems: []");
    expect(out.length).toBe(NOTE.length);
  });
  it("inserts into the section, or appends a new section", () => {
    const out = upsertBlock(NOTE, "bank", "purse: 0 po\n", ["Bank", "Banque"]);
    const sec = findSection(out, ["Banque"])!;
    expect(out.slice(sec.bodyStart, sec.end).startsWith("```bank\npurse: 0 po\n```\n")).toBe(true);
    const out2 = upsertBlock("Hello\n", "bank", "purse: 0\n", ["Bank"]);
    expect(out2).toBe("Hello\n\n## Bank\n```bank\npurse: 0\n```\n");
  });
});

describe("tables", () => {
  it("parses pipe tables with links containing pipes", () => {
    const t = parseTables("| Name | Price |\n| --- | ---: |\n| [[A\\|alias]] | 2 |\n| [[B|b]] | 3 |\n\ntext");
    expect(t).toHaveLength(1);
    expect(t[0].rows).toEqual([
      { Name: "[[A|alias]]", Price: "2" },
      { Name: "[[B|b]]", Price: "3" },
    ]);
  });
});

import { findHeadingSection, pageSections, subSections } from "../src/vault/markdown";

describe("dynamic pages", () => {
  const AREK = `---
x: 1
---
\`\`\`statblock
name: Arek
\`\`\`
### Compétences
skills
## Inventory
\`\`\`inventory
items: []
\`\`\`
### Equipement
#### [[Armes]]
sword
### Banque
\`\`\`bank
purse: 0
\`\`\`
## Connaissances
people
`;
  it("lists the top part and each ## as pages", () => {
    expect(pageSections(AREK).map((s) => s.heading)).toEqual(["", "Inventory", "Connaissances"]);
  });
  it("splits a page into tabs at its highest sub-heading level", () => {
    const [top, inv, know] = pageSections(AREK);
    expect(subSections(AREK, top).map((s) => s.heading)).toEqual(["", "Compétences"]);
    const tabs = subSections(AREK, inv);
    expect(tabs.map((s) => s.heading)).toEqual(["", "Equipement", "Banque"]);
    expect(AREK.slice(tabs[1].bodyStart, tabs[1].end)).toContain("sword");
    expect(AREK.slice(tabs[2].bodyStart, tabs[2].end)).not.toContain("people");
    expect(subSections(AREK, know).map((s) => s.heading)).toEqual([""]);
  });
  it("finds headings at any level", () => {
    const b = findHeadingSection(AREK, ["Bank", "Banque"])!;
    expect(b.level).toBe(3);
    expect(AREK.slice(b.bodyStart, b.end)).toContain("```bank");
    expect(AREK.slice(b.bodyStart, b.end)).not.toContain("Connaissances");
  });
});
