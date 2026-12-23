/** Setting rows of the inspector (each change calls ed.changed). */
import { Setting, TFile, setIcon } from "obsidian";
import type { DmSwitch, TableRef, TextFormat } from "../../layout/model";
import { flipTable, noteTables, type NoteTable } from "../../vault/pieces";
import { NoteSuggestModal } from "../NoteSuggestModal";
import { codeArea } from "../codeArea";
import type { SwitchButton } from "../../scripts/api";
import type { LayoutEditor } from "../LayoutEditor";
import { newSwitchKey } from "./helpers";

/**
 * A text setting. A field of the Data list dropped on it is written in it: its name (an expression),
 * or `{name}` in a text with {expressions} (`template`).
 */
export function textField(ed: LayoutEditor, el: HTMLElement, name: string, desc: string, get: () => string | undefined, set: (v: string) => void, placeholder = "", template = false) {
  return new Setting(el)
    .setName(name)
    .setDesc(desc)
    .addText((t) => {
      t.setPlaceholder(placeholder)
        .setValue(get() ?? "")
        .onChange((v) => {
          set(v);
          ed.changed("tree");
        });
      acceptData(ed, t.inputEl, template, (v) => {
        set(v);
        ed.changed("tree");
      });
    });
}

/**
 * A table of a note, picked without typing: the note (searched), which of its tables (by the heading
 * above it and its columns), and, with `column`, one of its columns. `set` gets the new reference.
 * A table under a heading of its own is kept by that heading, so tables added above it don't move it.
 */
export function tableField(ed: LayoutEditor, el: HTMLElement, get: () => TableRef | undefined, set: (r: TableRef) => void, column?: { name: string; desc: string }) {
  const box = el.createDiv();
  const draw = async () => {
    box.empty();
    const ref = get();
    const f = ref?.note ? ed.app.vault.getAbstractFileByPath(ref.note) : null;
    new Setting(box)
      .setName("Note")
      .setDesc(!ref?.note ? "The note holding the table." : f instanceof TFile ? f.path.replace(/\.md$/, "") : `${ref.note} (missing)`)
      .addButton((b) =>
        b.setButtonText(ref?.note ? "Change" : "Choose a note").onClick(() =>
          new NoteSuggestModal(ed.app, (picked) => {
            set({ note: picked.path, table: 1, column: undefined });
            ed.changed("all");
            void draw();
          }, "Search the note holding the table").open(),
        ),
      );
    if (!(f instanceof TFile)) return;
    const tables = noteTables(await ed.app.vault.cachedRead(f));
    if (!tables.length) {
      box.createDiv({ cls: "phle-hint", text: "This note has no table." });
      return;
    }
    const at = tableIndex(tables, ref!);
    const t = ref!.flip ? flipTable(tables[at]) : tables[at];
    new Setting(box)
      .setName("Table")
      .setDesc(`${t.rows.length} row${t.rows.length === 1 ? "" : "s"}; columns: ${t.headers.join(", ")}`)
      .addDropdown((d) => {
        tables.forEach((x, i) => d.addOption(String(i), `${x.heading ?? `Table ${i + 1}`}${x.heading && tables.filter((y) => y.heading === x.heading).length > 1 ? ` (${i + 1})` : ""} — ${x.headers.slice(0, 3).join(", ")}${x.headers.length > 3 ? "…" : ""}`));
        d.setValue(String(at)).onChange((v) => {
          const i = Number(v);
          const h = tables[i].heading;
          const own = h && tables.findIndex((y) => y.heading?.toLowerCase() === h.toLowerCase()) === i;
          set({ note: ref!.note, table: i + 1, heading: own ? h : undefined, flip: ref!.flip, column: undefined });
          ed.changed("all");
          void draw();
        });
      });
    new Setting(box)
      .setName("Entries are")
      .setDesc("Its rows; or its columns, for a table whose names are along the top (each column after the first is an entry, named Name or the first header, its cells named by the first cell of their row).")
      .addDropdown((d) =>
        d
          .addOptions({ rows: "Its rows", columns: "Its columns (read sideways)" })
          .setValue(ref!.flip ? "columns" : "rows")
          .onChange((v) => {
            set({ ...ref!, flip: v === "columns" || undefined, column: undefined });
            ed.changed("all");
            void draw();
          }),
      );
    if (!column) return;
    new Setting(box)
      .setName(column.name)
      .setDesc(column.desc)
      .addDropdown((d) => {
        d.addOption("", "Pick a column");
        for (const h of t.headers) d.addOption(h, h);
        if (ref!.column && !t.headers.includes(ref!.column)) d.addOption(ref!.column, `${ref!.column} (missing)`);
        d.setValue(ref!.column ?? "").onChange((v) => {
          set({ ...ref!, column: v || undefined });
          ed.changed("all");
        });
      });
  };
  void draw();
}

