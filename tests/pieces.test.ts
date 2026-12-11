import { describe, expect, it } from "vitest";
import { tabPieces, tabTables } from "../src/vault/pieces";
import { readStatblock, writeStatblock } from "../src/layout/statblock";

const MD = `Intro text
---

| Name | Qty |
| ---- | --- |
| Rope | 2 |

\`\`\`inventory
purse: 3 gp
| not | a table |
\`\`\`

$$
x^2
$$

> [!note] Careful
> It bites.

***

A ref[^a].

[^a]: The footnote,
  on two lines.

| A | B |
|---|---|
`;

describe("pieces of a tab", () => {
  it("finds tables, code blocks, math, callouts, footnotes and rules, numbered per kind", () => {
    expect(tabPieces(MD).map((p) => `${p.ref} ${p.label}`)).toEqual([
      "table:1 Name, Qty",
      "code:1 inventory · purse: 3 gp",
      "math:1 x^2",
      "callout:1 note · Careful",
      "hr:1 —",
      "footnote:1 [^a] The footnote,",
      "table:2 A, B",
    ]);
  });
  it("gives a piece's markdown, on its own", () => {
    const pieceMarkdown = (md: string, ref: string) => tabPieces(md).find((p) => p.ref === ref)?.markdown ?? null;
    expect(pieceMarkdown(MD, "table:1")).toBe("| Name | Qty |\n| ---- | --- |\n| Rope | 2 |");
    expect(pieceMarkdown(MD, "callout:1")).toBe("> [!note] Careful\n> It bites.");
    expect(pieceMarkdown(MD, "footnote:1")).toBe("**[a]** The footnote,\non two lines.");
    expect(pieceMarkdown(MD, "table:3")).toBeNull();
  });
});

describe("tables as data", () => {
  it("rows keyed by header, cells as text ([[links]] kept)", async () => {
    const { tabTables } = await import("../src/vault/pieces");
    const md = "| Name | Note | Qty |\n|---|---|---|\n| [[Items/Rope\\|Rope]] | **good** | 2 |\n| [[Torch]] | [x](y) `z` | 1 |\n";
    expect(tabTables(md)).toEqual([
      {
        headers: ["Name", "Note", "Qty"],
        rows: [
          { Name: "[[Items/Rope|Rope]]", Note: "good", Qty: "2" },
          { Name: "[[Torch]]", Note: "x z", Qty: "1" },
        ],
      },
    ]);
  });
});

describe("tables and code blocks as data", () => {
  it("keeps a [[link|alias]] in one cell, and reads escaped pipes", () => {
    const [t] = tabTables("| Item | Note |\n| --- | --- |\n| [[Sword\\|Blade]] | **sharp** |\n| [[Bow|Long bow]] | a \\| b |\n");
    expect(t.rows).toEqual([
      { Item: "[[Sword|Blade]]", Note: "sharp" },
      { Item: "[[Bow|Long bow]]", Note: "a | b" },
    ]);
  });
  it("reads the first block of a language, not one shown inside another code block", () => {
    const md = "````md\n```statblock\nname: Shown\n```\n````\n```statblock\nname: Real\nhp: 5\n```\n";
    expect(readStatblock(md)).toEqual({ name: "Real", hp: 5 });
    expect(writeStatblock(md, ["hp"], 7)).toContain("name: Real\nhp: 7\n```");
  });
  it("finds the same tables as pieces and as data (one column too)", () => {
    const md = "| Only |\n| --- |\n| x |\n\n| A | B\n| - | -\n| 1 | 2\n";
    expect(tabPieces(md).filter((p) => p.kind === "table").map((p) => p.markdown)).toEqual(["| Only |\n| --- |\n| x |", "| A | B\n| - | -\n| 1 | 2"]);
    expect(tabTables(md).map((t) => t.rows)).toEqual([[{ Only: "x" }], [{ A: "1", B: "2" }]]);
    expect(tabPieces("| a\n| ---\n| b\n").map((p) => p.kind)).toEqual(["table"]);
  });
});
