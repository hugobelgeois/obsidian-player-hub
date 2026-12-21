import { elementBlockLangs } from "../src/render/vaultBlock";
import type { OldGlobalPart } from "../src/layout/globals";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { mockApp } from "./mocks/obsidian";
import { Hub } from "../src/hub";
import { Scripts } from "../src/scripts/runtime";
import { Pages } from "../src/pages/registry";
import { loadSettings, tapAction, upgradeCode, upgradeDrags, upgradePlaces, upgradePart, type OldPart } from "../src/migrate";
import { newTemplate, type LayoutPart } from "../src/settings";
import { defaultTabLayout, examplePart } from "../src/kit/layouts";
import { textHash } from "../src/kit";
import { layoutSwitches } from "../src/layout/switches";
import { newElement, newPart } from "../src/layout/model";

const fixture = (name: string) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
/** The script of a part made of one Script element. */
const scriptOf = (p: LayoutPart) => p.elements[0].script ?? "";
/** The one part an upgrade gave. */
const one = (parts: LayoutPart[]) => {
  expect(parts).toHaveLength(1);
  return parts[0];
};
/** A part is this example (ids aside). */
const isExample = (p: LayoutPart, id: string) => {
  expect(p.origin).toBe(id);
  expect(p.elements).toEqual(examplePart(id)!.elements);
};

/** The player page of the versions with shared layouts (named by id, tabs with labels). */
const OLD_PLAYER = {
  ...newTemplate("P"),
  name: "Character",
  visibility: "own",
  icon: "user",
  player: true,
  rules: [
    { match: "", display: "tab", layout: "player" },
    { match: "Inventory", display: "tab", layout: "inventory", label: "Bag" },
  ],
};
const OLD_LAYOUTS = [
  { id: "player", name: "Player", parts: [{ id: "player-text", name: "Text", code: "ctx.ui.text(ctx.el);", origin: "text" }] },
  {
    id: "inventory",
    name: "Inventory",
    parts: ["equipment", "bag", "places"].map((id) => ({ id: `inventory-${id}`, name: id, code: fixture(`script-${id}.js`), origin: id })),
  },
];
import { langsOf } from "../src/scripts/runtime";

/** Settings saved by the version with built-in modules. */
const OLD = (modules: string[] | undefined) => ({
  rules: {
    currencies: [{ id: "cp", value: 1 }, { id: "gp", value: 100 }],
    capacity: { mode: "slots", base: 10, sizes: { Small: 1 } },
    bank: { withdrawFee: 0.1 },
    pages: [{ type: "inventory", title: "Inventory", headings: ["Inventaire"] }],
  },
  modules,
  playersFolder: "P",
  objectFolder: "Object",
  categoryTabs: [{ name: "Gear", categories: "Gear" }],
  templates: [structuredClone(OLD_PLAYER)],
  layouts: structuredClone(OLD_LAYOUTS),
  session: { activePlayers: ["P/Arek.md"], modes: ["town", "bank"], merchants: [], stashes: [], shops: {}, haggle: false, haggled: {} },
  devices: {},
  vaultAccess: {},
});
const AREK = "## Inventaire\n```inventory\npurse: 3 gp\nitems:\n  - { name: Rope, qty: 2, category: Gear }\n```\n## Bank\n```bank\npurse: 7 gp\n```\n";

function start(saved: unknown) {
  const app = mockApp({ "P/Arek.md": AREK });
  const settings = loadSettings(saved);
  const hub = new Hub(app as never, settings, async () => {});
  const scripts = new Scripts(hub, { refresh: () => {} });
  return { app, settings, hub, scripts, pages: new Pages(hub, () => [...elementBlockLangs(settings.globalElements), ...scripts.defs("blocks").flatMap(langsOf)]) };
}

type Inv = { money: boolean; me: { purse: string; max: number | null }; bank: { purse: string } | null; bankFee: number; categoryTabs: string[] };
const inventory = async (s: ReturnType<typeof start>) => (await s.scripts.call("inventory", {}, "P/Arek.md")).result as Inv;

