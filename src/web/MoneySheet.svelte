<script lang="ts">
  import type { MoneyTarget } from "./types";

  let {
    title,
    available,
    currencies,
    targets,
    onClose,
  }: { title: string; available: string; currencies: string[]; targets: MoneyTarget[]; onClose: () => void } = $props();

  let amounts = $state<Record<string, number>>({});
  let busy = $state(false);

  const amount = $derived(
    currencies
      .filter((c) => (amounts[c] ?? 0) > 0)
      .map((c) => `${amounts[c]} ${c}`)
      .join(" "),
  );

  async function run(t: MoneyTarget) {
    if (!amount) return;
    busy = true;
    try {
      await t.run(amount);
      onClose();
    } finally {
      busy = false;
    }
  }
</script>

<div class="ph-sheet-bg" onclick={onClose} role="presentation">
  <div class="ph-sheet" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1" onkeydown={() => {}}>
    <div class="ph-row">
      <h2>{title}</h2>
      <span class="ph-spacer"></span>
      <button class="ph-btn ghost" onclick={onClose} aria-label="Close">✕</button>
    </div>
    <div class="ph-muted">Available: {available}</div>
    <div class="ph-row" style="flex-wrap:wrap">
      {#each currencies as c}
        <label class="ph-field" style="flex:1;min-width:80px">
          {c}
          <input type="number" min="0" inputmode="numeric" bind:value={amounts[c]} />
        </label>
      {/each}
    </div>
    <div class="ph-actions">
      {#each targets as t}
        <button class="ph-btn cta" disabled={busy || !amount} onclick={() => run(t)}>{t.label}</button>
      {/each}
    </div>
    {#each targets.filter((t) => t.note) as t}
      <p class="ph-muted">{t.note}</p>
    {/each}
  </div>
</div>
