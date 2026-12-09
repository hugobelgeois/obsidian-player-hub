import { describe, expect, it } from "vitest";
import { mockApp } from "./mocks/obsidian";
import { Hub } from "../src/hub";
import { Actions } from "../src/session/actions";
import { Pages } from "../src/pages/registry";
import { DEFAULT_SETTINGS, MODULE_IDS, newPlayerTemplate, type ModuleId } from "../src/settings";
import { parseRuleset } from "../src/model/ruleset";

const RULES = parseRuleset({
  currencies: [{ id: "cp", value: 1 }, { id: "gp", value: 100 }],
  capacity: { mode: "slots", base: 10, sizes: { Small: 1 } },
  bank: { withdrawFee: "10%" },
});
const AREK = "## Inventory\n```inventory\npurse: 3 gp\nitems:\n  - { name: Rope, qty: 2, category: Gear }\n```\n## Bank\n```bank\npurse: 7 gp\n```\n";

async function setup(modules: ModuleId[]) {
  const app = mockApp({ "P/Arek.md": AREK });
  const t = newPlayerTemplate("P");
  const settings = structuredClone({ ...DEFAULT_SETTINGS, rules: RULES, modules, playersFolder: "P", templates: [t], categoryTabs: [{ name: "Gear", categories: "Gear" }] });
  settings.session.modes = ["town", "bank"];
  const hub = new Hub(app as never, settings, async () => {});
  await hub.loadRuleset();
  await hub.rebuildCatalog();
  return { hub, pages: new Pages(hub, new Actions(hub)) };
}

describe("modules", () => {
  it("without modules: no money, no limit, no bank, no shops, no tabs", async () => {
    const { hub, pages } = await setup([]);
    const inv = await pages.inventory("P/Arek.md");
    expect(inv.money).toBe(false);
    expect(inv.me.purse).toBe("");
    expect(inv.me.max).toBeNull();
    expect(inv.bank).toBeNull();
    expect(inv.categoryTabs).toEqual([]);
    expect(hub.openModes()).toEqual([]);
    expect(hub.equipment.hasSlots).toBe(false);
  });
  it("with every module: the rules apply", async () => {
    const { hub, pages } = await setup([...MODULE_IDS]);
    const inv = await pages.inventory("P/Arek.md");
    expect(inv.money).toBe(true);
    expect(inv.me.purse).toBe("3 gp");
    expect(inv.me.max).toBe(10);
    expect(inv.bank?.purse).toBe("7 gp");
    expect(inv.bankFee).toBe(0.1);
    expect(inv.categoryTabs).toEqual(["Gear", "Other"]);
    expect(hub.openModes()).toEqual(["town", "bank"]);
  });
  it("without trade, the bank opens on its own", async () => {
    const { hub } = await setup(["currencies", "bank"]);
    hub.settings.session.modes = ["bank"];
    expect(hub.openModes()).toEqual(["bank"]);
  });
  it("sends the template's CSS, hook and inventory layout", async () => {
    const { hub, pages } = await setup([]);
    const files = (hub.app.vault as unknown as { files: Map<string, string> }).files;
    files.set("Scripts/hook.js", "ctx.el.dataset.x = 1;");
    const t = hub.settings.templates[0];
    t.css = ".ph-main { color: red }";
    t.rules[1].hook = "Scripts/hook.js";
    t.inventoryParts = [{ id: "bag", show: true }, { id: "equipment", show: false }];
    // The Inventory tab holds only its block: nothing to render.
    const iv = await pages.page("P/Arek.md", "h:Inventory", "P/Arek.md", (p) => p, () => null);
    expect(iv.css).toBe(".ph-main { color: red }");
    expect(iv.hook?.script).toBe("Scripts/hook.js");
    expect(iv.content.kind === "inventory" && iv.content.parts.map((p) => p.id)).toEqual(["bag", "equipment"]);
    expect(pages.isScript("Scripts/hook.js")).toBe(true);
  });
});