describe("settings of the version with modules", () => {
  it("a new install gets the kit", () => {
    const s = loadSettings(null);
    expect(s.scripts.libs.map((d) => d.name)).toContain("config");
    expect(s.scripts.actions.map((d) => d.name)).toEqual(expect.arrayContaining(["inventory", "move", "pay", "buy", "sell", "grant"]));
    // Its code blocks are drawn in notes by global elements, not block view scripts.
    expect(s.scripts.blocks).toEqual([]);
    expect(elementBlockLangs(s.globalElements)).toEqual(expect.arrayContaining(["inventory", "bank", "stash", "merchant", "loot"]));
    expect("switches" in s).toBe(false);
  });
  it("the example parts make the session switches", () => {
    expect(layoutSwitches([defaultTabLayout("inventory")]).map((x) => [x.key, x.kind, x.parent])).toEqual([
      ["bank", "toggle", undefined],
      ["stash", "toggle", undefined],
      ["stashes", "notes", "stash"],
      ["town", "toggle", undefined],
      ["merchants", "notes", "town"],
      ["haggle", "toggle", "town"],
    ]);
  });
  it("every script of the kit loads", () => {
    const s = start(null);
    for (const d of s.settings.scripts.libs) expect(() => s.scripts.require(d.name), d.name).not.toThrow();
    // Loads every action; the "sheet" action reacts to note changes.
    expect(s.scripts.modifyHooks().map((d) => d.name)).toContain("sheet");
  });
  it("switches under a toggle that is off read as off", async () => {
    const { sessionValues } = await import("../src/scripts/runtime");
    const sw = layoutSwitches([defaultTabLayout("inventory")]);
    expect(sessionValues(sw, { town: false, merchants: ["m.md"], haggle: true, stash: true, stashes: ["s.md"] })).toMatchObject({
      town: false,
      merchants: [],
      haggle: false,
      bank: false,
      stash: true,
      stashes: ["s.md"],
    });
  });
  it("without modules: no money, no limit, no bank, no tabs", async () => {
    const s = start(OLD([]));
    expect(s.settings.session.values).toMatchObject({ town: false, bank: false, haggle: false });
    const inv = await inventory(s);
    expect(inv.money).toBe(false);
    expect(inv.me.purse).toBe("");
    expect(inv.me.max).toBeNull();
    expect(inv.bank).toBeNull();
    expect(inv.categoryTabs).toEqual([]);
  });
  it("with every module (or none listed, as before modules): the rules and the session carry over", async () => {
    for (const modules of [undefined, ["currencies", "capacity", "stats", "equipment", "categories", "trade", "bank", "loot"]]) {
      const s = start(OLD(modules));
      expect(s.settings.session.values).toMatchObject({ town: true, bank: true, stash: false });
      const inv = await inventory(s);
      expect(inv.money).toBe(true);
      // Read under the old heading ("Inventaire").
      expect(inv.me.purse).toBe("3 gp");
      expect(inv.me.max).toBe(10);
      expect(inv.bank?.purse).toBe("7 gp");
      expect(inv.bankFee).toBe(0.1);
      expect(inv.categoryTabs).toEqual(["Gear", "Other"]);
    }
  });
  it("without trade, the bank opens on its own", async () => {
    const saved = OLD(["currencies", "bank"]);
    saved.session.modes = ["bank"];
    const s = start(saved);
    expect(s.settings.session.values).toMatchObject({ town: false, bank: true });
    expect((await inventory(s)).bank?.purse).toBe("7 gp");
  });
  it("a script the kit gained is added once; deleted, it stays deleted", () => {
    const saved = JSON.parse(JSON.stringify(loadSettings(OLD([]))));
    saved.scripts.actions = saved.scripts.actions.filter((x: { name: string }) => x.name !== "link");
    delete saved.kitOffered;
    const once = loadSettings(saved);
    expect(once.scripts.actions.map((x) => x.name)).toContain("link");
    once.scripts.actions = once.scripts.actions.filter((x) => x.name !== "link");
    expect(loadSettings(JSON.parse(JSON.stringify(once))).scripts.actions.map((x) => x.name)).not.toContain("link");
  });
  it("updates the kit scripts nobody changed, not the changed ones nor what uses a changed library", () => {
    const saved = JSON.parse(JSON.stringify(loadSettings(OLD([])))) as ReturnType<typeof loadSettings>;
    const get = (s: typeof saved, name: string) => [...s.scripts.libs, ...s.scripts.actions].find((x) => x.name === name)!;
    const now = Object.fromEntries(["money", "bank", "item-note", "haggle"].map((n) => [n, get(saved, n).code]));
    // An older kit: its scripts as it shipped them.
    for (const n of ["bank", "item-note"]) {
      get(saved, n).code += "// older\n";
      saved.kitCode[n === "bank" ? "libs/bank" : "actions/item-note"] = textHash(get(saved, n).code);
    }
    get(saved, "haggle").code += "// mine\n";
    const config = (get(saved, "config").code += "// mine\n");
    const copy = () => JSON.parse(JSON.stringify(saved)) as typeof saved;
    const s = loadSettings(copy());
    for (const n of ["bank", "item-note"]) expect(get(s, n).code, n).toBe(now[n]);
    expect(get(s, "haggle").code).toContain("// mine");
    expect(get(s, "config").code).toBe(config);
    // A library and an action of the same id are told apart.
    for (const n of ["equip", "sheet"]) expect(s.scripts.libs.find((x) => x.name === n)!.code).not.toBe(s.scripts.actions.find((x) => x.name === n)!.code);
    // item-note reads through "game": the DM's own version may lack what the new one uses.
    const other = copy();
    get(other, "game").code += "// mine\n";
    const s2 = loadSettings(other);
    expect(get(s2, "item-note").code).toContain("// older");
    expect(get(s2, "game").code).toContain("// mine");
  });
  it("settings of this version are kept as they are", () => {
    const once = loadSettings(OLD([]));
    once.session.values = { x: true, merchants: ["m.md"] };
    const again = loadSettings(JSON.parse(JSON.stringify(once)));
    expect(again.session.values).toEqual(once.session.values);
    expect(again.templates).toEqual(once.templates);
    expect(again.scripts).toEqual(once.scripts);
  });
});

