/** The left column: element types, block fields, global elements, and the Data list (code block data to bind). */
import { Notice, setIcon } from "obsidian";
import { ELEMENT_TYPES, BLOCKS_ACTION, LANGS_ACTION, PASSES, allElements, newElement, type ElementType, type DataSource, type LayoutElement, type LayoutPart } from "../../layout/model";
import { blockFields, fieldElement, fsFields } from "../../layout/fantasy";
import { readStatblock } from "../../layout/statblock";
import { evaluate, type Scope } from "../../layout/expr";
import { findBlocks } from "../../vault/markdown";
import { readSource } from "../../web/layout/render";
import { globalElementName, holdsElement } from "../../layout/globals";
import type { LayoutEditor, PreviewSource } from "../LayoutEditor";
import { defaults, kindIcon, ancestorsOf, sampleEntry, changesData, DataContext, dataElement } from "./helpers";
import { liveSource } from "./live";

export function drawPalette(ed: LayoutEditor) {
  const el = ed.paletteEl;
  el.empty();
  el.createDiv({ cls: "phle-head", text: "Elements" });
  el.createDiv({ cls: "phle-hint", text: "Click to add to the selection, or drag into the tree." });
  const grid = el.createDiv({ cls: "phle-chips" });
  for (const [type, info] of Object.entries(ELEMENT_TYPES) as [ElementType, (typeof ELEMENT_TYPES)[ElementType]][]) {
    if (type === "script" && !ed.o.developer) continue;
    const chip = paletteChip(ed, grid, info.icon, info.name, info.desc, () => newElement(type, defaults(type)));
    chip.addClass("is-type");
  }
  const part = ed.sel?.part;
  const fs = part?.source === "block" && part.statblock ? ed.fsLayouts.find((l) => l.name === part.statblock) : undefined;
  if (part?.source === "block") {
    const lang = part.block?.trim() || "statblock";
    el.createDiv({ cls: "phle-head", text: "Block fields" });
    let fields = fs ? fsFields(fs) : null;
    if (fs) el.createDiv({ cls: "phle-hint", text: `From "${fs.name}". Each is placed as the element that suits it.` });
    else {
      // Without a Fantasy Statblocks layout: the keys of the block in the drawn note.
      const loaded = ed.liveData.has(ed.liveNote);
      const src = ed.liveData.get(ed.liveNote);
      if (!loaded && ed.o.preview && ed.liveNote) void liveSource(ed).then(() => drawPalette(ed));
      const data = src ? readStatblock(src.markdown, lang) : null;
      fields = blockFields(data);
      const note = ed.o.preview?.notes.find((n) => n.path === ed.liveNote)?.title ?? "the note";
      el.createDiv({
        cls: "phle-hint",
        text: !loaded ? "Reading the note…" : fields.length ? `The \`${lang}\` block of ${note} (pick another note above the live view).` : `${note} has no \`${lang}\` block in this tab (or it is empty).`,
      });
    }
    const list = el.createDiv({ cls: "phle-chips" });
    for (const f of fields ?? []) paletteChip(ed, list, kindIcon(f.kind), f.label, `${f.key} (${f.kind})`, () => fieldElement(f));
  }
  drawGlobalElements(ed, el);
  drawVariables(ed, el);
  drawData(ed, el);
}

/**
 * A menu's variables and the part's Inputs (input.<name>): drag one onto an element (it shows it)
 * or into a setting box (an action's value, a Show when…).
 */
