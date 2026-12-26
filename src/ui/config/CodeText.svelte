<script lang="ts">
  /** Plain text whose parts between backticks are code. */
  let { text }: { text: string } = $props();
</script>

{#each text.split('`') as part, i (i)}{#if i % 2 === 1}<code>{part}</code>{:else}{part}{/if}{/each}

<style>
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .95em;
    color: #e5e7eb; overflow-wrap: anywhere;
    display: inline-block; max-width: 100%; /* wraps inside only when it does not fit a line */
  }
</style>
