// Draws visual parts (the examples, against the kit's actions, and statblock parts) with a tiny fake DOM.
import { describe, expect, it } from "vitest";
import { kitHub } from "./kit";
import { examplePart, KIT_GLOBAL_CSS, kitBlockElements } from "../src/kit/layouts";
import { blockPart } from "../src/render/vaultBlock";
import { loadSettings } from "../src/migrate";
import { menuPart, renderPart, resetActionState, type BaseCtx } from "../src/web/layout/render";
import { kitMenus } from "../src/kit/menus";
import { newElement, newPart, type LayoutPart, type MenuDef } from "../src/layout/model";
import { fieldElement, fsFields, fsToElements, type FsLayout } from "../src/layout/fantasy";
import { readStatblock, writeStatblock } from "../src/layout/statblock";
import { evaluate, fill } from "../src/layout/expr";

class El {
  children: (El | string)[] = [];
  className = "";
  textContent = "";
  innerHTML = "";
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  handlers: Record<string, () => void> = {};
  constructor(public tag: string) {}
  append(...c: (El | string)[]) { this.children.push(...c); }
  replaceChildren(...c: (El | string)[]) { this.children = [...c]; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener(k: string, f: () => void) { this.handlers[k] = f; }
  find(f: (e: El) => boolean): El | undefined {
    if (f(this)) return this;
    for (const c of this.children) if (typeof c !== "string") { const r = c.find(f); if (r) return r; }
  }
  all(f: (e: El) => boolean, out: El[] = []): El[] {
    if (f(this)) out.push(this);
    for (const c of this.children) if (typeof c !== "string") c.all(f, out);
    return out;
  }
  text(): string { return [this.textContent, ...this.children.map((c) => (typeof c === "string" ? c : c.text()))].join(" "); }
}
function h(tag: string, props: Record<string, unknown> = {}, ...kids: unknown[]): El {
  const el = new El(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k === "text") el.textContent = String(v);
    else if (k === "html") el.innerHTML = String(v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v as () => void);
    else el.setAttribute(k, String(v));
  }
  const add = (c: unknown) => (Array.isArray(c) ? c.forEach(add) : c instanceof El ? el.append(c) : c != null && c !== false && el.append(String(c)));
  kids.forEach(add);
  return el;
}

type Sheet = { title: string; inputs?: { key: string; max?: number }[]; actions?: { label: string; ready?: (v: unknown) => unknown; run: (v: unknown) => Promise<unknown> }[] };

/** What PartHost gives a part, with fakes that record what the part does. */
function base(o: { markdown?: string; editable?: boolean; get?: (n: string, a?: unknown) => Promise<unknown>; call?: (n: string, a?: unknown) => Promise<unknown> } = {}) {
  const rec = { sheets: [] as Sheet[], styles: [] as string[], drops: [] as unknown[], drags: [] as unknown[], texts: 0, markdown: o.markdown ?? "", saved: 0, redraws: 0, toasts: [] as string[] };
  const store: Record<string, unknown> = {};
  const ctx = {
    h: h as unknown as BaseCtx["h"],
    ui: {
      text: () => rec.texts++,
      sheet: (x: unknown) => rec.sheets.push(x as Sheet),
      style: (css: string) => rec.styles.push(css),
      pickPlayer: () => {},
      draggable: (_: unknown, x: { data: unknown }) => rec.drags.push(x.data),
      dropTarget: (_: unknown, x: unknown) => rec.drops.push(x),
    },
    get markdown() {
      return rec.markdown;
    },
    note: "Players/Arek.md",
    tab: "t",
    editable: o.editable ?? true,
    store: { get: (k: string) => store[k] ?? null, set: (k: string, v: unknown) => (store[k] = v) },
    get: o.get ?? (async () => null),
    call: o.call ?? (async () => null),
    redraw: () => rec.redraws++,
    setMarkdown: (t: string) => (rec.markdown = t),
    save: async () => void rec.saved++,
    toast: (t: string) => rec.toasts.push(t),
    roll: () => {},
  } as unknown as BaseCtx;
  return { ctx, rec };
}

async function draw(part: LayoutPart, b: ReturnType<typeof base>) {
  const el = new El("div");
  await renderPart(part, el as unknown as HTMLElement, b.ctx, (l) => `file:${l}`);
  return el;
}

it("draws the example parts on the kit's actions", async () => {
  const A = "Players/Arek.md";
  const AREK = `## Inventory
\`\`\`inventory
purse: 3 gp
items:
  - { name: Rope, qty: 2, category: Gear }
  - { name: Torch, qty: 1, category: Light, equipped: true }
\`\`\`
## Bank
\`\`\`bank
purse: 7 gp
items:
  - { name: Gem, qty: 1 }
\`\`\`
`;
  const k = kitHub(
    { [A]: AREK },
    {
      active: [A],
      values: { town: true, bank: true },
      config: {
        RULES: { currencies: [{ id: "cp", value: 1 }, { id: "gp", value: 100 }], capacity: { mode: "slots", base: 10, sizes: { Small: 1 } }, bank: { withdrawFee: "10%" } },
        CATEGORY_TABS: [{ name: "Gear", categories: "Gear" }, { name: "Light", categories: "Light" }],
        EQUIPMENT: { typeField: "category", itemBlock: "statblock", sheetBlock: "statblock", slots: [{ id: "hand", name: "Hand" }], types: [{ match: "Light", slots: ["hand"], all: false }], mappings: [] },
      },
    },
  );
  const calls: [string, unknown][] = [];
  const b = base({
    get: (name, args) => k.run(name, args ?? {}, A),
    call: async (name, args) => (calls.push([name, args]), k.run(name, args ?? {}, A)),
  });
  const els: Record<string, El> = {};
  const out: Record<string, string> = {};
  for (const id of ["equipment", "bag", "places"]) {
    els[id] = await draw(examplePart(id)!, b);
    out[id] = els[id].text().replace(/\s+/g, " ").trim();
  }
  for (const id of ["equipment", "bag", "places"]) expect(out[id], id).not.toContain("problem");
  expect(out.bag).toContain("Rope");
  expect(out.bag).toContain("3 gp");
  // Equipped without a slot: in the bag, marked; its slot is empty.
  expect(out.bag).toContain("1× Torch Equipped");
  expect(out.equipment).toContain("Equipment Hand Empty");
  expect(out.places).toContain("Gem");
  expect(out.places).toContain("7 gp");
  expect(out.places).toContain("Withdraw…");
  // No stash or shop open: only the Bank tab, so no tab bar.
  expect(els.places.find((e) => e.className === "ph-tabs")).toBeUndefined();
  expect(out.places).not.toContain("Merchant's purse");
  // The equipment brings the CSS of its slots; the item lines' look is in the global CSS.
  expect(b.rec.styles.some((c) => c.includes(".ph-slot"))).toBe(true);
  expect(b.rec.styles.some((c) => c.includes(".ph-itembtn"))).toBe(false);
  expect(KIT_GLOBAL_CSS).toContain(".ph-itembtn");
  // Drop targets: the bag, the slot, the bank.
  expect(b.rec.drops.length).toBe(3);

  // Tapping an item (a tap action calling the part's select) opens its sheet: it asks how many, then moves them.
  const tap = (e: El) => (e.handlers.click as unknown as (ev: unknown) => void)({ stopPropagation() {} });
  tap(els.bag.find((e) => e.className.includes("ph-itembtn") && e.text().includes("Rope"))!);
  await new Promise((r) => setTimeout(r, 0));
  const item = b.rec.sheets.at(-1)!;
  expect(item.title).toBe("Rope");
  expect(item.inputs).toEqual([expect.objectContaining({ key: "qty", max: 2 })]);
  await item.actions!.find((a) => a.label === "Put in bank")!.run({ qty: 2 });
  expect(calls.at(-1)).toEqual(["move", expect.objectContaining({ qty: 2 })]);

  // The coins sheet: one field per currency, the amount built from them.
  tap(els.bag.find((e) => e.tag === "button" && e.textContent === "Coins…")!);
  await new Promise((r) => setTimeout(r, 0));
  const coins = b.rec.sheets.at(-1)!;
  expect(coins.inputs!.map((i) => i.key)).toEqual(["gp", "cp"]);
  const deposit = coins.actions!.find((a) => a.label === "Deposit in bank")!;
  expect(deposit.ready!({ cp: 0, gp: 0 })).toBeFalsy();
  await deposit.run({ cp: 0, gp: 1 });
  expect(calls.at(-1)).toEqual(["pay", expect.objectContaining({ amount: "1 gp" })]);
});