/** Which of a note's tables a reference names (as findTable does). */
function tableIndex(tables: NoteTable[], ref: TableRef): number {
  const name = ref.heading?.trim().toLowerCase();
  const i = name ? tables.findIndex((t) => t.heading?.trim().toLowerCase() === name) : -1;
  return i >= 0 ? i : Math.min(tables.length, Math.max(1, ref.table ?? 1)) - 1;
}

/** The name a dragged Data field is written as: inside a list's entries, the entry's own field ("items[].name" → "name"). */
function droppedName(path: string): string {
  return path.replace(/^.*\[\]\./, "").replace(/\[\]/g, "");
}

/**
 * A field of the Data list dropped on a text box is written where the cursor is (or replaces an
 * empty box): its name, or `{name}` in a text with {expressions}. `set` gets the new text.
 */
export function acceptData(ed: LayoutEditor, input: HTMLInputElement | HTMLTextAreaElement, template: boolean, set: (v: string) => void) {
  const carried = () => {
    const d = ed.dragging;
    return d && "make" in d && d.data !== undefined ? d.data : null;
  };
  input.addEventListener("dragover", (ev) => {
    if (carried() === null) return;
    ev.preventDefault();
    input.addClass("phle-drop-text");
  });
  input.addEventListener("dragleave", () => input.removeClass("phle-drop-text"));
  input.addEventListener("drop", (ev) => {
    const path = carried();
    input.removeClass("phle-drop-text");
    if (path === null) return;
    ev.preventDefault();
    ev.stopPropagation();
    ed.dragging = null;
    const name = droppedName(path) || "here";
    const text = template ? `{${name}}` : name;
    // Where the cursor is when the box is being typed in, else at its end.
    const focused = input.ownerDocument.activeElement === input;
    const at = focused ? (input.selectionStart ?? input.value.length) : input.value.length;
    const end = focused ? (input.selectionEnd ?? at) : at;
    input.value = input.value.trim() ? input.value.slice(0, at) + text + input.value.slice(end) : text;
    set(input.value);
  });
}

export function toggleField(ed: LayoutEditor, el: HTMLElement, name: string, desc: string, get: () => boolean, set: (v: boolean) => void) {
  return new Setting(el)
    .setName(name)
    .setDesc(desc)
    .addToggle((t) =>
      t.setValue(get()).onChange((v) => {
        set(v);
        ed.changed("tree");
      }),
    );
}

export function codeField(ed: LayoutEditor, el: HTMLElement, name: string, desc: string, get: () => string | undefined, set: (v: string) => void, rows = 8) {
  new Setting(el).setName(name).setDesc(desc).setClass("phle-code-setting");
  codeArea(el, { value: get() ?? "", rows, cls: "phle-code" }, (v) => {
    set(v);
    ed.changed("tree");
  });
}

