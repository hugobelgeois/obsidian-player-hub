<script lang="ts">
  import type { SheetAction } from "./types";
  import { getItemNote, type ItemView } from "./api";
  import HtmlPage from "./HtmlPage.svelte";

  let {
    item,
    actions,
    maxQty,
    subtitle,
    onClose,
  }: { item: ItemView; actions: SheetAction[]; maxQty: number; subtitle?: string; onClose: () => void } = $props();

  let qty = $state(1);
  let busy = $state(false);
  /** The item's own sheet (its statblock or note), loaded when the sheet opens. */
  let note = $state<{ html: string; css: string } | null>(null);
  let noteError = $state(false);

  $effect(() => {
    if (!item.hasNote) return;
    let gone = false;
    getItemNote(item.key)
      .then((r) => {
        if (gone) return;
        if (r.html) note = { html: r.html, css: r.css ?? "" };
        else noteError = true;
      })
      .catch(() => !gone && (noteError = true));
    return () => (gone = true);
  });

  async function run(a: SheetAction) {
    busy = true;
    try {
      await a.run(Math.max(1, Math.min(maxQty, qty)));
      onClose();
    } finally {
      busy = false;
    }
  }

  const showQty = $derived(maxQty > 1 && actions.some((a) => a.withQty));
</script>

<div class="ph-sheet-bg" onclick={onClose} role="presentation">
  <div class="ph-sheet" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1" onkeydown={() => {}}>
    <div class="ph-row">
      <h2>{item.name}</h2>
      <span class="ph-spacer"></span>
      <button class="ph-btn ghost" onclick={onClose} aria-label="Close">✕</button>
    </div>
    {#if subtitle}<div class="ph-muted">{subtitle}</div>{/if}

    {#if item.hasNote && !noteError}
      <div class="ph-item-sheet">
        {#if note === null}<p class="ph-muted">Loading…</p>{:else}<HtmlPage html={note.html} css={note.css} />{/if}
      </div>
      <div class="ph-muted">Quantity: {item.qty}{item.value ? ` · Value: ${item.value}` : ""}</div>
    {:else}
    <dl class="ph-details">
      <dt>Quantity</dt>
      <dd>{item.qty}</dd>
      {#if item.category}<dt>Category</dt><dd>{item.category}</dd>{/if}
      {#if item.rarity}<dt>Rarity</dt><dd>{item.rarity}</dd>{/if}
      {#if item.value}<dt>Value</dt><dd>{item.value}</dd>{/if}
      {#each Object.entries(item.details) as [k, v]}
        <dt>{k}</dt>
        <dd>{v}</dd>
      {/each}
    </dl>
    {/if}

    {#if showQty}
      <label class="ph-field">
        Quantity (max {maxQty})
        <div class="ph-row">
          <button class="ph-btn" onclick={() => (qty = Math.max(1, qty - 1))}>−</button>
          <input type="number" min="1" max={maxQty} bind:value={qty} style="flex:1;text-align:center" />
          <button class="ph-btn" onclick={() => (qty = Math.min(maxQty, qty + 1))}>+</button>
          <button class="ph-btn" onclick={() => (qty = maxQty)}>All</button>
        </div>
      </label>
    {/if}

    {#if actions.length}
      <div class="ph-actions">
        {#each actions as a}
          <button class="ph-btn" class:cta={a.cta} disabled={busy} onclick={() => run(a)}>{a.label}</button>
        {/each}
      </div>
    {/if}
  </div>
</div>
