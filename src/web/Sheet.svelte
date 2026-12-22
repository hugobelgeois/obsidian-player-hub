<script lang="ts">
  import { untrack } from "svelte";
  import HtmlPage from "./HtmlPage.svelte";
  import type { SheetOptions, SheetValues, SheetAction, SheetIcon, SheetItem } from "./types";

  let { opts, onClose }: { opts: SheetOptions; onClose: () => void } = $props();

  // A sheet's options are fixed once it is open.
  const inputs = untrack(() => opts.inputs ?? []);
  let values = $state<SheetValues>(Object.fromEntries(inputs.map((i) => [i.key, i.value ?? (i.type === "text" ? "" : null)])));
  let busy = $state(false);
  /** The loaded page (a note, a statblock...), or false when it could not be loaded. */
  let page = $state<{ html: string; css: string } | null | false>(null);

  $effect(() => {
    if (!opts.page) return;
    let gone = false;
    Promise.resolve(opts.page())
      .then((r) => {
        if (!gone) page = r?.html ? { html: r.html, css: r.css ?? "" } : false;
      })
      .catch(() => !gone && (page = false));
    return () => (gone = true);
  });

  const fields = $derived((opts.fields ?? []).filter(([, v]) => v !== undefined && v !== null && v !== ""));

  /** The values with numbers kept within their bounds. */
  function current(): SheetValues {
    const out: SheetValues = { ...values };
    for (const i of inputs) {
      if (i.type === "text") continue;
      let n = Number(out[i.key] ?? 0) || 0;
      if (i.min !== undefined) n = Math.max(i.min, n);
      if (i.max !== undefined) n = Math.min(i.max, n);
      out[i.key] = n;
    }
    return out;
  }

  const step = (key: string, by: number) => {
    const i = inputs.find((x) => x.key === key)!;
    let n = (Number(values[key]) || 0) + by;
    if (i.min !== undefined) n = Math.max(i.min, n);
    if (i.max !== undefined) n = Math.min(i.max, n);
    values[key] = n;
  };

  const ready = (a: SheetAction) => !a.ready || a.ready(current());

  async function run(a: SheetAction | SheetItem | SheetIcon) {
    if (!a.run) return;
    busy = true;
    try {
      await a.run(current());
      onClose();
    } catch {
      /* the error was shown as a toast; the sheet stays open */
    } finally {
      busy = false;
    }
  }
</script>

<div class="ph-sheet-bg" onclick={onClose} role="presentation">
  <div class="ph-sheet" onclick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" tabindex="-1" onkeydown={() => {}}>
    <div class="ph-row">
      <h2>{opts.title}</h2>
      {#each opts.icons ?? [] as i}
        <button class="ph-btn ph-sheet-icon" disabled={busy} onclick={() => run(i)} aria-label={i.badge ? `${i.label} (${i.badge})` : i.label} title={i.label}>
          {@html i.icon}{#if i.badge}<span>{i.badge}</span>{/if}
        </button>
      {/each}
      <span class="ph-spacer"></span>
      <button class="ph-btn ghost" onclick={onClose} aria-label="Close">✕</button>
    </div>
    {#if opts.text}<div class="ph-muted ph-sheet-text">{opts.text}</div>{/if}

    {#if opts.page && page !== false}
      <div class="ph-sheet-page">
        {#if page === null}<p class="ph-muted">Loading…</p>{:else}<HtmlPage html={page.html} css={page.css} />{/if}
      </div>
    {/if}
    {#if opts.page && page !== false && opts.pageFields}
      {@const brief = fields.filter(([k]) => opts.pageFields!.includes(k))}
      {#if brief.length}<div class="ph-muted">{brief.map(([k, v]) => `${k}: ${v}`).join(" · ")}</div>{/if}
    {:else if fields.length}
      <dl class="ph-details">
        {#each fields as [k, v]}
          <dt>{k}</dt>
          <dd>{v}</dd>
        {/each}
      </dl>
    {/if}

    {#if opts.list?.length}
      <div class="ph-sheet-list">
        {#each opts.list as i, n}
          {#if i.group && i.group !== opts.list[n - 1]?.group}<h3>{i.group}</h3>{/if}
          <svelte:element this={i.run ? "button" : "div"} class="ph-sheet-item" class:dim={i.dim} class:indent={i.indent} disabled={i.run ? busy : undefined} onclick={i.run ? () => run(i) : undefined} role={i.run ? "button" : undefined}>
            <strong>{i.label}</strong>
            {#if i.text}<span>{i.text}</span>{/if}
          </svelte:element>
        {/each}
      </div>
    {/if}

    {#if inputs.length}
      <div class="ph-row" style="flex-wrap:wrap">
        {#each inputs as i (i.key)}
          <label class="ph-field" style={i.stepper ? "flex:1 1 100%" : "flex:1;min-width:80px"}>
            {i.label ?? i.key}
            {#if i.type === "text"}
              <input type="text" bind:value={values[i.key]} />
            {:else if i.stepper}
              <div class="ph-row">
                <button class="ph-btn" onclick={() => step(i.key, -1)}>−</button>
                <input type="number" min={i.min} max={i.max} inputmode="numeric" bind:value={values[i.key]} style="flex:1;text-align:center" />
                <button class="ph-btn" onclick={() => step(i.key, 1)}>+</button>
                {#if i.max !== undefined}<button class="ph-btn" onclick={() => (values[i.key] = i.max!)}>All</button>{/if}
              </div>
            {:else}
              <input type="number" min={i.min} max={i.max} inputmode="numeric" bind:value={values[i.key]} />
            {/if}
          </label>
        {/each}
      </div>
    {/if}

    {#if opts.actions?.length}
      <div class="ph-actions">
        {#each opts.actions as a}
          <button class="ph-btn" class:cta={a.cta} disabled={busy || !ready(a)} onclick={() => run(a)}>{a.label}</button>
        {/each}
      </div>
    {/if}
    {#each opts.notes ?? [] as n}
      {#if n}<p class="ph-muted">{n}</p>{/if}
    {/each}
  </div>
</div>