describe("parts of the versions where a part was a script", () => {
  it("shared layouts become each tab's own, unchanged examples the visual ones, labels go", () => {
    const s = loadSettings(OLD([]));
    const [top, inv] = s.templates[0].rules;
    expect(top.layout?.parts.map((p) => p.origin)).toEqual(["text"]);
    // "Bank, stashes and shops": one part, a tab each.
    expect(inv.layout?.parts.map((p) => p.origin)).toEqual(["equipment", "bag", "places"]);
    for (const p of inv.layout!.parts) isExample(p, p.origin!);
    expect("label" in inv).toBe(false);
    expect("layouts" in s).toBe(false);
    // Loading again changes nothing.
    expect(loadSettings(JSON.parse(JSON.stringify(s))).templates).toEqual(s.templates);
  });
  it("an unchanged example of any earlier version becomes the visual one", () => {
    // Its comments may differ (they changed between versions).
    const old = fixture("old-bag.js").replace(/^\/\/ Bag:.*$/m, "// My bag");
    isExample(one(upgradePart({ id: "b", name: "Bag", code: old, origin: "bag" })), "bag");
    isExample(one(upgradePart({ id: "b", name: "Bag", code: fixture("prev-bag.js"), origin: "bag" })), "bag");
    // With the older sheets added to it, it is still the example.
    const shim = upgradeCode("ui.itemSheet(").replace("ui.itemSheet(", "");
    isExample(one(upgradePart({ id: "b", name: "Bag", code: shim + fixture("prev-bag.js"), origin: "bag" })), "bag");
    isExample(one(upgradePart({ id: "e", name: "e", code: fixture("script-equipment.js"), origin: "equipment" })), "equipment");
    const places = upgradePart({ id: "p", name: "p", code: fixture("script-places.js"), origin: "places" });
    expect(places.map((p) => p.origin)).toEqual(["places"]);
    for (const p of places) isExample(p, p.origin!);
  });
  it("the visual \"Bank, stashes and shops\" example becomes this version's; changed, it stays", () => {
    const saved = JSON.parse(fixture("visual-places.json")) as LayoutPart;
    const parts = upgradePart(saved);
    expect(parts.map((p) => p.origin)).toEqual(["places"]);
    // A tab each, with its switch.
    expect(parts[0].elements[0].children!.map((c) => c.dmSwitch?.key)).toEqual(["bank", "stash", "town"]);
    const mine = { ...saved, css: "x" };
    expect(upgradePart(mine)).toEqual([mine]);
  });
  it("a changed part becomes a Script element, reading the inventory action and running actions by name", () => {
    const code = 'const { h, data } = ctx;\nif (!data) return;\nctx.act({ type: "money", from: data.me.loc, to: data.bank.loc, amount: "1 gp" });\n';
    const p = one(upgradePart({ id: "x", name: "Mine", code, origin: "bag" }));
    expect(p.name).toBe("Mine");
    expect(p.elements.map((e) => e.type)).toEqual(["script"]);
    const out = scriptOf(p);
    expect(out).toContain('const data = ctx.editable ? await ctx.get("inventory") : null;');
    expect(out).toContain("const { h } = ctx;");
    expect(out).toContain('ctx.call(type === "money" ? "pay" : type, args)');
    expect(out).not.toContain("ctx.act");
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    expect(() => new AsyncFunction("ctx", out)).not.toThrow();
  });
  it("a part using the older item and coin sheets gets them back, made with ui.sheet", async () => {
    const code = [
      "const { ui } = ctx;",
      'ui.itemSheet({ item: { name: "Rope", qty: 3 }, actions: [{ label: "Drop", withQty: true, run: (q) => ctx.dropped.push(q) }] });',
      'ui.moneySheet({ title: "Coins", available: "5 gp", currencies: ["sp", "gp"], targets: [{ label: "Give", run: (a) => ctx.dropped.push(a) }] });',
    ].join("\n");
    const p = one(upgradePart({ id: "x", name: "Mine", code, origin: "bag" }));
    expect(one(upgradePart(p))).toBe(p);
    const sheets: { title: string; inputs: unknown[]; actions: { run: (v: unknown) => unknown }[] }[] = [];
    const ctx = { ui: { sheet: (o: (typeof sheets)[0]) => sheets.push(o) }, dropped: [] as unknown[] };
    const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
    await new AsyncFunction("ctx", scriptOf(p))(ctx);
    expect(sheets.map((x) => x.title)).toEqual(["Rope", "Coins"]);
    expect(sheets[0].inputs).toHaveLength(1);
    await sheets[0].actions[0].run({ qty: 2 });
    await sheets[1].actions[0].run({ sp: 4, gp: 0 });
    expect(ctx.dropped).toEqual([2, "4 sp"]);
  });
  it("a statblock part becomes a code block part reading statblock", () => {
    const p = one(upgradePart({ id: "s", name: "S", source: "statblock" as never, statblock: "L", elements: [] }));
    expect(p).toMatchObject({ source: "block", block: "statblock", statblock: "L" });
  });
  it("a part from a vault file keeps its file; visual parts are left alone", () => {
    const f = one(upgradePart({ id: "f", name: "F", code: "", file: "Scripts/part.js" } as OldPart));
    expect(f.elements[0]).toMatchObject({ type: "script", file: "Scripts/part.js" });
    const v = examplePart("bag")!;
    expect(one(upgradePart(v))).toBe(v);
  });
});

