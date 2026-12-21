/** Dice expressions in text ("1d8+5", "(1d6) +3", "2d6 + 1d4") and rolling them. */

export interface DiceMatch {
  start: number;
  end: number;
  /** Normalized formula, e.g. "1d6+3". */
  formula: string;
}

const TERM = String.raw`\d*[dD]\d+`;
const SIGN = String.raw`\s*[+\-−]\s*`;
const CHAIN = String.raw`${TERM}(?:${SIGN}(?:${TERM}|\d+)(?!\w|[.,]\d))*`;
// Optional parentheses around the dice, then flat modifiers written after them: "(1d8) +5".
const DICE = new RegExp(String.raw`(^|[^\w.])(\(\s*)?(${CHAIN})(\s*\))?((?:${SIGN}\d+(?!\w|[.,]\d))*)(?![\w])`, "g");

export function findDice(text: string): DiceMatch[] {
  const out: DiceMatch[] = [];
  for (const m of text.matchAll(DICE)) {
    const [whole, lead, open, dice, close, after] = m;
    const all = whole.slice(lead.length);
    const at = m.index! + lead.length;
    // A lone "(" or ")" belongs to the text, not to the dice.
    const start = at + (open && !close ? open.length : 0);
    let end = at + all.length;
    if (close && !open && !after) end -= close.length;
    const formula = (dice + (open && close ? after : close ? "" : after)).replace(/\s+/g, "").replace(/−/g, "-").toLowerCase();
    out.push({ start, end, formula });
  }
  return out;
}

export interface DieRoll {
  sides: number;
  value: number;
  /** -1 when the die is subtracted. */
  sign: number;
}

export interface RollResult {
  formula: string;
  dice: DieRoll[];
  /** Sum of the flat modifiers. */
  flat: number;
  total: number;
  /** e.g. "[6] + [2] + 5". */
  detail: string;
}

const MAX_DICE = 100;

export function roll(formula: string, rng: () => number = random): RollResult {
  const dice: DieRoll[] = [];
  let flat = 0;
  const parts: string[] = [];
  for (const m of formula.replace(/\s+/g, "").matchAll(/([+-]?)(\d*)(?:d(\d+))?/gi)) {
    if (!m[0]) continue;
    const sign = m[1] === "-" ? -1 : 1;
    const op = parts.length ? (sign < 0 ? " − " : " + ") : sign < 0 ? "−" : "";
    if (m[3]) {
      const n = Math.min(m[2] === "" ? 1 : Number(m[2]), MAX_DICE - dice.length);
      const sides = Math.max(1, Number(m[3]));
      const values: number[] = [];
      for (let i = 0; i < n; i++) {
        const value = 1 + Math.floor(rng() * sides);
        values.push(value);
        dice.push({ sides, value, sign });
      }
      parts.push(op + values.map((v) => `[${v}]`).join(" + "));
    } else if (m[2]) {
      flat += sign * Number(m[2]);
      parts.push(op + m[2]);
    }
  }
  const total = dice.reduce((s, d) => s + d.sign * d.value, 0) + flat;
  return { formula, dice, flat, total, detail: parts.join("") };
}

/** The result of a formula whose dice are known (those missing are rolled). */
export function rollShown(formula: string, faces: number[]): RollResult {
  const left = [...faces];
  const sides = roll(formula, () => 0).dice.map((d) => d.sides);
  return roll(formula, () => {
    const max = sides.shift() ?? 1;
    const face = left.shift();
    // (the middle of the face's range: rounding never moves it to another face)
    return face === undefined ? random() : (Math.min(max, Math.max(1, Math.floor(face))) - 0.5) / max;
  });
}

function random(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] / 2 ** 32;
}

/** The DM's "Tap dice in text" setting, set when the phone learns it. */
export const diceText = { on: true };

/** Wraps dice text found in `root` in tappable `.ph-dice` spans (code and form fields excluded); off with the setting. */
export function markDice(root: HTMLElement) {
  if (!diceText.on) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      const p = n.parentElement;
      if (!p || !/\d*d\d/i.test(n.nodeValue ?? "")) return NodeFilter.FILTER_REJECT;
      if (p.closest(".ph-dice, script, style, textarea, input, select, button, code, pre")) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const text = node.nodeValue ?? "";
    const found = findDice(text);
    if (!found.length) continue;
    const frag = document.createDocumentFragment();
    let pos = 0;
    for (const d of found) {
      frag.append(text.slice(pos, d.start));
      const span = document.createElement("span");
      span.className = "ph-dice";
      span.dataset.dice = d.formula;
      span.textContent = text.slice(d.start, d.end);
      frag.append(span);
      pos = d.end;
    }
    frag.append(text.slice(pos));
    node.replaceWith(frag);
  }
}
