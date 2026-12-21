import { describe, expect, it, vi } from "vitest";

// Rendering needs Obsidian's renderer: the page tests only check which content a tab gets.
const renders = { one: 0, many: 0 };
vi.mock("../src/render/html", () => ({
  renderMarkdownToHtml: async (_app: unknown, md: string) => (renders.one++, { html: md, css: "" }),
  renderManyToHtml: async (_app: unknown, mds: string[]) => (renders.many++, mds.map((md) => ({ html: `<r>${md}</r>`, css: "" }))),
  dropLive: () => undefined,
}));
import { mockApp } from "./mocks/obsidian";
import { Hub } from "../src/hub";
import { Pages, usesTabText } from "../src/pages/registry";
import { defaultSettings, newPlayerTemplate } from "../src/settings";
import { kitHub } from "./kit";

const AREK = `\`\`\`statblock
name: Arek
\`\`\`
### Compétences
skills
## Inventory
\`\`\`inventory
purse: 3 gp
items: []
\`\`\`
### Equipement
#### [[Armes]]
### Banque
\`\`\`bank
purse: 7 gp
\`\`\`
## Connaissances
people
## [[Notes|Carnet]] *perso*
text
`;

async function setup() {
  const app = mockApp({ "P/Arek.md": AREK });
  const settings = { ...defaultSettings(), templates: [newPlayerTemplate("P")] };
  const hub = new Hub(app as never, settings, async () => {});
  return { hub, pages: new Pages(hub, () => ["inventory", "bank"]) };
}

import { newTemplate, type TabRule } from "../src/settings";
import { defaultTabLayout } from "../src/kit/layouts";
import { newElement, newPart } from "../src/layout/model";

async function withTemplates() {
  const ctx = await setup();
  const files = (ctx.hub.app.vault as unknown as { files: Map<string, string> }).files;
  files.set("Rules/Combat.md", "## Attack\nroll 1d20\n## Defense\nblock\n");
  files.set("Rules/Old/Magic.md", "spells\n");
  files.set("P/Dara.md", "## Inventory\n```inventory\nitems: []\n```\n");
  const chars = { ...newTemplate("P"), id: "c", name: "Character", visibility: "own" as const, player: true, rules: [{ match: "Inventory", display: "tab" as const, layout: defaultTabLayout("inventory") }] as TabRule[] };
  const rules = { ...newTemplate("Rules"), id: "r" };
  ctx.hub.settings.templates = [chars, rules];
  return { ...ctx, chars, rules };
}

