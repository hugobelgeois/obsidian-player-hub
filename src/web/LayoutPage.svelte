<script lang="ts">
  /** A tab drawn by its layout: each part (a script of the layout) in the order set in the settings. */
  import type { Interaction, LayoutPayload } from "./api";
  import PartHost from "./PartHost.svelte";

  let {
    content,
    path,
    template,
    tab,
    reload,
    onInteract,
  }: { content: LayoutPayload; path: string; template: string; tab: string; reload: () => void; onInteract?: (i: Interaction) => Promise<void> } = $props();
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
        menus: content.menus ?? [],
      }}
      {path}
      {template}
      {tab}
      {reload}
      {onInteract}
    />
  </div>
{/each}
{#if !content.parts.length}<p class="ph-empty">This layout has no parts.</p>{/if}
