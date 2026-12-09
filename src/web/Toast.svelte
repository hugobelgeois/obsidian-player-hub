<script lang="ts">
  import { onMount } from "svelte";
  import { onToast } from "./toast";

  let msg = $state<{ text: string; error: boolean } | null>(null);
  onMount(() => onToast((m) => (msg = m)));
</script>

{#if msg}
  <div class="ph-toast" class:err={msg.error} role="status">{msg.text}</div>
{/if}
