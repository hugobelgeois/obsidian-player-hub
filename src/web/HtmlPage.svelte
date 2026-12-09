<script lang="ts">
  import type { Interaction } from "./api";
  import { markDice } from "./dice";
  import { throwDice } from "./DiceTray.svelte";

  let {
    html,
    css = "",
    onInteract,
  }: {
    html: string;
    css?: string;
    /** Set for pages rendered live in Obsidian: their controls are replayed there. */
    onInteract?: (i: Interaction) => Promise<void>;
  } = $props();

  let host: HTMLDivElement;
  let content: HTMLDivElement;
  let busy = false;

  // Dice text ("1d8+5") becomes tappable; redone whenever the HTML changes.
  $effect(() => {
    void html;
    markDice(content);
  });

  // The CSS rules this page needs (statblocks, callouts...), sent with the HTML.
  $effect(() => {
    const style = document.createElement("style");
    style.textContent = css;
    host.prepend(style);
    return () => style.remove();
  });

  function control(e: Event): HTMLElement | null {
    return (e.target as Element | null)?.closest?.<HTMLElement>("[data-ph-ctl]") ?? null;
  }

  const isField = (el: Element) => el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement;

  async function send(el: HTMLElement, i: Omit<Interaction, "ctl" | "tag">) {
    if (!onInteract || busy) return;
    busy = true;
    try {
      await onInteract({ ctl: Number(el.dataset.phCtl), tag: el.tagName.toLowerCase(), ...i });
    } finally {
      busy = false;
    }
  }

  function onchange(e: Event) {
    const el = control(e);
    if (!el || !isField(el)) return;
    const f = el as HTMLInputElement;
    if (f.type === "checkbox" || f.type === "radio") void send(el, { checked: f.checked });
    else void send(el, { value: f.value });
  }

  function onclick(e: MouseEvent) {
    const die = (e.target as Element | null)?.closest?.<HTMLElement>(".ph-dice");
    if (die) {
      e.preventDefault();
      e.stopPropagation();
      throwDice(die.dataset.dice!);
      return;
    }
    const el = control(e);
    if (!el || isField(el) || !onInteract) return;
    e.preventDefault();
    void send(el, { click: true });
  }
</script>

<div bind:this={host}>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="ph-html markdown-rendered markdown-preview-view" bind:this={content} {onchange} {onclick}>
    {@html html}
  </div>
</div>