/** Bold, italic, underline, strikethrough, size, color and alignment (of a text, field, button, table column or header). */
export function formatBar(ed: LayoutEditor, el: HTMLElement, holder: { format?: TextFormat }, name = "Format") {
  const setting = new Setting(el).setName(name).setClass("phle-format-setting");
  const bar = setting.controlEl.createDiv({ cls: "phle-format" });
  const f = (): TextFormat => (holder.format ??= {});
  const tidy = () => {
    const x = holder.format;
    if (x) for (const k of Object.keys(x) as (keyof TextFormat)[]) if (!x[k]) delete x[k];
    if (x && !Object.keys(x).length) holder.format = undefined;
    ed.changed("tree");
    draw();
  };
  const draw = () => {
    bar.empty();
    const flag = (k: "bold" | "italic" | "underline" | "strike", icon: string, tip: string) => {
      const b = bar.createEl("button", { cls: "phle-format-btn" + (holder.format?.[k] ? " is-active" : ""), attr: { "aria-label": tip } });
      setIcon(b, icon);
      b.onclick = () => {
        f()[k] = !holder.format?.[k];
        tidy();
      };
    };
    flag("bold", "bold", "Bold");
    flag("italic", "italic", "Italic");
    flag("underline", "underline", "Underline");
    flag("strike", "strikethrough", "Strikethrough");
    for (const [a, icon] of [["left", "align-left"], ["center", "align-center"], ["right", "align-right"]] as const) {
      const b = bar.createEl("button", { cls: "phle-format-btn" + (holder.format?.align === a ? " is-active" : ""), attr: { "aria-label": `Align ${a}` } });
      setIcon(b, icon);
      b.onclick = () => {
        f().align = holder.format?.align === a ? undefined : a;
        tidy();
      };
    }
    const size = bar.createEl("select", { cls: "dropdown phle-format-size", attr: { "aria-label": "Font size" } });
    const sizes: [string, string][] = [["", "Size"], ["0.75em", "Tiny"], ["0.85em", "Small"], ["1.15em", "Large"], ["1.4em", "Larger"], ["1.8em", "Huge"], ["2.4em", "Giant"]];
    const cur = holder.format?.size ?? "";
    if (cur && !sizes.some(([v]) => v === cur)) sizes.push([cur, cur]);
    for (const [v, n] of sizes) size.createEl("option", { value: v, text: n });
    size.value = cur;
    size.onchange = () => {
      f().size = size.value || undefined;
      tidy();
    };
    const color = bar.createEl("input", { cls: "phle-format-color", attr: { type: "color", "aria-label": "Color" } });
    color.value = /^#[0-9a-f]{6}$/i.test(holder.format?.color ?? "") ? holder.format!.color! : "#000000";
    if (!holder.format?.color) color.addClass("is-unset");
    color.onchange = () => {
      f().color = color.value;
      tidy();
    };
    const clear = bar.createEl("button", { cls: "phle-format-btn", attr: { "aria-label": "Clear the format" } });
    setIcon(clear, "eraser");
    clear.onclick = () => {
      holder.format = undefined;
      tidy();
    };
  };
  draw();
}

/**
 * Always visible, or toggleable by the DM: then a switch of the DM view (Session), and phones get
 * it only while it is on. A part's switch can also have the DM pick notes (open merchants, stashes…).
 */
