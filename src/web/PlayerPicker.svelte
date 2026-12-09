<script lang="ts">
  /** Asks which player gets something (an item or coins). */
  let {
    title,
    players,
    onPick,
    onClose,
  }: { title: string; players: { path: string; name: string }[]; onPick: (path: string) => Promise<unknown>; onClose: () => void } = $props();

  let busy = $state(false);

  async function pick(path: string) {
    busy = true;
    try {
      await onPick(path);
      onClose();
    } catch {
      /* the error was shown as a toast */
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
    <div class="ph-actions">
      {#each players as p (p.path)}
        <button class="ph-btn" disabled={busy} onclick={() => pick(p.path)}>{p.name}</button>
      {/each}
    </div>
  </div>
</div>
