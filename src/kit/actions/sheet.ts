/**
 * Action "sheet": keeps the character sheet fields computed from equipped items up to date
 * (equipment mappings of the "config" library). Runs by itself when a character note, or the note of
 * an item they have equipped, changes;
 * call it to update every character ({}), or to see what one would get: { preview: path }.
 */
import { applySheet, itemNoteChanged, preview } from "../lib/equip";
import { isCharacter } from "../lib/game";

export async function run(args: { preview?: string }) {
  if (args.preview) return preview(args.preview);
  for (const c of hub.players()) await applySheet(c.path);
  return { message: "Character sheets updated." };
}

export async function onModify(path: string) {
  if (isCharacter(path)) await applySheet(path);
  await itemNoteChanged(path);
}
