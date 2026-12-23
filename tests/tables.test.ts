import { describe, expect, it } from "vitest";
import { columnValues, findTable, flipTable, noteTables } from "../src/vault/pieces";
import { layoutSwitches, partsShown, sessionValues } from "../src/layout/switches";
import { newElement, type LayoutPart } from "../src/layout/model";

const NOTE = `# Rules

| Skill | Lessons |
| --- | --- |
| Smith | 2 |
| **Cook** | [[Kitchen|1]] |

#### Place

|                | Wild      | Camp   | Safe place |
| -------------- | --------- | ------ | ---------- |
| **Effect**     | Worse     | Normal | Better     |
| **Max rarity** | Uncommon  | Uncommon | Rare     |

## Other

| Skill | Lessons |
| --- | --- |
| Smith | 9 |
`;

describe("tables of a note", () => {
  it("each table with the heading above it", () => {
    expect(noteTables(NOTE).map((t) => t.heading)).toEqual(["Rules", "Place", "Other"]);
    expect(noteTables(NOTE)[0].rows[1]).toEqual({ Skill: "Cook", Lessons: "[[Kitchen|1]]" });
  });

  it("found by heading (any case), else by position", () => {
    expect(findTable(NOTE, { heading: "other" })?.rows[0].Lessons).toBe("9");
    expect(findTable(NOTE, { table: 1 })?.rows[0].Lessons).toBe("2");
    expect(findTable(NOTE, { heading: "gone", table: 3 })?.heading).toBe("Other");
  });

  it("read sideways: a column is an entry", () => {
    const t = findTable(NOTE, { heading: "Place", flip: true })!;
    expect(t.headers).toEqual(["Name", "Effect", "Max rarity"]);
    expect(t.rows[1]).toEqual({ Name: "Camp", Effect: "Normal", "Max rarity": "Uncommon" });
    expect(flipTable({ headers: ["Stat", "A"], rows: [{ Stat: "Str", A: "3" }] }).rows).toEqual([{ Stat: "A", Str: "3" }]);
  });

  it("a column's values: no empty cells, no repeats, links as their text", () => {
    expect(columnValues(findTable(NOTE, { heading: "Place", flip: true }), "Name")).toEqual(["Wild", "Camp", "Safe place"]);
    expect(columnValues(findTable(NOTE, { heading: "Place", flip: true }), "Max rarity")).toEqual(["Uncommon", "Rare"]);
    expect(columnValues(findTable(NOTE, { table: 1 }), "Lessons")).toEqual(["2", "1"]);
  });
});

describe("DM choices from a table", () => {
  const part: LayoutPart = {
    id: "p",
    name: "P",
    source: "none",
    elements: [newElement("text", { label: "Place", dmSwitch: { key: "place", choicesFrom: { note: "Rules.md", heading: "Place", flip: true, column: "Name" } } })],
  };

  it("is a choice whose list the hub fills, and hides nothing", () => {
    const [s] = layoutSwitches([{ parts: [part] }]);
    expect(s).toMatchObject({ key: "place", kind: "choice", choices: [], table: { note: "Rules.md", column: "Name" } });
    expect(partsShown([part], {})[0].elements).toHaveLength(1);
  });

  it("keeps the pick until the list is read, then the first when it is not in it", () => {
    const [s] = layoutSwitches([{ parts: [part] }]);
    expect(sessionValues([s], { place: "Camp" }).place).toBe("Camp");
    const filled = [{ ...s, choices: ["Wild", "Camp"] }];
    expect(sessionValues(filled, { place: "Camp" }).place).toBe("Camp");
    expect(sessionValues(filled, { place: "Moon" }).place).toBe("Wild");
  });
});
