import { describe, expect, it } from "vitest";
import { pieceMarkdown, tabPieces } from "../src/vault/pieces";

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