it("shows nothing of the inventory on another player's note", async () => {
  for (const id of ["equipment", "bag", "places"]) {
    let asked = false;
    const b = base({ editable: false, get: async () => ((asked = true), null) });
    const el = await draw(examplePart(id)!, b);
    expect(asked).toBe(false);
    expect(el.children).toEqual([]);
  }
});

const DARA = `\`\`\`statblock
layout: Aerethios - Player
name: Dara
image: Dara.webp
lvl: 14
hp: 50
stats: [6, 20, 20, 16, 7]
learnings:
  - name: Cuisinier
    desc: 2
\`\`\`

Enchantement de Kothula
`;

describe("statblock parts", () => {
  it("reads and writes statblock fields, keeping the rest of the YAML", () => {
    expect(readStatblock(DARA)).toMatchObject({ name: "Dara", hp: 50, stats: [6, 20, 20, 16, 7] });
    const md = writeStatblock(DARA, ["stats", 1], 21);
    expect(md).toContain("stats: [ 6, 21, 20, 16, 7 ]");
    expect(md).toContain("learnings:\n  - name: Cuisinier\n    desc: 2");
    expect(md.endsWith("```\n\nEnchantement de Kothula\n")).toBe(true);
    expect(writeStatblock(DARA, ["hp"], 42)).toContain("hp: 42\n");
  });
  it("draws fields, tables, traits and images, and saves an editable field", async () => {
    const part = newPart("Sheet", {
      source: "block",
      elements: [
        newElement("row", {}, ),
        newElement("field", { path: "name", display: "value", style: "h1" }),
        newElement("text", { label: "Level {lvl}" }),
        newElement("field", { path: "hp", label: "HP", editable: true }),
        newElement("field", { path: "mp", label: "MP" }),
        newElement("table", { path: "stats", headers: "Str, Dex, Men, Per, Cha" }),
        newElement("field", { path: "learnings", label: "Learnings", display: "stacked" }),
        newElement("image", { path: "image" }),
      ],
    });
    const b = base({ markdown: DARA });
    const el = await draw(part, b);
    const text = el.text().replace(/\s+/g, " ");
    expect(text).toContain("Dara");
    expect(text).toContain("Level 14");
    expect(text).toContain("HP 50");
    // No value and no fallback: hidden.
    expect(text).not.toContain("MP");
    expect(text).toContain("Str Dex Men Per Cha 6 20 20 16 7");
    expect(text).toContain("Cuisinier 2");
    expect(el.find((e) => e.tag === "img")!.attrs.src).toBe("file:Dara.webp");
    // Tap the HP: a sheet asks the new value, saved into the statblock.
    el.find((e) => e.className.includes("ph-editable"))!.handlers.click();
    const sheet = b.rec.sheets.at(-1)!;
    expect(sheet.inputs).toEqual([expect.objectContaining({ key: "v", type: "number", value: 50 })]);
    await sheet.actions![0].run({ v: 44 });
    expect(b.rec.markdown).toContain("hp: 44");
    expect(b.rec.saved).toBe(1);
    expect(b.rec.redraws).toBe(1);
  });
  it("draws nothing without a statblock", async () => {
    const el = await draw(newPart("S", { source: "block", elements: [newElement("text", { label: "x" })] }), base({ markdown: "no block" }));
    expect(el.children).toEqual([]);
  });
  it("lists, tabs, conditions and element scripts", async () => {
    const part = newPart("L", {
      source: "block",
      setup: "return { twice: (n) => n * 2 };",
      elements: [
        newElement("list", { path: "learnings", tabsBy: "item.kind", empty: "None" }, ),
        newElement(
          "list",
          { path: "stats", filter: "item > 10", layout: "stack" },
        ),
      ],
    });
    part.elements[1].children = [newElement("text", { label: "#{index}: {part.twice(item)}", script: "ctx.tap(() => ctx.toast(String(ctx.item)));" })];
    part.elements[0].children = [newElement("text", { label: "{item.name}", when: "item.desc > 1" })];
    const b = base({ markdown: DARA });
    const el = await draw(part, b);
    expect(el.text().replace(/\s+/g, " ")).toContain("Cuisinier");
    expect(el.all((e) => e.className.includes("ph-tap")).map((e) => e.textContent)).toEqual(["#1: 40", "#2: 40", "#3: 32"]);
    el.all((e) => e.className.includes("ph-tap"))[2].handlers.click();
    expect(b.rec.toasts).toEqual(["16"]);
  });
});