function drawVariables(ed: LayoutEditor, el: HTMLElement) {
  const part = ed.sel?.part;
  if (!part) return;
  const m = ed.o.menu;
  const inputs = [...allElements(part.elements)].filter((e) => e.type === "input");
  if (!m?.vars?.length && !inputs.length) return;
  el.createDiv({ cls: "phle-head", text: m ? "Menu variables" : "Inputs" });
  el.createDiv({ cls: "phle-hint", text: "Drag one onto an element (it shows it) or into a setting box (an action's argument, a Show when…). Click one for a new element." });
  const fields: Record<string, unknown> = {};
  for (const v of m?.vars ?? []) fields[v.name] = v.desc ?? "";
  if (inputs.length) {
    const input: Record<string, unknown> = {};
    for (const i of inputs) {
      // "coins.{item}": one value per entry of a list, under coins.
      const many = /\{/.test(i.key ?? "");
      const path = (i.key ?? "").replace(/\.?\{.*$/, "").trim() || i.id;
      const keys = path.split(".");
      let at = input;
      for (const k of keys.slice(0, -1)) at = (at[k] ??= {}) as Record<string, unknown>;
      at[keys[keys.length - 1]] = many ? {} : i.inputKind === "text" ? "" : i.inputKind === "choice" ? "(the choice)" : 0;
    }
    fields.input = input;
  }
  dataFields(ed, el.createDiv({ cls: "phle-data" }), fields, "", 0, "var");
}

/** Settings → Parts → Global elements: click or drag one to put it here, linked. */
export function drawGlobalElements(ed: LayoutEditor, el: HTMLElement) {
  const globals = ed.o.globalElements;
  if (!globals) return;
  el.createDiv({ cls: "phle-head", text: "Global elements" });
  if (!globals.length) {
    el.createDiv({ cls: "phle-hint", text: "None yet: select an element and use \"Make it global\" to share it (with what is inside it)." });
    return;
  }
  el.createDiv({ cls: "phle-hint", text: "Click or drag one to put it here, linked: editing it changes it everywhere (each of its uses)." });
  const list = el.createDiv({ cls: "phle-chips is-list" });
  for (const g of globals) {
    if (g === ed.o.globalElement) continue;
    const here = holdsElement(ed.lists(), g);
    const chip = list.createDiv({ cls: "phle-chip", attr: { draggable: "true", "aria-label": `Put "${globalElementName(g)}" here${here ? " (already used in this tab)" : ""}` } });
    setIcon(chip.createSpan({ cls: "phle-chip-icon" }), "link");
    chip.createSpan({ text: globalElementName(g) });
    chip.onclick = () => {
      ed.remember();
      ed.add(g);
    };
    chip.ondragstart = (e) => {
      ed.dragging = { make: () => g };
      e.dataTransfer?.setData("text/plain", globalElementName(g));
    };
    chip.ondragend = () => (ed.dragging = null);
  }
}

function dataKey(ed: LayoutEditor, part: LayoutPart) {
  return JSON.stringify([part.id, part.source, part.block, part.action, part.args, ed.liveNote]);
}

/** Reads the part's code block with the drawn note (an action's data is not listed). */
async function loadPartData(ed: LayoutEditor, part: LayoutPart): Promise<void> {
  const key = dataKey(ed, part);
  if (ed.partData.has(key)) return;
  ed.partData.set(key, { ok: false, value: undefined });
  const src = await liveSource(ed);
  let value: unknown = null;
  try {
    if (part.source === "block" && src) value = readStatblock(src.markdown, src.block?.lang ?? (part.block?.trim() || "statblock"));
  } catch (e) {
    value = { error: (e as Error).message };
  }
  ed.partData.set(key, { ok: true, value });
}

/**
 * What the elements inside `around` (outermost first) read, from code blocks only: a code block
 * part's block, then each one's code block (Data from), value (its path) or list entry (a sample
 * of the first entries). An action's data is not listed.
 */
export async function contextOf(ed: LayoutEditor, part: LayoutPart, around: LayoutElement[]): Promise<DataContext> {
  const src = await liveSource(ed);
  let value: unknown = null;
  let label = "";
  if (part.source === "block") {
    await loadPartData(ed, part);
    value = ed.partData.get(dataKey(ed, part))?.value ?? null;
    label = `the part's \`${part.block?.trim() || "statblock"}\` block`;
  }
  let key = "";
  const base = sourceBase(ed, src);
  const read = (v: unknown, path: string) => evaluate(path, { ...(v && typeof v === "object" && !Array.isArray(v) ? (v as Scope) : {}), here: v }, () => undefined);
  for (const a of around) {
    const name = a.label?.trim() ? `"${a.label.trim()}"` : ELEMENT_TYPES[a.type].name.toLowerCase();
    if (!changesData(a)) continue;
    if (a.source?.lang?.trim()) {
      try {
        value = await readSource(a.source, base);
      } catch (e) {
        value = { error: (e as Error).message };
      }
      label = `the \`${a.source.lang}\` block${a.source.from && a.source.from !== "tab" ? "s" : ""} (${name})`;
      if (a.path?.trim()) value = read(value, a.path);
    } else if (!label) continue;
    else if (a.path?.trim()) {
      value = read(value, a.path);
      label = `${a.path.trim()} (${name})`;
    }
    if (a.type === "list") {
      value = sampleEntry(value);
      label = `each entry of ${name}`;
    }
    key = a.id;
  }
  return { value: label ? value : null, label, key };
}

/** What readSource needs, for the drawn note (actions run for its player). */
function sourceBase(ed: LayoutEditor, src: PreviewSource | null | undefined) {
  return { markdown: src?.markdown ?? "", note: src?.path ?? ed.liveNote, block: src?.block, get: (n: string, a?: unknown) => ed.o.preview!.get(n, a ?? {}, src?.player ?? null) };
}

/** Which element's data an element reads (the closest one around it changing it; "" for the part's). */
function contextKey(part: LayoutPart, e: LayoutElement): string {
  const around = ancestorsOf(part.elements, e) ?? [];
  for (let i = around.length - 1; i >= 0; i--) if (changesData(around[i])) return around[i].id;
  return "";
}

/**
 * The Data list, code block data only. First, where the selection is: what a selected container
 * gives its elements, or what the selected element's parent passes down (paths written from there:
 * `items`, not `me.items`). Then every code block: of this tab, of the rest of the note, of the vault.
 */
function drawData(ed: LayoutEditor, el: HTMLElement) {
  const part = ed.sel?.part;
  if (!part || !ed.o.preview) return;
  el.createDiv({ cls: "phle-head", text: "Data" });
  const sel = ed.sel?.el ?? null;
  const inside = !!sel && ELEMENT_TYPES[sel.type].container;
  const around = sel ? [...(ancestorsOf(part.elements, sel) ?? []), ...(inside ? [sel] : [])] : [];
  const ck = JSON.stringify([dataKey(ed, part), around.map((a) => [a.id, a.type, a.path, a.source])]);
  if (!ed.contexts.has(ck)) {
    el.createDiv({ cls: "phle-hint", text: "Reading the data…" });
    ed.contexts.set(ck, null);
    void contextOf(ed, part, around).then((c) => {
      ed.contexts.set(ck, c);
      drawPalette(ed);
    });
    return;
  }
  const got = ed.contexts.get(ck);
  if (!got) {
    el.createDiv({ cls: "phle-hint", text: "Reading the data…" });
    return;
  }
  const v = got.value;
  if (got.label) {
    const who = inside ? "Its elements read" : sel ? "Its parent passes down" : "The part reads";
    if (!v || typeof v !== "object") el.createDiv({ cls: "phle-hint", text: `${who} ${got.label}: nothing with the drawn note.` });
    else {
      el.createDiv({ cls: "phle-hint", text: `${who} ${got.label}. Drag a field onto an element ${inside ? "inside it" : "beside it"}: it reads it. Click one for a new element.` });
      dataFields(ed, el.createDiv({ cls: "phle-data" }), v as Record<string, unknown>, "", 0, got.key);
    }
  }
  drawBlockSources(ed, el);
}

/**
 * Every code block, in this order: of this tab, of the rest of the note, of the vault (by
 * language). Unfold one for its fields ([[links]] to notes with a code block bring theirs). Drag a
 * block onto a container (or a list, for the vault's) to make it read it; drag a field onto an
 * element (it reads it from that block); click for a new element.
 */
function drawBlockSources(ed: LayoutEditor, el: HTMLElement) {
  const src = ed.liveData.get(ed.liveNote);
  const langsOf = (text: string) => [...new Set(findBlocks(text).map((b) => b.lang).filter(Boolean))];
  const tab = langsOf(src?.markdown ?? "");
  const note = langsOf(src?.noteText ?? "").filter((l) => !tab.includes(l));
  if (ed.vaultLangs === null) {
    ed.vaultLangs = [];
    void Promise.resolve(ed.o.preview!.get(LANGS_ACTION, {}, null))
      .then((r) => (ed.vaultLangs = Array.isArray(r) ? (r as { lang: string; notes: number }[]) : []))
      .catch(() => undefined)
      .then(() => drawPalette(ed));
  }
  const vault = ed.vaultLangs.filter((x) => !tab.includes(x.lang) && !note.includes(x.lang));
  const section = (title: string, hint: string, langs: { lang: string; notes?: number }[], from: "tab" | "note" | "notes") => {
    if (!langs.length) return;
    el.createDiv({ cls: "phle-subhead", text: title, attr: { "aria-label": hint } });
    const box = el.createDiv({ cls: "phle-data" });
    for (const { lang, notes } of langs) drawBlock(ed, box, src, lang, from, notes);
  };
  section("In this tab", "The tab's code blocks: what Data from \"A code block of this tab\" reads.", tab.map((lang) => ({ lang })), "tab");
  section("In this note", "Code blocks elsewhere in the note: Data from \"A code block of this note\".", note.map((lang) => ({ lang })), "note");
  section("In the vault", "Code blocks of other notes: Data from \"Code blocks of other notes\", a list (one entry per block).", vault, "notes");
}

export function drawBlock(ed: LayoutEditor, box: HTMLElement, src: PreviewSource | null | undefined, lang: string, from: "tab" | "note" | "notes", notes?: number) {
  const key = JSON.stringify([from, lang, ed.liveNote]);
  const ctx = `block:${JSON.stringify({ from, lang })}`;
  const source = (): DataSource => (from === "tab" ? { lang } : { lang, from });
  const make = () => (from === "notes" ? newElement("list", { source: source(), children: [newElement("text", { label: "{title}" })] }) : newElement("group", { source: source() }));
  const open = ed.openBlocks.has(key);
  const row = box.createDiv({ cls: "phle-chip phle-data-field phle-data-block", attr: { draggable: "true", "aria-label": from === "notes" ? `\`\`\`${lang} in ${notes} note(s): drop it on a list` : `\`\`\`${lang}: drop it on a group, row or list` } });
  const fold = row.createSpan({ cls: "phle-part-fold" });
  setIcon(fold, open ? "chevron-down" : "chevron-right");
  fold.onclick = (ev) => {
    ev.stopPropagation();
    if (open) ed.openBlocks.delete(key);
    else ed.openBlocks.add(key);
    drawPalette(ed);
  };
  setIcon(row.createSpan({ cls: "phle-chip-icon" }), "file-code");
  row.createSpan({ text: lang });
  if (notes !== undefined) row.createSpan({ cls: "phle-data-sample", text: `${notes} note${notes === 1 ? "" : "s"}` });
  row.onclick = () => ed.addHere(make());
  row.ondragstart = (ev) => {
    ed.dragging = { make, source: JSON.stringify(source()) };
    ev.dataTransfer?.setData("text/plain", lang);
  };
  row.ondragend = () => (ed.dragging = null);
  if (!open) return;
  if (!ed.blockData.has(key)) {
    ed.blockData.set(key, undefined);
    const base = sourceBase(ed, src);
    const load = from === "notes" ? Promise.resolve(base.get(BLOCKS_ACTION, { lang, from: "notes", limit: 5 })).then(sampleEntry) : readSource(source(), base);
    void load
      .catch((e: Error) => ({ error: e.message }))
      .then((v) => ed.blockData.set(key, v ?? null))
      .then(() => drawPalette(ed));
  }
  const v = ed.blockData.get(key);
  if (v === undefined) box.createDiv({ cls: "phle-hint", text: "Reading…" });
  else if (!v || typeof v !== "object") box.createDiv({ cls: "phle-hint", text: "Empty, or not YAML." });
  else dataFields(ed, box, v as Record<string, unknown>, "", 1, ctx);
}

function dataFields(ed: LayoutEditor, el: HTMLElement, obj: Record<string, unknown>, prefix: string, depth: number, ctx: string) {
  // Fields of a code block of the list below: the new element reads that block itself.
  const block = ctx.startsWith("block:") ? (JSON.parse(ctx.slice(6)) as { from: "tab" | "note" | "notes"; lang: string }) : null;
  for (const [k, v] of Object.entries(obj)) {
    if (!/^[A-Za-z_$][\w$]*$/.test(k) || typeof v === "function") continue;
    const path = prefix ? `${prefix}.${k}` : k;
    const arr = Array.isArray(v);
    const linked = !arr && !!v && typeof v === "object" && typeof (v as Record<string, unknown>).$link === "string";
    const obj2 = !arr && !!v && typeof v === "object";
    const row = el.createDiv({ cls: "phle-chip phle-data-field", attr: { draggable: "true", "aria-label": linked ? `${path}: ${(v as Record<string, unknown>).$link} (its code block's fields below)` : path.replace(/\[\]/g, "[ ]") } });
    row.style.marginLeft = `${depth * 14}px`;
    setIcon(row.createSpan({ cls: "phle-chip-icon" }), linked ? "link" : arr ? "list" : obj2 ? "braces" : "text-cursor-input");
    row.createSpan({ text: k });
    row.createSpan({
      cls: "phle-data-sample",
      text: linked ? String((v as Record<string, unknown>).$link).replace(/^\[\[|\]\]$/g, "").slice(0, 24) : arr ? `${v.length} entr${v.length === 1 ? "y" : "ies"}` : obj2 ? "" : String(v ?? "—").slice(0, 24),
    });
    // A field of a list's entries: a list of it, reading the field in each entry.
    const at = path.lastIndexOf("[]");
    const make = () => {
      const e = linked ? newElement("field", { label: k }) : dataElement(k, v);
      let out = at < 0 ? Object.assign(e, { path }) : newElement("list", { path: path.slice(0, at), children: [Object.assign(e, { path: path.slice(at + 3) })] });
      if (block?.from === "notes") out = newElement("list", { source: { lang: block.lang, from: "notes" }, children: [out] });
      else if (block) out.source = block.from === "tab" ? { lang: block.lang } : { lang: block.lang, from: block.from };
      return out;
    };
    row.onclick = () => ed.addHere(make());
    row.ondragstart = (ev) => {
      ed.dragging = { make, data: path, ctx };
      ev.dataTransfer?.setData("text/plain", path);
    };
    row.ondragend = () => (ed.dragging = null);
    if (depth >= 4) continue;
    if (obj2) dataFields(ed, el, v as Record<string, unknown>, path, depth + 1, ctx);
    // A list: the fields of its entries (as in an entry of a list reading it).
    if (arr) {
      const first = sampleEntry(v);
      if (first && typeof first === "object") dataFields(ed, el, first as Record<string, unknown>, `${path}[]`, depth + 1, ctx);
    }
  }
}

/** A data field (or a code block) dragged onto an element: the element reads it. */
export function bindDropped(ed: LayoutEditor, part: LayoutPart, e: LayoutElement): boolean {
  const d = ed.dragging;
  if (!d || !("make" in d) || (d.data === undefined && d.source === undefined)) return false;
  ed.dragging = null;
  ed.remember();
  if (d.source !== undefined) {
    const src = JSON.parse(d.source) as DataSource;
    if (src.from === "notes" ? e.type !== "list" : !PASSES.has(e.type) && e.type !== "list") {
      new Notice(src.from === "notes" ? "The vault's blocks are a list (one entry per block): drop it on a list." : "Only groups, rows, grids, collapses, tabs and lists read a code block (their elements then read its fields).", 6000);
      return true;
    }
    e.source = src;
    delete e.path;
  } else if (!bind(part, e, d.data!, d.ctx ?? "")) return true;
  ed.sel = { part, el: e };
  ed.changed("all");
  return true;
}

/**
 * Makes `e` read `path` of the data of `ctx`: a contextKey (only where that data is what it
 * reads), or a code block of the Data list (`block:{from, lang}`: it reads that block itself).
 */
export function bind(part: LayoutPart, e: LayoutElement, path: string, ctx: string): boolean {
  // A menu's variable or an input: read by name anywhere in it.
  if (ctx === "var") {
    e.path = path || undefined;
    return true;
  }
  const at = path.lastIndexOf("[]");
  if (ctx.startsWith("block:")) {
    const b = JSON.parse(ctx.slice(6)) as { from: "tab" | "note" | "notes"; lang: string };
    if (b.from === "notes" || at >= 0) {
      new Notice(b.from === "notes" ? "Drop the block onto a list first (one entry per block), then its fields inside it." : `${path.replace(/\[\]/g, "")} is a field of each entry of ${path.slice(0, at)}: click it for a new list.`, 6000);
      return false;
    }
    const src: DataSource = b.from === "tab" ? { lang: b.lang } : { lang: b.lang, from: b.from };
    // Already inside an element reading that block (as it is): its field, by name.
    const around = (ancestorsOf(part.elements, e) ?? []).filter(changesData);
    const last = around[around.length - 1];
    if (last && !last.path?.trim() && last.type !== "list" && JSON.stringify(last.source) === JSON.stringify(src)) delete e.source;
    else e.source = src;
    e.path = path || undefined;
    return true;
  }
  const here = contextKey(part, e);
  // A field of a list's entries, dropped inside a list of them.
  const list = at >= 0 ? (ancestorsOf(part.elements, e) ?? []).slice().reverse().find((a) => a.type === "list") : undefined;
  if (at >= 0 && list && list.id === here && contextKey(part, list) === ctx && (list.path?.trim() ?? "") === path.slice(0, at) && !path.slice(at + 2).includes("[]")) {
    e.path = path.slice(at + 3) || "here";
    return true;
  }
  if (here !== ctx || at >= 0) {
    new Notice(
      at >= 0
        ? `${path.replace(/\[\]/g, "")} is a field of each entry of ${path.slice(0, at)}: drop it inside a list of ${path.slice(0, at)}, or click it for a new list.`
        : "This field is not in what this element's parent passes down: select an element there to see its data.",
      6000,
    );
    return false;
  }
  e.path = path === "" && e.type !== "list" ? "here" : path || undefined;
  return true;
}

function paletteChip(ed: LayoutEditor, parent: HTMLElement, icon: string, text: string, tip: string, make: () => LayoutElement, block?: string): HTMLElement {
  const chip = parent.createDiv({ cls: "phle-chip", attr: { draggable: "true", "aria-label": tip } });
  setIcon(chip.createSpan({ cls: "phle-chip-icon" }), icon);
  chip.createSpan({ text });
  chip.onclick = () => ed.add(make(), { block });
  chip.ondragstart = (e) => {
    ed.dragging = { make, block };
    e.dataTransfer?.setData("text/plain", text);
  };
  chip.ondragend = () => (ed.dragging = null);
  return chip;
}
