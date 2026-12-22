/** Dice expressions in text ("1d8+5", "(1d6) +3", "2d6 + 1d4", "2d20kh1", "4d6dl1", "3d6!", "5d6odd", "2d6avg") and rolling them. */

export interface DiceMatch {
  start: number;
  end: number;
  /** Normalized formula, e.g. "1d6+3". */
  formula: string;
}

const TERM = String.raw`\d*[dD]\d+!?(?:[kKdD][hHlL]\d+)?(?:[oO][dD][dD]|[eE][vV][eE][nN]|[aA][vV][gG])?`;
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
  /** Not counted: "2d20kh1" keeps the highest, the other is dropped. */
  dropped?: boolean;
  /** Exploding dice ("3d6!"): 0 for the dice thrown first, 1 for those their highest faces added, and so on. */
  wave?: number;
  /** Showed its highest face in an exploding group: it added a die. */
  exploded?: boolean;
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

/**
 * Rolls a formula: dice groups and flat numbers added or subtracted. A group is `NdS`, then optionally:
 * `!` (exploding: a die showing its highest face adds a die), `khK`/`klK` (keep the K highest/lowest),
 * `dhK`/`dlK` (drop the K highest/lowest), and `odd`/`even` (the group counts its odd/even dice) or
 * `avg` (the group is worth its average, rounded down, and rolls nothing).
 * Dice not counted get `dropped` and show in parentheses.
 */
export function roll(formula: string, rng: (sides: number) => number = random): RollResult {
  const dice: DieRoll[] = [];
  let flat = 0;
  let total = 0;
  const parts: string[] = [];
  const re = /([+-]?)(\d*)(?:d(\d+)(!)?(?:([kd])([hl])(\d+))?(odd|even|avg)?)?/gi;
  for (const m of formula.replace(/\s+/g, "").matchAll(re)) {
    if (!m[0]) continue;
    const sign = m[1] === "-" ? -1 : 1;
    const op = parts.length ? (sign < 0 ? " − " : " + ") : sign < 0 ? "−" : "";
    if (m[3]) {
      const n = Math.min(m[2] === "" ? 1 : Number(m[2]), MAX_DICE - dice.length);
      const sides = Math.max(1, Number(m[3]));
      const count = m[8]?.toLowerCase();
      if (count === "avg") {
        const value = Math.floor((n * (sides + 1)) / 2);
        flat += sign * value;
        total += sign * value;
        parts.push(`${op}${value}`);
        continue;
      }
      const group: DieRoll[] = [];
      const one = (wave = 0) => group.push({ sides, value: 1 + Math.floor(rng(sides) * sides), sign, ...(m[4] ? { wave } : {}) });
      for (let i = 0; i < n; i++) one();
      // Exploding: each highest face adds a die, a wave later (never past MAX_DICE).
      if (m[4] && sides > 1)
        for (let i = 0; i < group.length && dice.length + group.length < MAX_DICE; i++)
          if (group[i].value === sides) {
            group[i].exploded = true;
            one((group[i].wave ?? 0) + 1);
          }
      // Keep (k) or drop (d) the highest (h) or lowest (l) few: the others are dropped (shown in parentheses).
      if (m[5]) {
        const k = Math.min(group.length, Number(m[7]));
        const high = m[6].toLowerCase() === "h";
        const order = group.map((d, i) => i).sort((a, b) => (high ? group[b].value - group[a].value : group[a].value - group[b].value) || a - b);
        const drop = m[5].toLowerCase() === "k" ? order.slice(k) : order.slice(0, k);
        for (const i of drop) group[i].dropped = true;
      }
      dice.push(...group);
      const kept = group.filter((d) => !d.dropped);
      const shown = group.map((d) => (d.dropped ? `(${d.value})` : `[${d.value}]`)).join(m[5] || count ? " " : " + ");
      if (count) {
        const value = kept.filter((d) => d.value % 2 === (count === "odd" ? 1 : 0)).length;
        total += sign * value;
        parts.push(`${op}${shown} → ${value} ${count}`);
      } else {
        total += sign * kept.reduce((s, d) => s + d.value, 0);
        parts.push(op + shown);
      }
    } else if (m[2]) {
      flat += sign * Number(m[2]);
      total += sign * Number(m[2]);
      parts.push(op + m[2]);
    }
  }
  return { formula, dice, flat, total, detail: parts.join("") };
}

/** The result of a formula whose dice are known (those missing are rolled). */
export function rollShown(formula: string, faces: number[]): RollResult {
  const left = [...faces];
  return roll(formula, (sides) => {
    const face = left.shift();
    // (the middle of the face's range: rounding never moves it to another face)
    return face === undefined ? random() : (Math.min(sides, Math.max(1, Math.floor(face))) - 0.5) / sides;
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