describe("page templates", () => {
  it("lists only the player's own note for 'own' templates, and every note for 'all'", async () => {
    const { pages, rules } = await withTemplates();
    const t = pages.templatesFor("P/Arek.md");
    expect(t.map((x) => [x.id, x.notes.map((n) => n.path)])).toEqual([
      ["c", ["P/Arek.md"]],
      ["r", ["Rules/Combat.md"]],
    ]);
    rules.subfolders = true;
    expect(pages.templatesFor("P/Arek.md")[1].notes.map((n) => [n.title, n.group])).toEqual([
      ["Combat", ""],
      ["Magic", "Old"],
    ]);
    expect(pages.templateOf("P/Dara.md", "P/Arek.md")).toBeUndefined();
  });
  it("knows a template's notes and the characters by their path alone (as the folder walk lists them)", async () => {
    const { hub, pages, chars, rules } = await withTemplates();
    const files = (hub.app.vault as unknown as { files: Map<string, string> }).files;
    files.set("Rules/Template.md", "");
    files.set("P/Old/Zed.md", "");
    for (const t of [chars, rules])
      for (const sub of [false, true]) {
        t.subfolders = sub;
        const listed = pages.templateNotes(t).map((n) => n.path);
        for (const p of files.keys()) expect(pages.inTemplate(t, p), `${t.folder} ${sub} ${p}`).toBe(listed.includes(p));
      }
    expect(pages.inTemplate(rules, "Rules/Combat.txt")).toBe(false);
    expect(pages.templateOf("Rules/Gone.md", "P/Arek.md")).toBeUndefined();
    expect(pages.templateOf("Rules/Combat.md", "P/Arek.md")?.id).toBe("r");
    for (const sub of [false, true]) {
      chars.subfolders = sub;
      const listed = hub.characters().map((c) => c.path);
      for (const p of files.keys()) expect(hub.isCharacter(p), `${sub} ${p}`).toBe(listed.includes(p));
    }
  });
  it("shows a note's ## as tabs, with the inventory rule making it interactive", async () => {
    const { pages } = await withTemplates();
    const v = await pages.page("P/Arek.md", "h:Inventory", "P/Arek.md", (p) => p, () => null);
    expect(v.tabs.map((t) => t.title)).toEqual(["Arek", "Inventory", "Connaissances", "Carnet perso"]);
    expect(v.content.kind).toBe("layout");
    await expect(pages.page("P/Dara.md", null, "P/Arek.md", (p) => p, () => null)).rejects.toThrow();
  });
  it("saves a script tab's text, refusing other notes and stale bases", async () => {
    const { hub, pages, rules } = await withTemplates();
    rules.visibility = "own";
    const chars = hub.settings.templates[0];
    chars.rules.push({ match: "Connaissances", display: "tab", layout: { parts: [{ id: "sp", name: "S", elements: [newElement("script", { file: "s.js" })] }] } });
    await pages.saveTab("P/Arek.md", "h:Connaissances", "people\n", "people\nmore\n", "P/Arek.md");
    expect((hub.app.vault as unknown as { files: Map<string, string> }).files.get("P/Arek.md")).toContain("## Connaissances\npeople\nmore\n## ");
    await expect(pages.saveTab("P/Arek.md", "h:Connaissances", "people\n", "x\n", "P/Arek.md")).rejects.toThrow(/changed/);
    await expect(pages.saveTab("P/Dara.md", "h:Inventory", "", "x", "P/Arek.md")).rejects.toThrow();
    expect(hub.isPartScript("s.js")).toBe(true);
  });
  it("shows the same note in several pages, each with its own tabs", async () => {
    const { hub, pages } = await withTemplates();
    const part = newPart("Craft", { elements: [newElement("text", { label: "hi" })] });
    hub.settings.templates.push({ ...newTemplate("P"), id: "craft", visibility: "own", rules: [{ match: "", display: "tab", layout: { parts: [part] } }, { match: "/./", display: "hidden" }] });
    const open = (id?: string) => pages.page("P/Arek.md", null, "P/Arek.md", (p) => p, () => null, undefined, id);
    expect(await open("craft")).toMatchObject({ template: "craft", tab: "intro", tabs: [{ id: "intro" }] });
    // No page named, or one that is gone or doesn't hold the note: the first that does.
    for (const id of [undefined, "gone", "r"]) expect((await open(id)).template).toBe(hub.settings.templates[0].id);
    expect(pages.templateOf("P/Dara.md", "P/Arek.md", "craft")).toBeUndefined();
  });
  it("leaves blocks drawn by block views out of the phone's text", async () => {
    const { pages } = await withTemplates();
    const v = await pages.page("P/Arek.md", "h:Inventory", "P/Arek.md", (p) => p, () => null);
    if (v.content.kind !== "layout") throw new Error("not a layout");
    expect(v.content.text?.html).not.toContain("purse");
    expect(v.content.markdown).toContain("purse: 3 gp");
  });
  it("the kit finds the bank block under ### Banque", async () => {
    const k = kitHub({ "P/Arek.md": AREK }, { config: { HEADINGS: { inventory: ["Inventory"], bank: ["Bank", "Banque"] } } });
    const bank = (await k.lib("game").readContainer("P/Arek.md" as never, "bank" as never)) as { purse: unknown };
    expect(bank.purse).toEqual({ gp: 7 });
  });
  it("renders the pieces Note text elements show in one go, without changing the settings", async () => {
    const { hub, pages, chars } = await withTemplates();
    const files = (hub.app.vault as unknown as { files: Map<string, string> }).files;
    files.set("P/Arek.md", "## Stats\n| A | B |\n| - | - |\n| 1 | 2 |\n\n> [!note] Hi\n> there\n");
    const a = newElement("note", { piece: "table:1" });
    const b = newElement("note", { piece: "callout:1" });
    const gone = newElement("note", { piece: "table:9" });
    chars.rules = [{ match: "Stats", display: "tab", layout: { parts: [newPart("P", { elements: [newElement("group", { children: [a, b] }), gone] })] } }];
    renders.one = renders.many = 0;
    const v = await pages.page("P/Arek.md", "h:Stats", "P/Arek.md", (p) => p, () => null);
    if (v.content.kind !== "layout") throw new Error("not a layout");
    const [group, missing] = v.content.parts[0].elements;
    expect(group.children!.map((e) => e.html)).toEqual(["<r>| A | B |\n| - | - |\n| 1 | 2 |</r>", "<r>> [!note] Hi\n> there</r>"]);
    expect(missing.html).toBe("");
    expect(renders.many).toBe(1);
    // (no part shows the whole text: it is not rendered)
    expect(renders.one).toBe(0);
    expect(v.content.text).toEqual({ html: "", css: "" });
    expect(a.html).toBeUndefined();
  });
  it("renders the tab's text only when a part may show it", () => {
    const part = (o: Parameters<typeof newPart>[1]) => [newPart("P", o)];
    expect(usesTabText(part({ elements: [newElement("text", { label: "hp" })] }))).toBe(false);
    expect(usesTabText(part({ elements: [newElement("note", { piece: "table:1" })] }))).toBe(false);
    expect(usesTabText(part({ setup: "return { n: 1 };" }))).toBe(false);
    expect(usesTabText(part({ elements: [newElement("note")] }))).toBe(true);
    expect(usesTabText(part({ setup: "ctx.ui.text(ctx.el);" }))).toBe(true);
    expect(usesTabText(part({ elements: [newElement("group", { children: [newElement("script", { script: "el.innerHTML = ctx.html;" })] })] }))).toBe(true);
    expect(usesTabText(part({ elements: [newElement("button", { actions: [{ id: "a", trigger: "tap", effect: "none", script: "ctx.ui.text(x)" } as never] })] }))).toBe(true);
  });
});
