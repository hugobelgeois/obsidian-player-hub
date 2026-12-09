// Runs the example phone parts against the kit's actions, with a tiny fake DOM.
import { expect, it } from "vitest";
import { kitHub } from "./kit";
import { PART_STARTERS } from "../src/settings";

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
  replaceChildren() { this.children = []; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener(k: string, f: () => void) { this.handlers[k] = f; }
  find(f: (e: El) => boolean): El | undefined {
    if (f(this)) return this;
    for (const c of this.children) if (typeof c !== "string") { const r = c.find(f); if (r) return r; }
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

it("runs the example parts on the kit's actions", async () => {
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
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const out: Record<string, string> = {};
  const store: Record<string, unknown> = {};
  const calls: [string, unknown][] = [];
  const els: Record<string, El> = {};
  type Sheet = { title: string; inputs?: { key: string; max?: number }[]; actions?: { label: string; ready?: (v: unknown) => unknown; run: (v: unknown) => Promise<unknown> }[] };
  const sheets: Sheet[] = [];
  const styles: string[] = [];
  for (const id of ["equipment", "bag", "places"]) {
    const part = PART_STARTERS.find((p) => p.id === id)!;
    const el = new El("div");
    const drops: unknown[] = [];
    const ctx = {
      el, html: "<p>x</p>", markdown: "", note: A, tab: "t", editable: true, h,
      ui: { text: () => {}, sheet: (o: Sheet) => sheets.push(o), style: (css: string) => styles.push(css), pickPlayer: () => {}, draggable: () => {}, dropTarget: (_: unknown, o: unknown) => drops.push(o) },
      store: { get: (key: string) => store[key] ?? null, set: (key: string, x: unknown) => (store[key] = x) },
      get: (name: string, args?: unknown) => k.run(name, args ?? {}, A),
      call: async (name: string, args?: unknown) => (calls.push([name, args]), k.run(name, args ?? {}, A)),
      redraw: () => {}, setMarkdown: () => {}, save: async () => {}, roll: () => {}, toast: () => {},
    };
    await new AsyncFunction("ctx", part.code)(ctx);
    out[part.name] = el.text().replace(/\s+/g, " ").trim();
    els[id] = el;
  }
  expect(out["Bag"]).toContain("Rope");
  expect(out["Bag"]).toContain("3 gp");
  expect(out["Bank, stashes and shops"]).toContain("Gem");
  expect(out["Bank, stashes and shops"]).toContain("7 gp");
  expect(out["Equipment slots"]).toContain("Hand");
  // Each part brings the CSS of its own classes.
  expect(styles.some((c) => c.includes(".ph-slots"))).toBe(true);
  expect(styles.some((c) => c.includes(".ph-itembtn"))).toBe(true);

  // An item's sheet asks how many, then moves them.
  els.bag.find((e) => e.className === "ph-itembtn" && e.text().includes("Rope"))!.handlers.click();
  const item = sheets.at(-1)!;
  expect(item.title).toBe("Rope");
  expect(item.inputs).toEqual([expect.objectContaining({ key: "qty", max: 2 })]);
  await item.actions!.find((a) => a.label === "Put in bank")!.run({ qty: 2 });
  expect(calls.at(-1)).toEqual(["move", expect.objectContaining({ qty: 2 })]);

  // The coins sheet: one field per currency, the amount built from them.
  els.bag.find((e) => e.tag === "button" && e.textContent === "Coins…")!.handlers.click();
  const coins = sheets.at(-1)!;
  expect(coins.inputs!.map((i) => i.key)).toEqual(["gp", "cp"]);
  const deposit = coins.actions!.find((a) => a.label === "Deposit in bank")!;
  expect(deposit.ready!({ cp: 0, gp: 0 })).toBeFalsy();
  await deposit.run({ cp: 0, gp: 1 });
  expect(calls.at(-1)).toEqual(["pay", expect.objectContaining({ amount: "1 gp" })]);
});

it("shows nothing of the inventory on another player's note", async () => {
  const k = kitHub({ "Players/Arek.md": "## Inventory\n```inventory\nitems: []\n```\n" });
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  for (const id of ["equipment", "bag", "places"]) {
    const el = new El("div");
    let asked = false;
    const ctx = { el, editable: false, h, ui: { style: () => {} }, store: { get: () => null, set: () => {} }, get: async () => ((asked = true), k.run("inventory", {}, "Players/Arek.md")) };
    await new AsyncFunction("ctx", PART_STARTERS.find((p) => p.id === id)!.code)(ctx);
    expect(asked).toBe(false);
    expect(el.children).toEqual([]);
  }
});