describe("Fantasy Statblocks layouts", () => {
  const FS: FsLayout = {
    name: "Aerethios - Player",
    blocks: [
      { type: "javascript" },
      {
        type: "inline",
        nested: [
          { type: "group", properties: ["name", "size"], nested: [{ type: "heading", properties: ["name"], size: 1 }, { type: "subheading", properties: ["race", "size"], separator: ", " }, { type: "property", properties: ["lvl"], display: "Level", fallback: "-" }] },
          { type: "image", properties: ["image"] },
        ],
      },
      { type: "table", properties: ["stats"], headers: ["Force", "Dextérité"] },
      { type: "collapse", open: false, nested: [{ type: "traits", properties: ["learnings"], headingProp: false }] },
    ],
  };
  it("lists a layout's fields once each, with the element that suits them", () => {
    const f = fsFields(FS);
    expect(f.map((x) => [x.key, x.kind])).toEqual([
      ["name", "heading"],
      ["race", "field"],
      ["size", "field"],
      ["lvl", "field"],
      ["image", "image"],
      ["stats", "table"],
      ["learnings", "traits"],
    ]);
    expect(f.find((x) => x.key === "lvl")!.label).toBe("Level");
    expect(fieldElement(f.find((x) => x.key === "stats")!)).toMatchObject({ type: "table", path: "stats", headers: "Force, Dextérité" });
  });
  it("reads a block whatever the case of its language, forgiving its YAML as element sources do; writes need YAML read as written, but for one-line fields", async () => {
    const md = "```Inventory\npurse: 3 gp\ndesc: [[Rope]], long\n```\n";
    expect(readStatblock(md, "inventory")).toEqual({ purse: "3 gp", desc: "[[Rope]], long" });
    // (YAML only Fantasy Statblocks reads: a one-line field is still written, as a line; nothing deeper)
    expect(writeStatblock(md, ["purse"], "5 gp", "inventory")).toBe("```Inventory\npurse: 5 gp\ndesc: [[Rope]], long\n```\n");
    expect(writeStatblock(md, ["energy"], 12, "inventory")).toBe("```Inventory\npurse: 3 gp\ndesc: [[Rope]], long\nenergy: 12\n```\n");
    expect(() => writeStatblock(md, ["stats", 1], 5, "inventory")).toThrow(/can't be read/);
    expect(() => writeStatblock(md, ["purse"], { a: 1 }, "inventory")).toThrow(/can't be read/);
    expect(writeStatblock("```Inventory\npurse: 3 gp\n```\n", ["purse"], "5 gp", "inventory")).toBe("```Inventory\npurse: 5 gp\n```\n");
    // An empty block is empty data; a block that can't be read is none.
    expect(readStatblock("```inventory\n```\n", "inventory")).toEqual({});
    expect(readStatblock("```inventory\na: [\n```\n", "inventory")).toBeNull();
  });
  it("reads table rows by column key in any case", async () => {
    const md = "```statblock\nrows:\n  - { NAME: Rope, price: 2 }\n  - { name: Lamp, Price: null, price: 3 }\n```\n";
    const part = newPart("T", { source: "block", elements: [newElement("table", { path: "rows", headers: "Name, Price" })] });
    const el = await draw(part, base({ markdown: md }));
    expect(el.text().replace(/\s+/g, "")).toContain("NamePriceRope2Lamp3");
  });
  it("reads and writes a block of any language; lists its keys without a layout", async () => {
    const md = "Intro\n```inventory\npurse: 3 gp\nstats: { str: 12 }\nitems:\n  - { name: Rope }\nimage: Rope.webp\n```\n";
    const b = base({ markdown: md });
    const part = newPart("I", { source: "block", block: "inventory", elements: [newElement("field", { path: "purse", editable: true }), newElement("text", { label: "Str {stats.str}" })] });
    const el = await draw(part, b);
    expect(el.text().replace(/\s+/g, " ")).toContain("3 gp Str 12");
    // Without the block: nothing; another language is not read.
    expect((await draw({ ...part, block: "bank" }, base({ markdown: md }))).children).toEqual([]);
    expect(writeStatblock(md, ["purse"], "5 gp", "inventory")).toContain("purse: 5 gp\nstats:");
    const { blockFields } = await import("../src/layout/fantasy");
    expect(blockFields(readStatblock(md, "inventory")).map((f) => [f.key, f.kind])).toEqual([
      ["purse", "field"],
      ["stats.str", "field"],
      ["items", "traits"],
      ["image", "image"],
    ]);
  });
  it("turns its blocks into elements, and they draw", async () => {
    const { elements, skipped } = fsToElements(FS);
    expect(skipped).toBe(1);
    expect(elements.map((e) => e.type)).toEqual(["row", "table", "collapse"]);
    const el = await draw(newPart("S", { source: "block", elements }), base({ markdown: DARA.replace("lvl: 14", "lvl: 14\nrace: Humain\nsize: Medium") }));
    const text = el.text().replace(/\s+/g, " ");
    expect(text).toContain("Dara");
    expect(text).toContain("Humain, Medium");
    expect(text).toContain("Level 14");
    expect(text).toContain("Force Dextérité 6 20");
  });
});

it("draws a text's format as its inline style", async () => {
  const el = await draw(newPart("F", { elements: [newElement("text", { label: "Hi", format: { bold: true, color: "#ff0000" } }), newElement("text", { label: "Plain" })] }), base());
  const [a, b] = el.all((e) => e.className.includes("ph-text"));
  expect(a.attrs.style).toBe("font-weight:700;color:#ff0000");
  expect(b.attrs.style).toBeUndefined();
});

it("reads expressions: missing names are undefined, braces filled", () => {
  expect(evaluate("hp + 1", { hp: 2 })).toBe(3);
  expect(evaluate("missing", {})).toBeUndefined();
  expect(evaluate("Math.max(a, 3)", { a: 5 })).toBe(5);
  expect(fill("{a} / {b ?? '-'} {[1, 2]}", { a: 1 })).toBe("1 / - 1, 2");
});

it("a Note text showing one piece draws the HTML the server put in, or nothing", async () => {
  const texts: (string | undefined)[] = [];
  const b = base();
  (b.ctx.ui as unknown as { text: (el: unknown, html?: string) => void }).text = (_el, html) => void texts.push(html);
  const el = await draw(newPart("N", { elements: [newElement("note", { piece: "table:1", html: "<table></table>" }), newElement("note", { piece: "table:2" }), newElement("note")] }), b);
  expect(texts).toEqual(["<table></table>", undefined]);
  expect(el.all((e) => e.className.includes("ph-note"))).toHaveLength(2);
});

it("every part reads the tab's markdown tables as `tables`", async () => {
  const md = "Text\n\n| Name | Qty |\n|---|---|\n| Rope | 2 |\n| Torch | 1 |\n";
  const el = await draw(newPart("T", { elements: [newElement("table", { path: "tables[0]", headers: "Name, Qty" }), newElement("text", { label: "{tables[0].length} rows" })] }), base({ markdown: md }));
  expect(el.text().replace(/\s+/g, " ")).toContain("Name Qty Rope 2 Torch 1 2 rows");
});

it("a table's columns: their headers, what they read, their format; the header row", async () => {
  const rows = [{ name: "Rope", qty: 2 }];
  const part = newPart("T", {
    source: "none",
    setup: `return { rows: ${JSON.stringify(rows)} };`,
    elements: [
      newElement("table", {
        path: "part.rows",
        cols: [{ name: "Qty", key: "qty", format: { bold: true } }, { name: "Name" }],
        headerFormat: { color: "#ff0000" },
      }),
      newElement("table", { path: "part.rows", headers: "Name", hideHeader: true }),
    ],
  });
  const el = await draw(part, base());
  const [a, b] = el.all((e) => e.tag === "table");
  expect(a.text().replace(/\s+/g, " ").trim()).toBe("Qty Name 2 Rope");
  expect(a.find((e) => e.tag === "th")!.attrs.style).toBe("color:#ff0000");
  expect(a.find((e) => e.tag === "td")!.attrs.style).toBe("font-weight:700");
  expect(b.find((e) => e.tag === "th")).toBeUndefined();
  expect(b.text().replace(/\s+/g, " ").trim()).toBe("Rope");
});

it("[[links]] in texts and table cells become tappable links, shown by their alias or last name", async () => {
  const md = '| Item |\n|---|\n| [["Object/Equipment/Dara/Dague"]] |\n| [[Notes/Rope\\|A rope]] |\n';
  const el = await draw(newPart("L", { elements: [newElement("table", { path: "tables[0]", headers: "Item" }), newElement("text", { label: "See [[Places/Town#Market]]." })] }), base({ markdown: md }));
  const links = el.all((e) => e.className === "ph-link");
  expect(links.map((a) => [a.attrs["data-ph-link"], a.textContent])).toEqual([
    ['"Object/Equipment/Dara/Dague"', "Dague"],
    ["Notes/Rope|A rope", "A rope"],
    ["Places/Town#Market", "Market"],
  ]);
  expect(el.text().replace(/\s+/g, " ")).toContain("See Market .");
});

describe("element actions", () => {
  const ev = { stopPropagation() {}, preventDefault() {}, clientX: 0, clientY: 0, pointerType: "mouse" };
  const fire = (el: El, kind: string, extra: object = {}) => (el.handlers[kind] as unknown as (e: unknown) => void)({ ...ev, ...extra });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("shows, hides and toggles another element; hidden at first; kept on redraw", async () => {
    resetActionState();
    const details = newElement("text", { label: "Details", startHidden: true });
    const btn = newElement("button", { label: "More", actions: [{ id: "a", trigger: "tap", effect: "toggle", target: details.id }] });
    const part = newPart("P", { elements: [btn, details] });
    const b = base();
    let el = await draw(part, b);
    const node = () => el.find((x) => x.attrs["data-ph-el"] === details.id)!;
    const button = () => el.find((x) => x.attrs["data-ph-el"] === btn.id)!;
    expect(node().className).toContain("ph-hidden");
    expect(button().className).toContain("ph-tap");
    fire(button(), "click");
    await tick();
    expect(node().className).not.toContain("ph-hidden");
    el = await draw(part, b); // drawn again: still shown
    expect(node().className).not.toContain("ph-hidden");
    fire(button(), "click");
    await tick();
    expect(node().className).toContain("ph-hidden");
  });

  it("a global element used twice: its actions act on their own use, and each remembers its own state", async () => {
    resetActionState();
    const details = newElement("text", { label: "Details", startHidden: true });
    const btn = newElement("button", { label: "More", actions: [{ id: "a", trigger: "tap", effect: "toggle", target: details.id }] });
    const g = newElement("group", { children: [btn, details] });
    g.global = g.id;
    const part = newPart("P", { elements: [g, newElement("row", { children: [g] })] });
    const b = base();
    let el = await draw(part, b);
    const nodes = () => el.all((x) => x.attrs["data-ph-el"] === details.id);
    const buttons = () => el.all((x) => x.attrs["data-ph-el"] === btn.id);
    expect(nodes()).toHaveLength(2);
    fire(buttons()[1], "click");
    await tick();
    expect(nodes()[0].className).toContain("ph-hidden");
    expect(nodes()[1].className).not.toContain("ph-hidden");
    el = await draw(part, b);
    expect(nodes()[0].className).toContain("ph-hidden");
    expect(nodes()[1].className).not.toContain("ph-hidden");
  });

  it("acts on the element of the same list entry", async () => {
    resetActionState();
    const info = newElement("text", { label: "{item.name} info", startHidden: true });
    const name = newElement("text", { label: "{item.name}", actions: [{ id: "a", trigger: "tap", effect: "show", target: info.id }] });
    const part = newPart("P", { elements: [newElement("list", { path: "items", children: [name, info] })] });
    const b = base({ markdown: "```statblock\nitems:\n  - { name: A }\n  - { name: B }\n```" });
    part.source = "block";
    const el = await draw(part, b);
    const infos = el.all((x) => x.attrs["data-ph-el"] === info.id);
    const names = el.all((x) => x.attrs["data-ph-el"] === name.id);
    expect(infos).toHaveLength(2);
    fire(names[1], "click");
    await tick();
    expect(infos[0].className).toContain("ph-hidden");
    expect(infos[1].className).not.toContain("ph-hidden");
  });

  it("runs an action with its arguments, then the script; double tap and hold", async () => {
    resetActionState();
    const calls: unknown[] = [];
    const t = newElement("text", {
      label: "x",
      actions: [
        { id: "a", trigger: "double", effect: "action", action: "use", args: "{ n: 2 }", script: "ctx.toast(ctx.trigger + ' ' + ctx.value)" },
        { id: "b", trigger: "hold", effect: "none", script: "ctx.toast('held')" },
        { id: "c", trigger: "tap", effect: "link", link: "[[{note}]]" },
      ],
      path: "1 + 1",
    });
    const b = base({ call: async (n, a) => (calls.push([n, a]), null) });
    const el = await draw(newPart("P", { elements: [t] }), b);
    const node = el.find((x) => x.attrs["data-ph-el"] === t.id)!;
    fire(node, "click");
    fire(node, "click");
    await tick();
    expect(calls).toEqual([["use", { n: 2 }]]);
    expect(b.rec.toasts).toContain("double 2");
    // a single tap waits to see whether a second comes, then opens the link
    fire(node, "click");
    await new Promise((r) => setTimeout(r, 350));
    expect(node.find((x) => x.attrs["data-ph-link"] === "Players/Arek.md")).toBeTruthy();
    fire(node, "pointerdown");
    await new Promise((r) => setTimeout(r, 550));
    expect(b.rec.toasts).toContain("held");
  });

  it("does nothing in the editor's live view, where hidden elements stay shown", async () => {
    resetActionState();
    const t = newElement("text", { label: "x", startHidden: true, actions: [{ id: "a", trigger: "tap", effect: "hide", target: "nope" }] });
    const b = base();
    (b.ctx as { noActions?: boolean }).noActions = true;
    const el = await draw(newPart("P", { elements: [t] }), b);
    const node = el.find((x) => x.attrs["data-ph-el"] === t.id)!;
    expect(node.className).toContain("ph-start-hidden");
    expect(node.className).not.toContain("ph-hidden");
    expect(node.handlers.click).toBeUndefined();
  });

  it("drags onto the elements it names, when allowed, and calls the function of the part it lands on", async () => {
    resetActionState();
    const got: unknown[] = [];
    const tgt = newElement("text", { label: "Here" });
    const other = newElement("text", { label: "Not here" });
    const target = newPart("T", { elements: [tgt, other] });
    (target as { setup?: string }).setup = "return { take: (...a) => { ctx.toast(JSON.stringify(a)); } };";
    const src = newElement("text", {
      label: "Drag me",
      actions: [{ id: "d", trigger: "drag", dropOn: [tgt.id, target.id], when: "targetPart && targetValue !== 'no'", effect: "part", fnOf: "target", fn: "take", args: "['x', target === undefined]" }],
    });
    const b = base();
    await draw(target, b); // the target is drawn first: it becomes a drop place when the drag is drawn
    await draw(newPart("S", { elements: [src] }), b);
    const carried = b.rec.drags[0] as { phDrag: unknown };
    expect(carried.phDrag).toBeTruthy();
    // Drop places: the element and the part it names, not the other element.
    const drops = b.rec.drops as { accept: (d: unknown) => unknown; drop: (d: unknown) => void }[];
    expect(drops).toHaveLength(2);
    expect(drops.every((d) => d.accept(carried))).toBe(true);
    expect(drops[0].accept({ from: "bag" })).toBe(false);
    drops[0].drop(carried);
    await new Promise((r) => setTimeout(r, 0));
    expect(b.rec.toasts).toContain(JSON.stringify(["x", true]));
    void got;
  });

  it("an element with its own data is like a list's only entry: a drop on it targets its data, its rows' parent is it", async () => {
    resetActionState();
    const row = newElement("text", { label: "{name}", actions: [{ id: "t", trigger: "tap", effect: "part", fn: "take", args: "['tap', item.name, parent.label]" }] });
    const box = newElement("group", { source: { lang: "bank" }, children: [newElement("list", { path: "items", children: [row] })] });
    const part = newPart("T", { elements: [box] });
    (part as { setup?: string }).setup = "return { take: (...a) => { ctx.toast(JSON.stringify(a)); } };";
    const src = newElement("text", { label: "Drag me", actions: [{ id: "d", trigger: "drag", dropOn: [box.id], effect: "part", fnOf: "target", fn: "take", args: "['drop', target.label]" }] });
    const b = base({ markdown: "```bank\nlabel: Bank\nitems:\n  - { name: Rope }\n```" });
    const el = await draw(part, b);
    await draw(newPart("S", { elements: [src] }), b);
    fire(el.find((x) => x.attrs["data-ph-el"] === row.id)!, "click");
    const drops = b.rec.drops as { drop: (d: unknown) => void }[];
    drops[0].drop(b.rec.drags[0]);
    await tick();
    expect(b.rec.toasts).toContain(JSON.stringify(["tap", "Rope", "Bank"]));
    expect(b.rec.toasts).toContain(JSON.stringify(["drop", "Bank"]));
  });

  it("copies keep their actions aimed at the copies", async () => {
    const { clonePart } = await import("../src/layout/model");
    const d = newElement("text", { label: "d" });
    const p = newPart("P", { elements: [newElement("button", { actions: [{ id: "a", trigger: "tap", effect: "show", target: d.id }] }), d] });
    const c = clonePart(p);
    expect(c.elements[0].actions![0].target).toBe(c.elements[1].id);
    expect(c.elements[1].id).not.toBe(d.id);
  });
});

describe("global elements drawing code blocks in notes", () => {
  const A = "Players/Arek.md";
  const M = "Town/Forge.md";
  const L = "Loot/Cave.md";
  const INV = "purse: 3 gp\nitems:\n  - { name: Rope, qty: 2, category: Gear }\n  - { name: Mystery, qty: 1, equipped: true }";
  const MERCHANT = "name: Brann's Forge\nbuyback: 50%\nstock:\n  - { name: Rope, qty: 4, price: 2 gp }";
  const LOOT = "entries:\n  - { weight: 3, name: Rope, qty: 1 }\n  - { weight: 1, name: Gem, qty: 1, threshold: 15 }";
  const kit = () =>
    kitHub(
      { [A]: "```inventory\n" + INV + "\n```", [M]: "```merchant\n" + MERCHANT + "\n```", [L]: "```loot\n" + LOOT + "\n```" },
      {
        active: [A],
        values: { town: true, merchants: [] },
        config: {
          RULES: { currencies: [{ id: "cp", value: 1 }, { id: "gp", value: 100 }], capacity: { mode: "slots", base: 10, sizes: { Small: 1 } } },
          CATEGORY_TABS: [{ name: "Gear", categories: "Gear" }],
        },
      },
    );
  /** The block given to the part, as PartBlock does in a note; actions run as the DM. */
  const drawBlock = async (id: string, lang: string, note: string, source: string, k: ReturnType<typeof kitHub>, calls: [string, unknown][] = []) => {
    const b = base({ get: (name, args) => k.run(name, args ?? {}, null), call: async (name, args) => (calls.push([name, args]), k.run(name, args ?? {}, null)) });
    (b.ctx as { block?: unknown }).block = { lang, note, source };
    const el = await draw(blockPart(kitBlockElements().find((e) => e.id === id)!), b);
    return { el, text: el.text().replace(/\s+/g, " ").trim(), b };
  };

  it("the kit's parts draw inventory, merchant and loot blocks from the block itself", async () => {
    const k = kit();
    const inv = await drawBlock("inventory-block", "inventory", A, INV, k);
    expect(inv.text).not.toContain("problem");
    expect(inv.text).toContain("Inventory");
    expect(inv.text).toContain("3 gp");
    expect(inv.text).toContain("2× Rope");
    expect(inv.text).toContain("Not in catalog");
    expect(inv.text).toContain("Equipped");
    // Category tabs (Gear, Other) with the capacity of the open one.
    expect(inv.el.find((e) => e.className === "ph-tabs")).toBeDefined();

    const calls: [string, unknown][] = [];
    const m = await drawBlock("merchant-block", "merchant", M, MERCHANT, k, calls);
    expect(m.text).not.toContain("problem");
    expect(m.text).toContain("Brann's Forge");
    expect(m.text).toContain("Closed");
    expect(m.text).toContain("4× Rope");
    expect(m.text).toContain("Buys back at 50%");
    const open = m.el.find((e) => e.tag === "button" && e.textContent === "Open shop")!;
    (open.handlers.click as unknown as (ev: unknown) => void)({ stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toEqual([["shop-open", { note: M, open: true }]]);

    // The DM's buttons: import, and each line's ✕.
    const press = async (el: typeof m.el, label: string) => {
      const b = el.find((e) => e.tag === "button" && e.textContent === label)!;
      (b.handlers.click as unknown as (ev: unknown) => void)({ stopPropagation() {} });
      await new Promise((r) => setTimeout(r, 0));
    };
    calls.length = 0;
    expect(inv.el.find((e) => e.textContent === "Import items…")).toBeDefined();
    const m2 = await drawBlock("merchant-block", "merchant", M, MERCHANT, k, calls);
    await press(m2.el, "✕");
    expect(calls).toEqual([["item-remove", { block: { lang: "merchant", note: M, source: MERCHANT }, index: 0, key: "rope" }]]);

    const l = await drawBlock("loot-block", "loot", L, LOOT, k);
    expect(l.text).not.toContain("problem");
    expect(l.text).toContain("75%");
    expect(l.text).toContain("roll ≥ 15");
    expect(l.text).toContain("Roll for active players (1)");
  });

  it("the kit's block elements are global, and a new install has them", () => {
    const els = kitBlockElements();
    expect(els.map((e) => [e.global, e.vaultBlocks])).toEqual([
      ["inventory-block", "inventory, bank, stash"],
      ["merchant-block", "merchant"],
      ["loot-block", "loot"],
    ]);
    expect(loadSettings(null).globalElements.map((e) => e.id)).toEqual(["inventory-block", "merchant-block", "loot-block"]);
  });
});

describe("data passed down", () => {
  it("a container's value is read by name inside it; a list without a value lists it; entries' fields by name", async () => {
    const part = newPart("P", {
      source: "block",
      elements: [
        newElement("group", { path: "me", children: [newElement("text", { label: "{purse}" }), newElement("list", { children: [newElement("text", { label: "{name}×{qty} of {here.name}" })] })] }),
        newElement("group", { path: "me.items", children: [newElement("list", { children: [newElement("text", { label: "[{name}]" })] })] }),
      ],
    });
    const b = base({ markdown: "```statblock\nme:\n  purse: 3 gp\n  items:\n    - { name: Rope, qty: 2 }\n```" });
    const text = (await draw(part, b)).text().replace(/\s+/g, " ");
    expect(text).toContain("3 gp");
    // The first list lists `me` itself (not a list): one entry, the object.
    expect(text).toContain("[Rope]");
    expect(text).not.toContain("problem");
  });

  it("an element reads a code block of the tab: its elements read its fields by name", async () => {
    const part = newPart("P", {
      elements: [
        newElement("group", {
          source: { lang: "inventory" },
          children: [newElement("text", { label: "Purse {purse}" }), newElement("list", { path: "items", children: [newElement("text", { label: "[{name}]" })] })],
        }),
        newElement("group", { source: { lang: "missing" }, children: [newElement("text", { label: "NOT DRAWN" })] }),
      ],
    });
    const b = base({ markdown: "Text\n```inventory\npurse: 3 gp\nitems:\n  - { name: Rope }\n  - { name: Torch }\n```" });
    const text = (await draw(part, b)).text().replace(/\s+/g, " ");
    expect(text).toContain("Purse 3 gp");
    expect(text).toContain("[Rope]");
    expect(text).toContain("[Torch]");
    // No such block in the tab: not drawn.
    expect(text).not.toContain("NOT DRAWN");
  });

  it("several languages; the code block drawn in a note; [[links]] bring their block's fields", async () => {
    const calls: [string, unknown][] = [];
    const get = async (n: string, a?: unknown) => {
      calls.push([n, a]);
      return n === "@links" ? { "[[Sword]]": { name: "Sword", price: "5 gp" } } : null;
    };
    const part = newPart("P", {
      elements: [
        newElement("group", {
          source: { lang: "inventory, bank" },
          children: [newElement("text", { label: "Purse {purse}" }), newElement("list", { path: "items", children: [newElement("text", { label: "<{ref}: {ref.price}> <{other}>" })] })],
        }),
      ],
    });
    const b = base({ markdown: "```bank\npurse: 1 gp\nitems:\n  - { ref: \"[[Sword]]\", other: \"[[Nothing]]\" }\n```", get });
    const text = (await draw(part, b)).text().replace(/\s+/g, " ");
    expect(text).toContain("Purse 1 gp");
    // The link still shows as the link; its block's fields are read through it.
    expect(text).toContain("Sword");
    expect(text).toContain(": 5 gp>");
    expect(calls).toEqual([["@links", { links: ["[[Sword]]", "[[Nothing]]"], note: "Players/Arek.md" }]]);
    // Drawn for a code block of a note: that block, not the first of the text.
    (b.ctx as { block?: unknown }).block = { lang: "inventory", note: "X.md", source: "purse: 9 gp" };
    expect((await draw(part, b)).text()).toContain("Purse 9 gp");
  });

  it("read through an action, or from other notes (the built-in @blocks call)", async () => {
    const calls: [string, unknown][] = [];
    const get = async (n: string, a?: unknown) => {
      calls.push([n, a]);
      if (n === "view") return { purse: "VIEWED" };
      if (n === "@blocks") return [{ title: "Forge", note: "Shops/Forge.md" }, { title: "Inn", note: "Shops/Inn.md" }];
      return null;
    };
    const part = newPart("P", {
      elements: [
        newElement("group", { source: { lang: "inventory", view: "view" }, children: [newElement("text", { label: "{purse}" })] }),
        newElement("list", { source: { lang: "shop", from: "switch", key: "merchants" }, children: [newElement("text", { label: "<{title}>" })] }),
      ],
    });
    const b = base({ markdown: "```inventory\npurse: 1\n```", get });
    const text = (await draw(part, b)).text().replace(/\s+/g, " ");
    expect(text).toContain("VIEWED");
    expect(text).toContain("<Forge>");
    expect(text).toContain("<Inn>");
    expect(calls[0]).toEqual(["view", { block: { lang: "inventory", note: "Players/Arek.md", source: "purse: 1" } }]);
    expect(calls[1]).toEqual(["@blocks", { lang: "shop", from: "switch", note: "Players/Arek.md", key: "merchants", folder: undefined, view: undefined }]);
  });
});

describe("data sources on the phone", () => {
  it("read a tab's block as forgivingly as the server does", async () => {
    const { readSource } = await import("../src/web/layout/render");
    const base = { markdown: "```gems\ngem: [Simple, -, Air]\n```\n", note: "N.md", get: async () => null };
    expect(await readSource({ lang: "gems" }, base)).toEqual({ gem: ["Simple", "-", "Air"] });
  });
});

describe("menus", () => {
  const ev = { stopPropagation() {}, preventDefault() {}, clientX: 0, clientY: 0, pointerType: "mouse" };
  const click = (el: El) => (el.handlers.click as unknown as (e: unknown) => void)(ev);
  const tick = () => new Promise((r) => setTimeout(r, 0));

  /** A coins menu: its variables (from, purse, currencies, stashes), an input per currency, a button per stash. */
  function coinsMenu(): MenuDef {
    const input = newElement("input", { label: "{item}", key: "coins.{item}", inputKind: "number", min: "0" });
    const put = newElement("button", {
      label: "Put in {item.name}",
      actions: [{ id: "p", trigger: "tap", effect: "action", action: "pay", closeMenu: true, params: [{ key: "from", value: "from" }, { key: "to", value: "item.loc" }, { key: "amount", value: "input.coins" }] }],
    });
    return {
      id: "coins",
      name: "Coins",
      title: "Coins of {who}",
      vars: [{ name: "who" }, { name: "from" }, { name: "currencies" }, { name: "stashes" }],
      elements: [newElement("list", { path: "currencies", children: [input] }), newElement("list", { path: "stashes", children: [put] })],
    };
  }

  it("opens a menu with its variables; its inputs fill what its buttons give an action, then it closes", async () => {
    resetActionState();
    const menu = coinsMenu();
    const open = newElement("button", {
      label: "Coins",
      actions: [{ id: "o", trigger: "tap", effect: "menu", menu: "coins", params: [{ key: "who", value: "name" }, { key: "from", value: "loc" }, { key: "currencies", value: '["gp", "sp"]' }, { key: "stashes", value: "stashes" }] }],
    });
    const part = newPart("P", { source: "block", block: "inventory", elements: [open] });
    const calls: [string, unknown][] = [];
    const b = base({ markdown: "```inventory\nname: Arek\nloc: { kind: inventory, path: A.md }\nstashes:\n  - { name: Cave, loc: { kind: stash, path: S.md } }\n```", call: async (n, a) => (calls.push([n, a]), null) });
    const menus: { title: string; body: El; closed: boolean }[] = [];
    Object.assign(b.ctx, { menus: [menu] });
    Object.assign(b.ctx.ui, {
      menu: (o: { title: string; draw(body: HTMLElement, close: () => void): Promise<() => void> }) => {
        const m = { title: o.title, body: new El("div"), closed: false };
        menus.push(m);
        void o.draw(m.body as unknown as HTMLElement, () => (m.closed = true));
      },
    });
    const el = await draw(part, b);
    click(el.find((x) => x.attrs["data-ph-el"] === open.id)!);
    await tick();
    expect(menus).toHaveLength(1);
    expect(menus[0].title).toBe("Coins of Arek");
    const body = menus[0].body;
    const inputs = body.all((x) => x.tag === "input");
    expect(inputs).toHaveLength(2);
    // The player types 3 gp: the input's change.
    const gp = inputs[0] as El & { value?: string };
    gp.value = "3";
    (gp.handlers.change as unknown as () => void)();
    click(body.find((x) => x.tag === "button" && x.textContent === "Put in Cave")!);
    await tick();
    expect(calls).toEqual([["pay", { from: { kind: "inventory", path: "A.md" }, to: { kind: "stash", path: "S.md" }, amount: { gp: 3, sp: 0 } }]]);
    expect(menus[0].closed).toBe(true);
  });

  it("an action with named arguments gives them as one object", async () => {
    resetActionState();
    const btn = newElement("button", { label: "Go", actions: [{ id: "a", trigger: "tap", effect: "action", action: "x", params: [{ key: "n", value: "2 + 1" }, { key: "who", value: '"me"' }] }] });
    const calls: unknown[] = [];
    const b = base({ call: async (_, a) => (calls.push(a), null) });
    const el = await draw(newPart("P", { elements: [btn] }), b);
    click(el.find((x) => x.attrs["data-ph-el"] === btn.id)!);
    await tick();
    expect(calls).toEqual([{ n: 3, who: "me" }]);
  });
});

describe("tables of notes", () => {
  const rows = [
    { Name: "Wild", Effect: "Worse" },
    { Name: "Camp", Effect: "Normal" },
  ];
  const ref = { note: "Rules.md", heading: "Place", flip: true, column: "Name" };

  it("a list reads a note's table through @table: one entry per row, cells by column name", async () => {
    const asked: [string, unknown][] = [];
    const list = newElement("list", { source: { lang: "", from: "table", table: ref }, children: [newElement("text", { label: "{Name}: {Effect}" })] });
    const el = await draw(newPart("P", { elements: [list] }), base({ get: async (n, a) => (asked.push([n, a]), rows) }));
    expect(asked).toEqual([["@table", ref]]);
    expect(el.text()).toContain("Wild: Worse");
    expect(el.text()).toContain("Camp: Normal");
  });

  it("an Input's choices from a table's column: each row shown and given as that cell", async () => {
    const input = newElement("input", { key: "place", inputKind: "choice", source: { lang: "", from: "table", table: ref } });
    const el = await draw(newPart("P", { elements: [input] }), base({ get: async () => rows }));
    const options = el.all((x) => x.tag === "option").map((o) => o.textContent);
    expect(options).toEqual(["Wild", "Camp"]);
  });
});

describe("menus opened and filled without code", () => {
  const ev = { stopPropagation() {}, preventDefault() {}, clientX: 0, clientY: 0, pointerType: "mouse" };
  const click = (el: El) => (el.handlers.click as unknown as (e: unknown) => void)(ev);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  /** A base whose ui opens menus into bodies (kept, with whether they were closed). */
  function withMenus(menus: MenuDef[], o: Parameters<typeof base>[0] = {}) {
    const b = base(o);
    const opened: { title: string; body: El; closed: boolean }[] = [];
    Object.assign(b.ctx, { menus });
    Object.assign(b.ctx.ui, {
      menu: (x: { title: string; draw(body: HTMLElement, close: () => void): Promise<() => void> }) => {
        const m = { title: x.title, body: new El("div"), closed: false };
        opened.push(m);
        void x.draw(m.body as unknown as HTMLElement, () => (m.closed = true));
      },
    });
    return { b, opened };
  }

  it("an action happens only when its condition holds; a message shows a text", async () => {
    resetActionState();
    const btn = newElement("button", {
      label: "Go",
      actions: [
        { id: "a", trigger: "tap", effect: "message", message: "{who} is turned off.", when: "off" },
        { id: "b", trigger: "tap", effect: "action", action: "go", when: "!off" },
      ],
    });
    const calls: string[] = [];
    const b = base({ markdown: "```statblock\nwho: Arek\noff: true\n```", call: async (n) => (calls.push(n), null) });
    const el = await draw(newPart("P", { source: "block", elements: [btn] }), b);
    click(el.find((x) => x.attrs["data-ph-el"] === btn.id)!);
    await tick();
    expect(b.rec.toasts).toEqual(["Arek is turned off."]);
    expect(calls).toEqual([]);
  });

  it("a menu opened from a menu takes its place; a setup opens one with ctx.menu; a function given as a variable is called", async () => {
    resetActionState();
    const second: MenuDef = { id: "two", name: "Two", title: "Two {n}", vars: [{ name: "n" }, { name: "done" }], elements: [newElement("button", { label: "Done", actions: [{ id: "d", trigger: "tap", effect: "part", fn: "done", args: "n * 2", closeMenu: true }] })] };
    const first: MenuDef = { id: "one", name: "One", elements: [newElement("button", { label: "Next", actions: [{ id: "n", trigger: "tap", effect: "menu", menu: "two", params: [{ key: "n", value: "21" }, { key: "done", value: "part.got" }] }] })] };
    const got: number[] = [];
    const { b, opened } = withMenus([first, second]);
    const opener = newElement("button", { label: "Open", actions: [{ id: "o", trigger: "tap", effect: "part", fn: "open" }] });
    const part = newPart("P", { setup: "return { open: () => ctx.menu('one'), got: (x) => GOT.push(x) };", elements: [opener] });
    (globalThis as Record<string, unknown>).GOT = got;
    const el = await draw(part, b);
    click(el.find((x) => x.attrs["data-ph-el"] === opener.id)!);
    await tick();
    expect(opened.map((m) => m.title)).toEqual(["One"]);
    click(opened[0].body.find((x) => x.tag === "button")!);
    await tick();
    expect(opened.map((m) => [m.title, m.closed])).toEqual([["One", true], ["Two 21", false]]);
    click(opened[1].body.find((x) => x.tag === "button")!);
    await tick();
    expect(got).toEqual([42]);
    expect(opened[1].closed).toBe(true);
    delete (globalThis as Record<string, unknown>).GOT;
  });

  it("the kit's menus draw what their actions give: Inputs fill the given input, buttons call the given functions", async () => {
    resetActionState();
    const [loot, imp, rarity] = kitMenus();
    const calls: unknown[] = [];
    const drawMenu = async (m: MenuDef, vars: Record<string, unknown>) => {
      const body = new El("div");
      const b = base();
      await renderPart(menuPart(m), body as unknown as HTMLElement, b.ctx, (l) => l, { vars, api: {}, close: () => calls.push("closed") });
      return { body, b };
    };
    // Loot: a row with coins and an item; the quantity typed lands in input, ✕ and Distribute call theirs.
    const input = { rows: [{ i: 0, name: "Arek", line: "Roll 9", drops: [{ i: 0, j: 0, kind: "coins", coins: "3 gp" }, { i: 0, j: 1, kind: "item", qty: 2, name: "Rope", missing: true }] }] };
    const { body, b } = await drawMenu(loot, { source: "Crypt", rows: input.rows, input, reroll: (i: number) => calls.push(["reroll", i]), rerollAll: () => calls.push("all"), remove: (i: number, j: number) => calls.push(["remove", i, j]), distribute: () => calls.push("give") });
    expect(b.rec.toasts).toEqual([]);
    expect(body.text()).toContain("not in catalog");
    const num = body.find((x) => x.tag === "input" && x.attrs.type === "number")!;
    expect(num.attrs.value).toBe("2");
    num.attrs.value = "5";
    (num as unknown as { value: string }).value = "5";
    num.handlers.change();
    expect(input.rows[0].drops[1].qty).toBe(5);
    const buttons = body.all((x) => x.tag === "button" && !!x.attrs["data-ph-el"]);
    const tapOn = async (label: string) => {
      const btn = buttons.find((x) => x.text().includes(label))!;
      (btn.handlers.click as unknown as (e: unknown) => void)({ stopPropagation() {}, preventDefault() {}, clientX: 0, clientY: 0, pointerType: "mouse" });
      await new Promise((r) => setTimeout(r, 0));
    };
    await tapOn("✕");
    await tapOn("Distribute");
    expect(calls).toEqual([["remove", 0, 0], "give", "closed"]);
    // Import: the first note is picked at first.
    const pick = { from: undefined as unknown };
    const imported = await drawMenu(imp, { target: "Shop", notes: [{ path: "Items/A.md", name: "Items/A" }, { path: "Items/B.md", name: "Items/B" }], input: pick, pick: () => {} });
    expect(pick.from).toBe("Items/A.md");
    expect(imported.body.all((x) => x.tag === "option").map((x) => x.textContent)).toEqual(["Items/A", "Items/B"]);
    // Rarities: one input per rarity, stepping by 5; "Save and restock" only for a stocked shop.
    const pct = { pct: { 0: 50 } };
    const r = await drawMenu(rarity, { shop: "Tom", rows: [{ name: "Rare", ratio: 0.5, lines: 2, info: "2 item(s)", i: 0 }], stocked: false, input: pct, save: () => {} });
    expect(r.body.all((x) => x.tag === "input").length).toBe(1);
    expect(r.body.text()).not.toContain("restock");
    r.body.find((x) => x.tag === "button" && x.textContent === "+")!.handlers.click();
    expect(pct.pct[0]).toBe(55);
  });

  it("an action triggered by another element runs with its own element's data", async () => {
    resetActionState();
    const sold: unknown[] = [];
    (globalThis as Record<string, unknown>).SOLD = sold;
    const line = newElement("text", { label: "{name}" });
    const inner = newElement("button", { label: "Sell this" });
    const outer = newElement("button", { label: "Sell" });
    line.actions = [{ id: "s", trigger: "tap", effect: "part", fn: "sell", args: "name", by: [outer.id, inner.id] }];
    const part = newPart("P", { setup: "return { sell: (n) => SOLD.push(n) };", elements: [newElement("list", { path: "[{ name: 'Rope' }, { name: 'Torch' }]", children: [line, inner] }), outer] });
    const el = await draw(part, base());
    const tapOn = async (x: El) => {
      (x.handlers.click as unknown as (e: unknown) => void)(ev);
      await tick();
    };
    const lines = el.all((x) => x.attrs["data-ph-el"] === line.id);
    // The line itself no longer sells on a tap; the outer button sells the first, then the one last touched.
    expect(lines[0].handlers.click).toBeUndefined();
    const sell = el.find((x) => x.attrs["data-ph-el"] === outer.id)!;
    await tapOn(sell);
    lines[1].handlers.pointerdown();
    await tapOn(sell);
    // A button in an entry sells that entry.
    await tapOn(el.all((x) => x.attrs["data-ph-el"] === inner.id)[0]);
    expect(sold).toEqual(["Rope", "Torch", "Rope"]);
    delete (globalThis as Record<string, unknown>).SOLD;
  });

  it("a Note page shows what its action gives, with its arguments", async () => {
    const page = newElement("page", { action: "item-note", params: [{ key: "key", value: "item.key" }] });
    const asked: unknown[] = [];
    const shown: unknown[] = [];
    const b = base({ get: async (n, a) => (asked.push([n, a]), { html: "<p>Rope</p>", css: ".x{}" }) });
    Object.assign(b.ctx.ui, { text: (_: unknown, html: string, css: string) => shown.push([html, css]) });
    await draw(newPart("P", { elements: [newElement("list", { path: "[{ key: 'rope' }]", children: [page] })] }), b);
    expect(asked).toEqual([["item-note", { key: "rope" }]]);
    expect(shown).toEqual([["<p>Rope</p>", ".x{}"]]);
  });
});

describe("bars players change", () => {
  const bar = () => newElement("bar", { path: "hp", max: "20", editable: true, writes: "current_hp", showValue: true, min: "0" });

  it("its number, tapped, becomes a box; what is typed is written into the field it names", async () => {
    const b = base({ markdown: "```statblock\nhp: 12\n```" });
    const el = await draw(newPart("P", { source: "block", elements: [bar()] }), b);
    const num = el.find((x) => x.className.includes("ph-bar-value"))!;
    expect(num.textContent).toBe("12 / 20");
    num.handlers.click();
    const input = el.find((x) => x.tag === "input") as El & { value?: string };
    expect(input).toBeDefined();
    input.value = "7";
    (input.handlers.keydown as unknown as (e: unknown) => void)({ key: "Enter" });
    await new Promise((r) => setTimeout(r, 0));
    expect(b.rec.markdown).toContain("current_hp: 7");
    expect(b.rec.saved).toBe(1);
  });

  it("is a plain bar when players can't change it (read-only page, or Only when false)", async () => {
    const ro = await draw(newPart("P", { source: "block", elements: [bar()] }), base({ markdown: "```statblock\nhp: 12\n```", editable: false }));
    expect(ro.find((x) => x.className.includes("ph-meter-edit"))).toBeUndefined();
    const off = await draw(newPart("P", { source: "block", elements: [{ ...bar(), editWhen: "false" }] }), base({ markdown: "```statblock\nhp: 12\n```" }));
    expect(off.find((x) => x.className.includes("ph-meter-edit"))).toBeUndefined();
    expect(off.find((x) => x.className.includes("ph-bar-value"))?.textContent).toBe("12 / 20");
  });
});

it("draws slider Inputs (one shown only), and texts and labels reading input follow them", async () => {
  const m: MenuDef = {
    id: "m",
    name: "M",
    title: "",
    vars: [],
    elements: [
      { id: "left", type: "input", label: "Left", key: "left", inputKind: "slider", shownOnly: true, min: "0", max: "10", path: "10 - 2 * input.p" },
      { id: "p", type: "input", label: "Power {input.p}", key: "p", inputKind: "slider", min: "0", max: "5", path: "1" },
      { id: "t", type: "text", label: "P{input.p}: {input.p * 2} energy" },
      { id: "u", type: "text", label: "Fixed" },
    ],
  };
  const body = new El("div");
  const b = base();
  await renderPart(menuPart(m), body as unknown as HTMLElement, b.ctx, (l) => l, { vars: {}, api: {}, close: () => {} });
  const [left, slide] = body.all((x) => x.tag === "input" && x.attrs.type === "range");
  // (the shown-only one can't be moved, and starts from the others' first values)
  expect(left.attrs.disabled).toBeTruthy();
  expect((left as unknown as { value: string }).value).toBe("8");
  expect(slide.attrs).toMatchObject({ min: "0", max: "5", value: "1" });
  const text = body.find((x) => x.textContent.startsWith("P1"))!;
  expect(text.textContent).toBe("P1: 2 energy");
  (slide as unknown as { value: string }).value = "9";
  slide.handlers.input();
  // (clamped to the largest)
  expect(text.textContent).toBe("P5: 10 energy");
  const values = body.all((x) => x.className === "ph-slider-value").map((x) => x.textContent);
  expect(values).toEqual(["0 / 10", "5 / 5"]);
  expect(body.find((x) => x.className === "ph-input-label" && x.textContent.startsWith("Power"))!.textContent).toBe("Power 5");
});

it("keeps sliders whose bounds read other Inputs inside them, both ways", async () => {
  const m: MenuDef = {
    id: "m",
    name: "M",
    title: "",
    vars: [],
    elements: [
      { id: "left", type: "input", key: "left", inputKind: "slider", shownOnly: true, min: "0", max: "10", path: "10 - input.a - input.b" },
      { id: "a", type: "input", key: "a", inputKind: "slider", min: "0", max: "5 - input.b", path: "2" },
      { id: "b", type: "input", key: "b", inputKind: "slider", min: "0", max: "5 - input.a", path: "0" },
    ],
  };
  const body = new El("div");
  await renderPart(menuPart(m), body as unknown as HTMLElement, base().ctx, (l) => l, { vars: {}, api: {}, close: () => {} });
  const values = () => body.all((x) => x.className === "ph-slider-value").map((x) => x.textContent);
  expect(values()).toEqual(["8 / 10", "2 / 5", "0 / 3"]);
  const [, a, b] = body.all((x) => x.tag === "input" && x.attrs.type === "range");
  (b as unknown as { value: string }).value = "3";
  b.handlers.input();
  expect(values()).toEqual(["5 / 10", "2 / 2", "3 / 3"]);
  // (a bound that shrinks moves the value back inside it)
  (a as unknown as { value: string }).value = "2";
  a.handlers.input();
  expect(a.attrs.max).toBe("2");
});