export function visibilityField(ed: LayoutEditor, el: HTMLElement, owner: { dmSwitch?: DmSwitch }) {
  const box = el.createDiv({ cls: "phle-visibility" });
  const draw = () => {
    box.empty();
    const sw = owner.dmSwitch;
    new Setting(box)
      .setName("Visibility")
      .setDesc(sw?.choices || sw?.choicesFrom ? "A list in the DM view (Session). Always sent to phones. Scripts read what the DM picked as hub.values[key]." : sw ? "A switch in the DM view (Session): phones get this only while it is on. Scripts read it as hub.values[key]." : "Shown whenever its Show when allows.")
      .addDropdown((d) =>
        d
          .addOptions({ always: "Always visible", dm: "Toggleable by the DM", choice: "Always visible, the DM picks a value" })
          .setValue(sw?.choices || sw?.choicesFrom ? "choice" : sw ? "dm" : "always")
          .onChange((v) => {
            const key = sw?.key || newSwitchKey(ed.parts, (owner as { name?: string; label?: string }).name ?? (owner as { label?: string }).label);
            owner.dmSwitch = v === "always" ? undefined : { ...sw, key, choices: v === "choice" ? (sw?.choices ?? ["First", "Second"]) : undefined, choicesFrom: v === "choice" ? sw?.choicesFrom : undefined };
            ed.changed("tree");
            draw();
          }),
      );
    if (!sw) return;
    textField(ed, box, "Switch key", "What scripts read: hub.values[key]. Parts and elements with the same key share one switch.", () => sw.key, (v) => (sw.key = v.trim()));
    textField(ed, box, "Label in the DM view", "Empty: its name.", () => sw.label, (v) => (sw.label = v.trim() || undefined));
    textField(ed, box, "Description", "", () => sw.desc, (v) => (sw.desc = v.trim() || undefined));
    buttonsField(ed, box, "Buttons", () => sw.buttons, (b) => (sw.buttons = b));
    if (sw.choices || sw.choicesFrom) {
      new Setting(box)
        .setName("Choices")
        .setDesc("What the DM picks from. The first one counts until they pick.")
        .addDropdown((d) =>
          d
            .addOptions({ typed: "Typed here", table: "A column of a table" })
            .setValue(sw.choicesFrom ? "table" : "typed")
            .onChange((v) => {
              if (v === "table") sw.choicesFrom = { note: "" };
              else {
                delete sw.choicesFrom;
                sw.choices = sw.choices?.length ? sw.choices : ["First", "Second"];
              }
              ed.changed("tree");
              draw();
            }),
        );
      if (sw.choicesFrom) {
        // (kept with the choices typed before, in case the table goes)
        tableField(ed, box, () => sw.choicesFrom, (r) => (sw.choicesFrom = r), { name: "Column", desc: "Each cell of this column is a choice (empty ones and repeats left out). The list follows the note." });
        return;
      }
      const split = (v: string) => v.split(",").map((x) => x.trim()).filter(Boolean);
      // (emptied while typing: the last list stays)
      textField(ed, box, "Typed choices", "Comma-separated.", () => sw.choices?.join(", "), (v) => (sw.choices = split(v).length ? split(v) : sw.choices));
      return;
    }
    new Setting(box)
      .setName("DM also picks notes")
      .setDesc("Under the switch, the DM picks notes (e.g. the open merchants). Scripts read the list of paths as hub.values[notes key].")
      .addToggle((t) =>
        t.setValue(!!sw.notes).onChange((v) => {
          sw.notes = v ? { key: `${sw.key}Notes`, label: "Open notes" } : undefined;
          ed.changed("tree");
          draw();
        }),
      );
    const n = sw.notes;
    if (!n) return;
    textField(ed, box, "Notes key", "hub.values[key] is the list of picked note paths.", () => n.key, (v) => (n.key = v.trim()));
    textField(ed, box, "Notes label", "", () => n.label, (v) => (n.label = v.trim() || undefined));
    textField(ed, box, "Notes with a block", "Only notes holding a code block of this language (empty: any note).", () => n.block, (v) => (n.block = v.trim() || undefined), "merchant");
    textField(ed, box, "In folder", "Only notes of this folder (empty: the whole vault).", () => n.folder, (v) => (n.folder = v.trim() || undefined));
    buttonsField(ed, box, "Buttons on each note", () => n.buttons, (b) => (n.buttons = b));
  };
  draw();
}

/** Buttons next to a switch, each running an action as the DM: one per line, icon | tooltip | action | args as JSON. */
function buttonsField(ed: LayoutEditor, el: HTMLElement, name: string, get: () => SwitchButton[] | undefined, set: (b: SwitchButton[] | undefined) => void) {
  new Setting(el)
    .setName(name)
    .setDesc("Each runs an action as the DM. One per line: icon | tooltip | action | args as JSON (optional), e.g. refresh-cw | Restock | restock. On a note, the action also gets { note }.")
    .addTextArea((x) => {
      x.setValue((get() ?? []).map((b) => [b.icon, b.tip, b.action, b.args ? JSON.stringify(b.args) : ""].join(" | ").replace(/ \| $/, "")).join("\n")).onChange((v) => {
        const out: SwitchButton[] = [];
        let bad = false;
        for (const line of v.split("\n").map((l) => l.trim()).filter(Boolean)) {
          const [icon, tip, action, ...rest] = line.split("|").map((p) => p.trim());
          let args: Record<string, unknown> | undefined;
          try {
            args = rest.join("|").trim() ? (JSON.parse(rest.join("|")) as Record<string, unknown>) : undefined;
          } catch {
            bad = true;
          }
          if (action) out.push({ icon: icon ?? "", tip: tip ?? action, action, ...(args ? { args } : {}) });
        }
        x.inputEl.toggleClass("player-hub-invalid", bad);
        set(out.length ? out : undefined);
        ed.changed("none");
      });
      x.inputEl.rows = 2;
    });
}

export function numberField(ed: LayoutEditor, el: HTMLElement, name: string, desc: string, get: () => number | undefined, set: (v: number | undefined) => void) {
  new Setting(el)
    .setName(name)
    .setDesc(desc)
    .addText((x) => {
      x.inputEl.type = "number";
      x.setValue(get() ? String(get()) : "").onChange((v) => {
        const n = parseInt(v, 10);
        set(n > 0 ? n : undefined);
        ed.changed("none");
      });
    });
}
