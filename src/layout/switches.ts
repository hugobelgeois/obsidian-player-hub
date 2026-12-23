/**
 * Session switches come from the layouts: every part or element set "Toggleable by the DM" is a
 * switch of the DM view (its notes picker too), and is sent to phones only while it is on.
 */
import type { SwitchDef } from "../scripts/api";
import { ELEMENT_TYPES, type DmSwitch, type LayoutElement, type LayoutPart, type TabLayout } from "./model";

/** Every switch of these layouts, once per key, in layout order; an element's switch is under the one around it. */
export function layoutSwitches(layouts: (TabLayout | undefined)[]): SwitchDef[] {
  const out: SwitchDef[] = [];
  const seen = new Set<string>();
  /** Adds a switch; returns the key the things inside it are under. */
  const add = (sw: DmSwitch | undefined, name: string, parent: string | undefined): string | undefined => {
    const key = sw?.key?.trim();
    if (!sw || !key) return parent;
    if (isChoice(sw)) {
      // A pick, not a gate: what is inside is not under it. (choices from a table: filled by the hub)
      const table = sw.choicesFrom?.note ? sw.choicesFrom : undefined;
      if (!seen.has(key)) out.push({ key, label: sw.label?.trim() || name, desc: sw.desc, kind: "choice", choices: table ? [] : sw.choices, table, parent, buttons: sw.buttons });
      seen.add(key);
      return parent;
    }
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ key, label: sw.label?.trim() || name, desc: sw.desc, kind: "toggle", parent, buttons: sw.buttons });
      const nk = sw.notes?.key?.trim();
      if (sw.notes && nk && !seen.has(nk)) {
        seen.add(nk);
        out.push({ key: nk, label: sw.notes.label?.trim() || "Open notes", kind: "notes", block: sw.notes.block, folder: sw.notes.folder, parent: key, buttons: sw.notes.buttons });
      }
    }
    return key;
  };
  const walk = (list: LayoutElement[], parent: string | undefined) => {
    for (const e of list) {
      const under = add(e.dmSwitch, e.label?.replace(/\{[^}]*\}/g, "").trim() || ELEMENT_TYPES[e.type].name, parent);
      if (e.children) walk(e.children, under);
    }
  };
  for (const l of layouts) for (const p of l?.parts ?? []) walk(p.elements ?? [], add(p.dmSwitch, p.name || "Part", undefined));
  return out;
}

/** The DM picks one of a list (typed, or a table's column) instead of turning it on or off. */
const isChoice = (sw: DmSwitch) => !!sw.choices?.length || !!sw.choicesFrom?.note;

/** A switch is on: its toggle (values as scripts read them, so a switch under one that is off is off). A choice hides nothing. */
const isOn = (sw: DmSwitch | undefined, values: Record<string, unknown>) => !sw?.key?.trim() || isChoice(sw) || values[sw.key.trim()] === true;

/** The parts as a phone gets them: those (and the elements) whose switch is off are left out. */
export function partsShown(parts: LayoutPart[], values: Record<string, unknown>): LayoutPart[] {
  const prune = (list: LayoutElement[]): LayoutElement[] =>
    list.filter((e) => isOn(e.dmSwitch, values)).map((e) => (e.children ? { ...e, children: prune(e.children) } : e));
  return parts.filter((p) => isOn(p.dmSwitch, values)).map((p) => ({ ...p, elements: prune(p.elements ?? []) }));
}

/** A switch's value when it is off (or under a toggle that is off). */
function offValue(kind: SwitchDef["kind"]): unknown {
  return kind === "toggle" ? false : kind === "notes" ? [] : "";
}

/** The session values as scripts read them: a switch under a toggle that is off reads as off. */
export function sessionValues(switches: SwitchDef[], raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  for (const { s, gates } of gatesOf(switches)) {
    const shown = gates.every((k) => raw[k] === true);
    if (s.kind === "choice") {
      // (a choice taken out of the list: the first one; a list not read yet keeps the pick)
      const picked = String(raw[s.key] ?? "");
      const list = s.choices ?? [];
      out[s.key] = !shown ? "" : !list.length || list.includes(picked) ? picked : list[0];
    } else out[s.key] = shown && raw[s.key] !== undefined ? raw[s.key] : offValue(s.kind);
  }
  return out;
}

/** Each switch with the toggles above it (all must be on for it to count), by switch list: worked out once per list. */
const gatesCache = new WeakMap<SwitchDef[], { s: SwitchDef; gates: string[] }[]>();
function gatesOf(switches: SwitchDef[]): { s: SwitchDef; gates: string[] }[] {
  let plan = gatesCache.get(switches);
  if (plan) return plan;
  const byKey = new Map(switches.map((s) => [s.key, s]));
  plan = switches.map((s) => {
    const gates: string[] = [];
    // (up the parents; a key seen again, or unknown, ends the chain)
    const seen = new Set([s.key]);
    for (let p = s.parent ? byKey.get(s.parent) : undefined; p && !seen.has(p.key); p = p.parent ? byKey.get(p.parent) : undefined) {
      seen.add(p.key);
      if (p.kind === "toggle") gates.push(p.key);
    }
    return { s, gates };
  });
  gatesCache.set(switches, plan);
  return plan;
}