describe("layouts", () => {
  it("sends a tab's own parts, in order, with script files read", async () => {
    const s = start(OLD([]));
    s.app.vault.files.set("Scripts/part.js", "ctx.el.dataset.x = 1;");
    const part = (name: string, o: Parameters<typeof newElement>[1]): LayoutPart => ({ id: name, name, source: "none", elements: [newElement("script", o)] });
    s.settings.templates[0].rules = [
      {
        match: "Inventaire",
        display: "tab",
        layout: { parts: [examplePart("bag")!, part("From a file", { file: "Scripts/part.js" }), part("Missing file", { file: "Scripts/missing.js" }), part("Mine", { script: "ctx.el.textContent = 'mine';" })] },
      },
    ];
    const iv = await s.pages.page("P/Arek.md", "h:Inventaire", "P/Arek.md", (p) => p, () => null);
    expect(iv.content.kind).toBe("layout");
    if (iv.content.kind !== "layout") return;
    expect(iv.content.parts.map((p) => p.name)).toEqual(["Bag", "From a file", "Missing file", "Mine"]);
    expect(iv.content.parts[0].action).toBe("inventory");
    expect(iv.content.parts[1].elements[0].script).toBe("ctx.el.dataset.x = 1;");
    // A missing file: its element says so on the phone.
    expect(iv.content.parts[2].elements[0].script).toContain("No file Scripts/missing.js");
    // The settings keep the file, not its text.
    expect(s.settings.templates[0].rules[0].layout!.parts[1].elements[0].script).toBeUndefined();
    // Blocks drawn by block views are not part of the phone's text.
    expect(iv.content.markdown).toContain("```inventory");
    expect(iv.content.text?.html ?? "").not.toContain("purse");
    expect(s.hub.isPartScript("Scripts/part.js")).toBe(true);
    expect(s.hub.isPartScript("Scripts/other.js")).toBe(false);
  });
});

