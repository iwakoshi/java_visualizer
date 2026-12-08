<script lang="ts">
  import type { Snippet } from 'svelte';
  import Icon, { type IconName } from '../Icon.svelte';

  let { title, color, icon, count, testid, children }: {
    title: string; color: string; icon: IconName; count?: number; testid: string; children?: Snippet;
  } = $props();
</script>

<section class="panel" style:--accent={color} data-testid={testid} aria-label={title}>
  <h2 class="head">
    <Icon name={icon} />
    <span class="title">{title}</span>
    {#if count !== undefined}<span class="count">{count}</span>{/if}
  </h2>
  <div class="body">{@render children?.()}</div>
</section>

<style>
  .panel {
    background: #1f2937;
    border: 1px solid #374151;
    border-left: 3px solid var(--accent);
    border-radius: 8px;
    padding: 8px 10px;
    min-width: 0;
  }
  .head {
    display: flex; align-items: center; gap: 6px; margin: 0 0 8px;
    font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase;
    color: var(--accent);
  }
  .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .count {
    background: color-mix(in srgb, var(--accent) 25%, transparent);
    color: var(--accent); border-radius: 999px; padding: 0 7px; font-size: 10px;
  }
  .body { font-size: 12px; color: #e5e7eb; }
</style>
