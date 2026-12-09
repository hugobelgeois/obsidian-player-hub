<script lang="ts">
  import type { ContainerView, ItemView } from "./api";
  import { draggable, type DragOptions } from "./dnd";

  let {
    c,
    unit,
    title,
    onSelect,
    onCoins,
    coinsLabel = "Coins",
    price,
    drop,
    drag,
    hide,
    empty = "Empty",
    tabs = [],
  }: {
    c: ContainerView;
    unit: string;
    title?: string;
    onSelect?: (item: ItemView) => void;
    onCoins?: () => void;
    coinsLabel?: string;
    price?: (item: ItemView) => string | null;
    /** Drop target id of the whole card. */
    drop?: string;
    /** Makes items draggable. */
    drag?: (item: ItemView) => DragOptions<unknown>;
    /** Items not listed (e.g. those shown in equipment slots). */
    hide?: (item: ItemView) => boolean;
    empty?: string;
    /** Category tab names in order; items are filtered by the chosen one. */
    tabs?: string[];
  } = $props();

  const pct = $derived(c.max ? Math.min(100, (c.used / c.max) * 100) : 0);
  const listed = $derived(hide ? c.items.filter((it) => !hide(it)) : c.items);
  /** Tabs holding at least one listed item (none when everything is in one tab). */
  const usedTabs = $derived.by(() => {
    const t = tabs.filter((n) => listed.some((it) => it.tab === n));
    return t.length > 1 ? t : [];
  });
  let tab = $state<string | null>(null);
  const current = $derived(tab !== null && usedTabs.includes(tab) ? tab : null);
  /** PI of the open tab (the whole list on "All"). */
  const tabCapText = $derived.by(() => {
    const v = current === null ? (c.max !== null || c.used ? { used: c.used, all: c.usedAll } : null) : c.tabCap?.[current];
    if (!v) return "";
    return `${v.used}${v.all !== v.used ? ` (${v.all})` : ""} ${unit}`;
  });
  const shown = $derived(current === null ? listed : listed.filter((it) => it.tab === current));
</script>

<div class="ph-container" data-drop={drop}>
  <div class="ph-card">
    {#if title}<div class="ph-section-title">{title}</div>{/if}
    {#if c.purse || onCoins}
      <div class="ph-row">
        <div>
          <div class="ph-muted">Purse</div>
          <div style="font-size:1.15em;font-weight:600">{c.purse}</div>
        </div>
        <span class="ph-spacer"></span>
        {#if onCoins}
          <button class="ph-btn" onclick={onCoins}>{coinsLabel}</button>
        {/if}
      </div>
    {/if}
    {#if c.max !== null}
      <div class="ph-muted" style="margin-top:10px">{c.used}{c.usedAll !== c.used ? ` (${c.usedAll})` : ""} / {c.max} {unit}</div>
      <div class="ph-bar" class:full={c.used > c.max}><div style="width:{pct}%"></div></div>
    {/if}
  </div>

  <div class="ph-card">
    {#if usedTabs.length}
      <div class="ph-tabs">
        <button class:on={current === null} onclick={() => (tab = null)}>All</button>
        {#each usedTabs as n}
          <button class:on={current === n} onclick={() => (tab = n)}>{n}</button>
        {/each}
        {#if tabCapText}<span class="ph-tab-cap">{tabCapText}</span>{/if}
      </div>
    {/if}
    {#if shown.length === 0}
      <p class="ph-empty">{empty}</p>
    {:else}
      <ul class="ph-items">
        {#each shown as it (it.index + it.key)}
          <li>
            {#if drag}
              <button class="ph-itembtn" use:draggable={drag(it)} onclick={() => onSelect?.(it)}>
                {@render row(it)}
              </button>
            {:else}
              <button class="ph-itembtn" onclick={() => onSelect?.(it)}>
                {@render row(it)}
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>

{#snippet row(it: ItemView)}
  <span class="ph-qty">{it.qty}×</span>
  <span class="ph-name">
    {#if it.icon}<span class="ph-type-icon">{@html it.icon}</span>{/if}{it.name}
  </span>
  {#if it.equipped && !it.inSlots.length}<span class="ph-tag eq">Equipped</span>{/if}
  {#if it.rarity}<span class="ph-tag">{it.rarity}</span>{/if}
  {#if it.summary}<span class="ph-summary">{it.summary}</span>{/if}
  {#if price}
    {@const p = price(it)}
    {#if p}<span class="ph-price">{p}</span>{/if}
  {/if}
{/snippet}