describe("layouts of before actions and the global CSS", () => {
  it("turns ctx.tap(() => ctx.part.fn(...)) into a tap action", () => {
    const shop = tapAction("// Tap: buy it. Hold: drag it.\nconst place = ctx.parent;\nctx.tap(() => ctx.part.select(place, ctx.item));\nctx.drag({ toBag: () => ctx.part.toBag(place, ctx.item) });")!;
    expect(shop.action).toMatchObject({ trigger: "tap", effect: "part", fn: "select", args: "[parent, item]" });
    expect(shop.script).toBe("// Hold: drag it.\nconst place = ctx.parent;\nctx.drag({ toBag: () => ctx.part.toBag(place, ctx.item) });");
    expect(tapAction("ctx.tap(() => ctx.part.coins());")).toMatchObject({ action: { fn: "coins" }, script: undefined });
    expect(tapAction("ctx.tap(() => ctx.part.select(ctx.item, ctx.parent.id));")!.action.args).toBe("[item, parent.id]");
    // Anything else stays a script.
    expect(tapAction("ctx.tap(() => ctx.roll('1d20'));")).toBeNull();
    expect(tapAction("ctx.tap(() => ctx.part.select(other));")).toBeNull();
  });

  it("upgrades saved example parts once: actions, and their item styles in the global CSS", () => {
    const old = (id: string) => {
      const p = examplePart(id)!;
      return p;
    };
    const t = newTemplate("Player");
    const bag = old("bag");
    // The bag as an earlier version saved it: its tap in the script, the item styles in its CSS.
    const line = [...(function* walk(l: typeof bag.elements): Generator<(typeof bag.elements)[number]> { for (const e of l) { yield e; yield* walk(e.children ?? []); } })(bag.elements)].find((e) => e.style === "ph-itembtn")!;
    line.actions = undefined;
    line.script = "// Tap: the item's sheet. Hold: drag it.\nctx.tap(() => ctx.part.select(ctx.item));\nctx.drag({ from: \"bag\", item: ctx.item }, ctx.item.name);";
    bag.css = ".ph-itembtn { padding: 11px 4px; gap: 10px; flex-wrap: nowrap; }\n.mine { color: red; }";
    t.rules = [{ heading: "Inventory", display: "tab", layout: { parts: [bag] } } as never];
    const s = loadSettings({ templates: [t], scripts: { libs: [], actions: [], blocks: [] }, globalCss: ".x { color: blue; }" });
    const p = s.templates[0].rules[0].layout!.parts[0];
    expect(p.css).toBe(".mine { color: red; }");
    expect(s.globalCss).toContain(".ph-itembtn");
    expect(s.globalCss).toContain(".x { color: blue; }");
    expect(s.layoutsVersion).toBe(5);
    const again = loadSettings(JSON.parse(JSON.stringify(s)));
    expect(again.globalCss).toBe(s.globalCss);
    const up = [...(function* walk(l: typeof p.elements): Generator<(typeof p.elements)[number]> { for (const e of l) { yield e; yield* walk(e.children ?? []); } })(p.elements)].find((e) => e.style === "ph-itembtn")!;
    // Its tap, then its drag (both actions now).
    expect(up.actions).toEqual([expect.objectContaining({ effect: "part", fn: "select", args: "item" }), expect.objectContaining({ trigger: "drag", fn: "dropped" })]);
    expect(up.script).toBeUndefined();
  });

  it("gives a new install the kit's global CSS", async () => {
    const { defaultSettings } = await import("../src/settings");
    expect(defaultSettings().globalCss).toContain(".ph-itembtn");
  });
});

