import { parseYaml } from "obsidian";
import { parseLoose } from "./looseYaml";

/** A YAML block read with Obsidian's parser, forgiving what Fantasy Statblocks accepts (see looseYaml.ts); undefined when it can't be read. */
export function parseLooseYaml(text: string): unknown {
  return parseLoose(text, parseYaml);
}
