<script lang="ts">
  /** A tab drawn by its layout: each part (a script of the layout) in the order set in the settings. */
  import type { Interaction, LayoutPayload } from "./api";
  import PartHost from "./PartHost.svelte";

  let {
    content,
    path,
    tab,
    reload,
    onInteract,
  }: { content: LayoutPayload; path: string; tab: string; reload: () => void; onInteract?: (i: Interaction) => Promise<void> } = $props();

  /** Two parts with the same id (should not happen): "" for the first, "#2" for the second… (their state kept apart) */
  const useOf = (i: number) => {
    const n = content.parts.slice(0, i).filter((p) => p.id === content.parts[i].id).length;
    return n ? `#${n + 1}` : "";
  };
</script>

{#each content.parts as part, i (i + ":" + part.id)}
  <div class="ph-part ph-part-{part.id}">
    <PartHost
      content={{
        part,
        markdown: content.markdown,
        editable: content.editable,
        html: content.text?.html ?? "",
        css: content.text?.css ?? "",
        instance: useOf(i),
      }}
      {path}
      {tab}
      {reload}
      {onInteract}
    />
  </div>
{/each}
{#if !content.parts.length}<p class="ph-empty">This layout has no parts.</p>{/if}