it("turns the inventory examples' drag and drop scripts into drag actions onto the layout's drop places", () => {
  const drop = newElement("group", { script: "// Items dropped on the bag.\nctx.drop({ accept: ctx.part.accepts, drop: ctx.part.dropped });" });
  const slot = newElement("group", { script: "const slot = ctx.item;\nctx.drop({ accept: (src) => ctx.part.accepts(slot, src), drop: (src) => ctx.part.dropped(slot, src) });" });
  const line = newElement("row", { script: '// Hold: drag it.\nctx.drag({ from: "bag", item: ctx.item }, ctx.item.name);' });
  const placeLine = newElement("row", { script: 'const place = ctx.parent;\nctx.drag({ from: "place", item: ctx.item, toBag: () => ctx.part.toBag(place, ctx.item) }, ctx.item.name);' });
  const parts = [{ id: "p", name: "P", source: "none" as const, elements: [drop, slot, line, placeLine] }];
  upgradeDrags(parts);
  expect(line.script).toBeUndefined();
  expect(line.actions).toEqual([expect.objectContaining({ trigger: "drag", dropOn: [slot.id], fnOf: "target", fn: "dropped" })]);
  expect(placeLine.actions).toEqual([expect.objectContaining({ trigger: "drag", dropOn: [drop.id], fn: "toBag", args: "[parent, item]" })]);
  expect(drop.script).toBeUndefined();
  expect(slot.script).toBeUndefined();
  // A drag script of its own keeps the drop scripts.
  const d2 = newElement("group", { script: "ctx.drop({ accept: ctx.part.accepts, drop: ctx.part.dropped });" });
  const mine = newElement("row", { script: "ctx.drag({ mine: 1 });" });
  upgradeDrags([{ id: "q", name: "Q", source: "none", elements: [d2, mine] }]);
  expect(d2.script).toBeDefined();
  expect(mine.script).toBe("ctx.drag({ mine: 1 });");
});

