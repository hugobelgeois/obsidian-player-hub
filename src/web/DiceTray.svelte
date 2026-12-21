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
    shown: number;
    x: number;
    y: number;
    r: number;
    delay: number;
  }

  const FLIGHT = 900;
  const MAX_SHOWN = 12;

  let dice = $state<Die[]>([]);
  let result = $state<RollResult | null>(null);
  let fading = $state(false);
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
    const shown = r.dice.slice(0, MAX_SHOWN);
    dice = shown.map((d, i) => ({
      id: ++seq,
      sides: d.sides,
      value: d.value,
      shown: 1 + Math.floor(Math.random() * d.sides),
      x: 12 + Math.random() * 70,
      y: 30 + Math.random() * 35,
      r: (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540),
      delay: i * 60,
    }));
    // Faces tumble while the dice fly, then show the rolled values.
    const spin = window.setInterval(() => {
      dice = dice.map((d) => ({ ...d, shown: 1 + Math.floor(Math.random() * d.sides) }));
    }, 70);
    timers.push(spin);
    const land = FLIGHT + shown.length * 60;
    timers.push(
      window.setTimeout(() => {
        window.clearInterval(spin);
        dice = dice.map((d) => ({ ...d, shown: d.value }));
        result = r;
        navigator.vibrate?.(30);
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
      <div class="ph-die {shape(d.sides)}" style="--x:{d.x}vw; --y:{d.y}vh; --r:{d.r}deg; animation-delay:{d.delay}ms">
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
      {#if result.dice.length > MAX_SHOWN}<span class="ph-muted">({result.dice.length} dice)</span>{/if}
    </span>
  </button>
{/if}
