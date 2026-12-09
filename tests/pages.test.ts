import { describe, expect, it, vi } from "vitest";

// Rendering needs Obsidian's renderer: the page tests only check which content a tab gets.
vi.mock("../src/render/html", () => ({
  renderMarkdownToHtml: async (_app: unknown, md: string) => ({ html: md, css: "" }),
  dropLive: () => undefined,
}));
import { mockApp } from "./mocks/obsidian";
import { Hub } from "../src/hub";
import { Actions } from "../src/session/actions";
import { Pages } from "../src/pages/registry";
import { MODULE_IDS, DEFAULT_SETTINGS } from "../src/settings";

const RULESET = `
pages:
  - { type: character, title: Character, headings: [""] }
  - { type: inventory, title: Inventory, headings: [Inventory, Inventaire] }
  - { type: bank, title: Bank, headings: [Bank, Banque] }
  - { type: section, title: Knowledge, headings: [Knowledge, Connaissances] }
`;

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
  const app = mockApp({ "ruleset.yaml": RULESET, "P/Arek.md": AREK });
  const settings = structuredClone({ ...DEFAULT_SETTINGS, modules: [...MODULE_IDS], playersFolder: "P" });
  const hub = new Hub(app as never, settings, async () => {});
  await hub.importRules("ruleset.yaml");
  await hub.rebuildCatalog();
  return { hub, pages: new Pages(hub, new Actions(hub)) };
}

import { newTemplate } from "../src/settings";

async function withTemplates() {
  const ctx = await setup();
  const files = (ctx.hub.app.vault as unknown as { files: Map<string, string> }).files;
  files.set("Rules/Combat.md", "## Attack\nroll 1d20\n## Defense\nblock\n");
  files.set("Rules/Old/Magic.md", "spells\n");
  files.set("P/Dara.md", "## Inventory\n```inventory\nitems: []\n```\n");
  const chars = { ...newTemplate("P"), id: "c", name: "Character", visibility: "own" as const, rules: [{ match: "Inventory", display: "tab" as const, type: "inventory" as const }] };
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
  it("shows a note's ## as tabs, with the inventory rule making it interactive", async () => {
    const { pages } = await withTemplates();
    const v = await pages.page("P/Arek.md", "h:Inventory", "P/Arek.md", (p) => p, () => null);
    expect(v.tabs.map((t) => t.title)).toEqual(["Arek", "Inventory", "Connaissances", "Carnet perso"]);
    expect(v.content.kind).toBe("inventory");
    await expect(pages.page("P/Dara.md", null, "P/Arek.md", (p) => p, () => null)).rejects.toThrow();
  });
  it("saves a script tab's text, refusing other notes and stale bases", async () => {
    const { hub, pages, rules } = await withTemplates();
    rules.visibility = "own";
    const chars = hub.settings.templates[0];
    chars.rules.push({ match: "Connaissances", display: "tab", type: "script", script: "s.js" });
    await pages.saveTab("P/Arek.md", "h:Connaissances", "people\n", "people\nmore\n", "P/Arek.md");
    expect((hub.app.vault as unknown as { files: Map<string, string> }).files.get("P/Arek.md")).toContain("## Connaissances\npeople\nmore\n## ");
    await expect(pages.saveTab("P/Arek.md", "h:Connaissances", "people\n", "x\n", "P/Arek.md")).rejects.toThrow(/changed/);
    await expect(pages.saveTab("P/Dara.md", "h:Inventory", "", "x", "P/Arek.md")).rejects.toThrow();
    expect(pages.isScript("s.js")).toBe(true);
  });
  it("finds the bank block under ### Banque", async () => {
    const { hub } = await setup();
    const bank = await hub.readContainer("P/Arek.md", "bank");
    expect(bank.purse).toEqual({ gp: 7 });
  });
});