it("puts the Bank, Stashes and Shops parts into one global part with a tab each, drags following", () => {
  const place = (origin: string, gid: string, bag: string) => ({
    id: origin,
    name: origin,
    origin,
    source: "action" as const,
    elements: [newElement("list", { path: `part.of('${origin}')`, children: [{ ...newElement("group"), id: gid, children: [newElement("row", { actions: [{ id: "t", trigger: "drag", dropOn: [bag], effect: "part", fn: "toBag" }] })] }] })],
  });
  const bagLine = newElement("row", { actions: [{ id: "d", trigger: "drag", dropOn: ["slot-1", "b1", "s1", "sh1"], effect: "part", fn: "dropped" }] });
  const layout: { parts: LayoutPart[] } = { parts: [{ id: "bag", name: "Bag", source: "none" as const, elements: [bagLine] }, place("bank", "b1", "my-bag"), place("stashes", "s1", "my-bag"), place("shops", "sh1", "my-bag")] };
  const globals: OldGlobalPart[] = [];
  upgradePlaces(layout, globals);
  expect(layout.parts.map((p) => p.origin ?? p.name)).toEqual(["Bag", "places"]);
  expect(globals).toEqual([layout.parts[1]]);
  expect((layout.parts[1] as OldGlobalPart).global).toBeTruthy();
  expect(bagLine.actions![0].dropOn).toEqual(["slot-1", "bank-place", "stashes-place", "shops-place"]);
  // Its items drag onto the bag the old ones did.
  const toBag = JSON.stringify(layout.parts[1]).match(/"dropOn":\["my-bag"\]/g);
  expect(toBag).toHaveLength(3);
});

describe("layouts v4: block views became global parts", () => {
  it("drops the kit's block view scripts, keeps custom ones, and adds the kit's block parts once", () => {
    const own = { ...newPart("Mine"), global: "mine", vaultBlocks: "loot" };
    const saved = {
      templates: [],
      layoutsVersion: 3,
      globalParts: [own],
      scripts: {
        libs: [],
        actions: [],
        blocks: [
          { id: "container", name: "inventory, bank, stash", code: "", origin: "container" },
          { id: "loot", name: "loot", code: "", origin: "loot" },
          { id: "x", name: "dice", code: "export function render() {}" },
        ],
      },
    };
    const s = loadSettings(JSON.parse(JSON.stringify(saved)));
    expect(s.scripts.blocks.map((b) => b.id)).toEqual(["x"]);
    // A global part already draws loot blocks: the kit's loot part isn't added (all became global elements, v5).
    expect(s.globalElements.map((e) => [e.global, e.vaultBlocks])).toEqual([
      ["mine", "loot"],
      ["inventory-block", "inventory, bank, stash"],
      ["merchant-block", "merchant"],
    ]);
    expect(s.layoutsVersion).toBe(5);
    // Loaded again: nothing changes (a deleted kit element stays deleted).
    const again = loadSettings(JSON.parse(JSON.stringify({ ...s, globalElements: s.globalElements.slice(0, 2) })));
    expect(again.globalElements.map((e) => e.global)).toEqual(["mine", "inventory-block"]);
  });
});

describe("the characters' folder", () => {
  it("was a setting of its own: it becomes the player page's folder", () => {
    // A page of each player's own note without a folder takes it, and becomes the player page.
    const s = loadSettings({ playersFolder: "P", includeSubfolders: true, templates: [{ ...newTemplate(""), id: "a" }, { ...newTemplate(""), id: "own", visibility: "own" }] });
    const own = s.templates.find((t) => t.id === "own")!;
    expect(own).toMatchObject({ player: true, folder: "P", subfolders: true });
    expect(s.templates[0].id).toBe("a");
    expect("playersFolder" in s).toBe(false);
    // A player page with its own folder keeps it.
    expect(loadSettings({ playersFolder: "P", templates: [{ ...newTemplate("Q"), player: true }] }).templates[0].folder).toBe("Q");
    // No page for it: a player page is made in that folder.
    const made = loadSettings({ playersFolder: "P", includeSubfolders: false, templates: [] }).templates;
    expect(made).toHaveLength(1);
    expect(made[0]).toMatchObject({ player: true, folder: "P", subfolders: false });
    const hub = new Hub(mockApp({ "P/Arek.md": "" }) as never, loadSettings({ playersFolder: "P", templates: [] }), async () => {});
    expect(hub.isCharacter("P/Arek.md")).toBe(true);
    expect(hub.isCharacter("Q/Arek.md")).toBe(false);
  });
});
