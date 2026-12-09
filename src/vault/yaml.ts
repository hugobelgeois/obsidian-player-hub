import { parseYaml } from "obsidian";

/**
 * Parses a YAML block, forgiving what other plugins (Fantasy Statblocks) accept:
 * - a lone "-" inside a [flow, list] ("gem: [Simple, -, -, Air]") is the text "-";
 * - a value starting with a wiki link ("desc: [[Conditions]], Feu") is text, not a list.
 * Returns undefined when it can't be read.
 */
export function parseLooseYaml(text: string): unknown {
  try {
    return parseYaml(text);
  } catch {
    let fixed = text.replace(/^(\s*(?:-\s+)?[^\s#:-][^:\n]*:[ \t]+)(\[\[.*?)[ \t]*$/gm, (_, key: string, value: string) => key + JSON.stringify(value));
    for (let prev = ""; prev !== fixed; ) {
      prev = fixed;
      fixed = fixed.replace(/([[,]\s*)-(\s*[,\]])/g, '$1"-"$2');
    }
    if (fixed === text) return undefined;
    try {
      return parseYaml(fixed);
    } catch {
      return undefined;
    }
  }
}
