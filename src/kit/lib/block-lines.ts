/**
 * Changing the item lines of a code block of a note (inventory, bank, stash or merchant) from what
 * is drawn in its place. Only the list of lines is written again: the block's other fields stay as
 * they are.
 */
import { parseYaml } from "obsidian";
import { findBlocks, replaceBlockBody } from "../../vault/markdown";
import { orderEntry, toEntry, writeYaml } from "./blocks";
import type { StackEntry } from "./items";
import { setTopLevelKeys } from "./sheet";

/** A drawn block: its language, its note and its text. */
export interface BlockRef {
  lang: string;
  note: string;
  source: string;
}

/** The field holding the lines, by block language. */
const LISTS: Record<string, string> = { inventory: "items", bank: "items", stash: "items", merchant: "stock" };

/** The action's block argument, checked. */
export function blockArg(b: BlockRef | undefined): BlockRef {
  if (!b?.note || typeof b.source !== "string" || !LISTS[String(b.lang).toLowerCase()]) throw hub.error("This works on inventory, bank, stash and merchant code blocks in notes.");
  return { ...b, lang: b.lang.toLowerCase() };
}

function linesOf(lang: string, body: string): StackEntry[] {
  let raw: unknown;
  try {
    raw = (body.trim() && parseYaml(body)) || {};
  } catch (e) {
    throw hub.error(`Invalid YAML in the ${lang} block: ${(e as Error).message}`);
  }
  const list = (raw as Record<string, unknown>)[LISTS[lang]];
  if (!Array.isArray(list)) return [];
  // (a merchant's quantities may be dice: its lines stay as written)
  return lang === "merchant" ? (list as StackEntry[]) : list.map(toEntry).filter((e): e is StackEntry => !!e);
}

const same = (a: string, b: string) => a.replace(/\r/g, "").trim() === b.replace(/\r/g, "").trim();

/** Rewrites the block's lines in its note (`fn` returns the new ones; it may throw to change nothing). */
export async function editLines(b: BlockRef, fn: (lines: StackEntry[]) => StackEntry[]): Promise<void> {
  await hub.process(b.note, (text) => {
    const found = findBlocks(text, b.lang).filter((x) => same(x.body, b.source));
    if (!found.length) throw hub.error("The block changed, please retry.", 409);
    if (found.length > 1) throw hub.error(`This note has ${found.length} identical ${b.lang} blocks: change one of them first.`);
    const [block] = found;
    const old = linesOf(b.lang, block.body);
    const lines = fn(old);
    if (lines === old) return text;
    const body = setTopLevelKeys(block.body, { [LISTS[b.lang]]: lines }, (key, v) => writeYaml({ [key]: (v as StackEntry[]).map(orderEntry) }).trimEnd());
    // A block written in a way this can't change (e.g. all on one line) is left alone.
    if (linesOf(b.lang, body).length !== lines.length) throw hub.error(`Can't change this ${b.lang} block: write its ${LISTS[b.lang]} as a list, one per line.`);
    return replaceBlockBody(text, block, body);
  });
}
