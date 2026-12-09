<script lang="ts">
  import type { TreeNode } from "./api";
  import Tree from "./Tree.svelte";

  let {
    nodes,
    current,
    open,
    onOpen,
    onToggle,
    depth = 0,
  }: {
    nodes: TreeNode[];
    current: string | null;
    open: Set<string>;
    onOpen: (path: string) => void;
    onToggle: (path: string) => void;
    depth?: number;
  } = $props();
</script>

<ul class="ph-tree">
  {#each nodes as n (n.path)}
    <li>
      {#if n.children}
        <button class="ph-tree-row folder" style="padding-left:{8 + depth * 14}px" onclick={() => onToggle(n.path)} aria-expanded={open.has(n.path)}>
          <svg class="ph-chevron" class:open={open.has(n.path)} viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6" /></svg>
          <span>{n.name}</span>
        </button>
        {#if open.has(n.path)}
          <Tree nodes={n.children} {current} {open} {onOpen} {onToggle} depth={depth + 1} />
        {/if}
      {:else}
        <button class="ph-tree-row" class:on={current === n.path} style="padding-left:{24 + depth * 14}px" onclick={() => onOpen(n.path)}>
          <span>{n.name}</span>
        </button>
      {/if}
    </li>
  {/each}
</ul>
