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
  it("writes a new block whose body holds a fence with a longer fence", () => {
    const out = upsertBlock("Hello\n", "note", "a\n```\nb", ["Notes"]);
    expect(findBlocks(out, "note")[0].body).toBe("a\n```\nb");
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

import { findHeadingSection } from "../src/vault/markdown";

describe("headings at any level", () => {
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
  it("finds headings at any level", () => {
    const b = findHeadingSection(AREK, ["Bank", "Banque"])!;
    expect(b.level).toBe(3);
    expect(AREK.slice(b.bodyStart, b.end)).toContain("```bank");
    expect(AREK.slice(b.bodyStart, b.end)).not.toContain("Connaissances");
  });
});

import { FENCE_OPEN, closesFence, fenced } from "../src/vault/markdown";
import { linkLabel, linkTarget } from "../src/layout/links";
import { dropEmptyTitles } from "../src/pages/registry";

describe("fences, links and titles", () => {
  it("closes a fence with the same character, at least as many", () => {
    expect(closesFence("```", "```")).toBe(true);
    expect(closesFence("  `````  ", "```")).toBe(true);
    expect(closesFence("``", "```")).toBe(false);
    expect(closesFence("~~~", "```")).toBe(false);
    expect(closesFence("```js", "```")).toBe(false);
  });
  it("fences a block with more backticks than its body holds", () => {
    expect(fenced("bank", "a: 1")).toBe("```bank\na: 1\n```");
    expect(fenced("md", "```x\n```")).toBe("````md\n```x\n```\n````");
  });
  it("reads a link's label and target", () => {
    expect(linkLabel("[[Items/Rope|the rope]]")).toBe("the rope");
    expect(linkLabel("Items/Rope#Long")).toBe("Long");
    expect(linkLabel('"Items/Rope"')).toBe("Rope");
    expect(linkTarget('[["Gear#Sword"]]')).toEqual({ file: "Gear", part: "Sword" });
  });
  it("drops titles left with nothing under them, keeping those with text or kept sub-titles", () => {
    const md = "# A\n## Empty\n### Empty too\n## Kept\n### Sub\ntext\n## Last\n";
    expect(dropEmptyTitles(md)).toBe("# A\n## Kept\n### Sub\ntext\n");
    expect(dropEmptyTitles("## B\n### C\n### D\nd\n")).toBe("## B\n### D\nd\n");
    expect(dropEmptyTitles("intro\n")).toBe("intro\n");
  });
});

describe("findBlocks offsets", () => {
  /** The earlier way (a Line per line), kept to check the one-pass version against. */
  function reference(text: string) {
    const ls: { text: string; start: number; end: number }[] = [];
    let pos = 0;
    for (const raw of text.split("\n")) {
      ls.push({ text: raw, start: pos, end: Math.min(pos + raw.length + 1, text.length) });
      pos += raw.length + 1;
    }
    const out = [];
    for (let i = 0; i < ls.length; i++) {
      const m = FENCE_OPEN.exec(ls[i].text);
      if (!m) continue;
      let j = i + 1;
      while (j < ls.length && !closesFence(ls[j].text, m[1])) j++;
      const bodyStart = ls[i].end;
      const bodyEnd = j < ls.length ? ls[j].start : text.length;
      out.push({ lang: m[2], start: ls[i].start, end: j < ls.length ? ls[j].end : text.length, bodyStart, bodyEnd, body: text.slice(bodyStart, bodyEnd).replace(/\r?\n$/, "") });
      i = j;
    }
    return out;
  }
  it("gives the same blocks as before, closed or not, with any line ends", () => {
    const samples = [
      "a\n```yaml\nx: 1\n```\nb\n",
      "```js\ncode",
      "```js\n```",
      "````md\n```inner\n```\n````\ntail",
      "x\r\n~~~ statblock\r\nname: A\r\n~~~\r\n",
      "```\n\n```\n```b\nlast\n```",
      "no blocks at all",
      "",
    ];
    for (const s of samples) expect(findBlocks(s), JSON.stringify(s)).toEqual(reference(s));
    expect(findBlocks(samples[0], "yaml").map((b) => b.body)).toEqual(["x: 1"]);
  });
});
