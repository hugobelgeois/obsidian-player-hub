<script lang="ts" module>
  import { roll, rollShown, type RollResult } from "./dice";

  type Listener = (r: RollResult) => void;
  const listeners = new Set<Listener>();

  /** Rolls a formula and throws the dice on screen (see the tray in App.svelte). `faces`: the dice were already rolled (by an action), show these. */
  export function throwDice(formula: string, faces?: number[]): RollResult {
    const r = faces?.length ? rollShown(formula, faces) : roll(formula);
    for (const l of listeners) l(r);
    return r;
  }
</script>

<script lang="ts">
  import { onMount } from "svelte";

  interface Die {
    id: number;
    sides: number;
    value: number;
    /** Not counted (kept dice: "2d20kh1"): faded once landed. */
    dropped: boolean;
    /** Exploding dice: thrown once the wave before has landed. */
    wave: number;
    /** Showed its highest face and adds a die: lit once landed. */
    exploded: boolean;
    landed: boolean;
    shown: number;
    x: number;
    y: number;
    r: number;
    delay: number;
  }

  const FLIGHT = 900;
  /** Exploding dice: how long the lit dice show before the dice they add are thrown. */
  const LIT = 700;
  const MAX_SHOWN = 12;

  let dice = $state<Die[]>([]);
  let result = $state<RollResult | null>(null);
  let fading = $state(false);
  /** Dice rolled but not drawn (too many). */
  let hidden = $state(0);
  let seq = 0;
  let timers: number[] = [];

  function clear() {
    timers.forEach((t) => window.clearTimeout(t));
    timers.forEach((t) => window.clearInterval(t));
    timers = [];
  }

  function start(r: RollResult) {
    clear();
    result = null;
    fading = false;
    // At most MAX_SHOWN dice per wave (exploding dice come in waves); those that exploded first, so each lit die is seen.
    const waves = new Map<number, typeof r.dice>();
    for (const d of r.dice) waves.set(d.wave ?? 0, [...(waves.get(d.wave ?? 0) ?? []), d]);
    const shown = [...waves.values()].flatMap((w) => [...w.filter((d) => d.exploded), ...w.filter((d) => !d.exploded)].slice(0, MAX_SHOWN));
    hidden = r.dice.length - shown.length;
    const all: Die[] = shown.map((d) => ({
      id: ++seq,
      sides: d.sides,
      value: d.value,
      dropped: !!d.dropped,
      wave: d.wave ?? 0,
      exploded: !!d.exploded,
      landed: false,
      shown: 1 + Math.floor(Math.random() * d.sides),
      x: 12 + Math.random() * 70,
      y: 30 + Math.random() * 35,
      r: (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540),
      delay: 0,
    }));
    dice = [];
    // Faces tumble while the dice fly, then show the rolled values.
    const spin = window.setInterval(() => {
      dice = dice.map((d) => (d.landed ? d : { ...d, shown: 1 + Math.floor(Math.random() * d.sides) }));
    }, 70);
    timers.push(spin);
    // Wave by wave (exploding dice): a wave lands, its highest faces light up, then the dice they add are thrown.
    const last = Math.max(0, ...all.map((d) => d.wave));
    let at = 0;
    for (let w = 0; w <= last; w++) {
      const wave = all.filter((d) => d.wave === w).map((d, i) => ({ ...d, delay: i * 60 }));
      const thrown = at;
      timers.push(window.setTimeout(() => (dice = [...dice, ...wave]), thrown));
      at = thrown + FLIGHT + wave.length * 60;
      timers.push(
        window.setTimeout(() => {
          dice = dice.map((d) => (d.wave === w ? { ...d, landed: true, shown: d.value } : d));
          navigator.vibrate?.(30);
        }, at),
      );
      if (w < last) at += LIT;
    }
    const land = at;
    timers.push(
      window.setTimeout(() => {
        window.clearInterval(spin);
        result = r;
      }, land),
    );
    timers.push(window.setTimeout(() => (fading = true), land + 1800));
    timers.push(window.setTimeout(() => (dice = []), land + 2300));
    timers.push(window.setTimeout(() => (result = null), land + 5000));
  }

  function dismiss() {
    clear();
    dice = [];
    result = null;
  }

  onMount(() => {
    listeners.add(start);
    return () => {
      listeners.delete(start);
      clear();
    };
  });

  const shape = (sides: number) => (sides <= 4 ? "d4" : sides <= 6 ? "d6" : sides <= 8 ? "d8" : sides <= 10 ? "d10" : sides <= 12 ? "d12" : "d20");
</script>

{#if dice.length}
  <div class="ph-dice-tray" class:fading aria-hidden="true">
    {#each dice as d (d.id)}
      {#if d.exploded && d.landed}<div class="ph-die-lit" style="--x:{d.x}vw; --y:{d.y}vh"></div>{/if}
      <div class="ph-die {shape(d.sides)}" class:dropped={d.dropped && result} class:max={d.exploded && d.landed} style="--x:{d.x}vw; --y:{d.y}vh; --r:{d.r}deg; animation-delay:{d.delay}ms">
        <span>{d.shown}</span>
      </div>
    {/each}
  </div>
{/if}

{#if result}
  <button class="ph-roll" onclick={dismiss} aria-live="polite">
    <span class="ph-roll-total">{result.total}</span>
    <span class="ph-roll-detail">
      <span class="ph-roll-formula">{result.formula}</span>
      <span>{result.detail}</span>
      {#if hidden}<span class="ph-muted">({result.dice.length} dice)</span>{/if}
    </span>
  </button>
{/if}
