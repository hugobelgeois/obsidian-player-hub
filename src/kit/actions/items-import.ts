/**
 * Action "items-import": the DM adds the items of a note to an inventory, bank, stash or merchant
 * block: one line `{ ref: "[[path/to/note#Item]]", qty: 1 }` per named item block (statblock) of the
 * note. Items the block already has are left alone, so a note can be imported again.
 * Args: { block: { lang, note, source }, from? }. Without `from`, a window asks which note.
 */
import { FuzzySuggestModal } from "obsidian";
import { findBlocks } from "../../vault/markdown";
import { parseLooseYaml } from "../../vault/yaml";
import { EQUIPMENT } from "../lib/config";
import { catalog, isCharacter, loadLinks } from "../lib/game";
import { sheetBlock } from "../lib/equip";
import { blockArg, editLines, type BlockRef } from "../lib/block-lines";
import { readMerchant, saveShop, shopStates } from "../lib/shops";
import { entryKey, linkedItem, linkName, normalizeKey, type StackEntry } from "../lib/items";
import { thinStock } from "../lib/trade";
import { done } from "../lib/access";
import { dmCall } from "../lib/ui";

export async function run(args: { block?: BlockRef; from?: string }, player: string | null) {
  if (player !== null) throw hub.error("Only the DM can import items.", 403);
  const block = blockArg(args.block);
  if (!args.from) {
    const notes = hub.notesWith(EQUIPMENT.itemBlock).sort((a, b) => a.localeCompare(b));
    if (!notes.length) throw hub.error(`No note has a ${EQUIPMENT.itemBlock} code block.`);
    new NoteModal(notes, (from) => void dmCall("items-import", { block, from })).open();
    return null;
  }
  const from = args.from;
  const { names, skipped } = await itemNames(from);
  if (!names.length) throw hub.error(`${hub.name(from)} has no named item.`);
  let added: StackEntry[] = [];
  const missingFrom = (lines: StackEntry[]) => {
    const have = new Set(lines.filter((e) => linkedItem(e?.ref) && hub.resolve(e.ref!) === from).map((e) => normalizeKey(linkedItem(e.ref))));
    return names.filter((n) => !have.has(normalizeKey(n))).map((n): StackEntry => ({ ref: `[[${from.replace(/\.md$/i, "")}#${n}]]`, qty: 1 }));
  };
  await editLines(block, (lines) => {
    added = missingFrom(lines);
    return added.length ? [...lines, ...added] : lines;
  });
  // An open shop sells its session stock: it gets them too (the share of their rarity).
  const state = block.lang === "merchant" ? shopStates()[block.note] : undefined;
  if (state && added.length) {
    const has = new Set((state.stock as unknown as StackEntry[]).map(entryKey));
    const cat = await catalog();
    await loadLinks(added);
    const kept = thinStock(await readMerchant(block.note), added.filter((e) => !has.has(entryKey(e))), cat.lookup, Math.random);
    await saveShop(block.note, { ...state, stock: [...state.stock, ...(kept as unknown as Record<string, unknown>[])] });
  }
  const rest = skipped ? ` ${skipped} block(s) without a name, or that can't be read, were left out.` : "";
  if (!added.length) return { message: `Nothing new in ${hub.name(from)}.${rest}` };
  const { message } = await done(player, `imported ${added.length} item(s) from ${hub.name(from)} into ${hub.name(block.note)} (${block.lang})`);
  if (state) hub.refresh();
  return { message: `${message}.${rest}` };
}

/** The items of a note, as links name them (a character's own sheet is not one). */
async function itemNames(path: string): Promise<{ names: string[]; skipped: number }> {
  const text = await hub.read(path);
  const sheet = isCharacter(path) ? sheetBlock(text)?.start : undefined;
  const names = new Map<string, string>();
  let skipped = 0;
  for (const b of findBlocks(text, EQUIPMENT.itemBlock)) {
    if (b.start === sheet) continue;
    let name = "";
    try {
      name = linkName(String((parseLooseYaml(b.body) as { name?: unknown } | null)?.name ?? ""));
    } catch {
      /* not YAML */
    }
    if (!name) skipped++;
    else if (!names.has(normalizeKey(name))) names.set(normalizeKey(name), name);
  }
  return { names: [...names.values()], skipped };
}

/** Picks the note to import. */
class NoteModal extends FuzzySuggestModal<string> {
  constructor(
    private notes: string[],
    private pick: (path: string) => void,
  ) {
    super(hub.app);
    this.setPlaceholder("Import the items of which note?");
  }

  getItems() {
    return this.notes;
  }

  getItemText(path: string) {
    return path.replace(/\.md$/i, "");
  }

  onChooseItem(path: string) {
    this.pick(path);
  }
}
