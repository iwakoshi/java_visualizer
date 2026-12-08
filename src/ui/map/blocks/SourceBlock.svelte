<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { getJv } from '../../context';
  import { activeMethod, activeMethodId } from '../activeMethod';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  const jv = getJv();
  const methodId = $derived(activeMethodId(jv.scenario, jv.state.lanes[lane].lastEvents));
  const am = $derived(activeMethod(jv.scenario, methodId));
  const lines = $derived(am?.source?.code.split('\n') ?? []);
  /** A few lines around the active one (1-based numbers). */
  const shown = $derived.by(() => {
    const at = am?.line ?? 1;
    const from = Math.max(1, at - 3);
    const to = Math.min(lines.length, from + 6);
    return lines.slice(from - 1, to).map((text, i) => ({ n: from + i, text }));
  });
</script>

{#snippet mini()}
  <div class="file">{am?.source?.path.split('/').at(-1) ?? ''}</div>
  <div class="code">
    {#each shown as l (l.n)}
      <div class="ln" class:hl={l.n === am?.line} data-active={l.n === am?.line}>
        <span class="no">{l.n}</span><code>{l.text}</code>
      </div>
    {/each}
  </div>
{/snippet}

{#if zoomed}
  <!-- Task 14: detailed zoom content replaces this scaled-up miniature. -->
  <div class="zoomed">{@render mini()}</div>
{:else}
  {@render mini()}
{/if}

<style>
  .file { color: #9ca3af; font-size: 10px; margin-bottom: 2px; }
  .code { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; line-height: 1.5; color: #d1d5db; overflow: hidden; }
  .ln { display: flex; gap: 6px; white-space: pre; border-radius: 3px; transition: background-color .2s; }
  .ln.hl { background: #2563eb55; color: #fff; }
  .no { flex: none; width: 2ch; text-align: right; color: #6b7280; }
  code { font: inherit; overflow: hidden; text-overflow: ellipsis; }
  .zoomed { font-size: 1.3em; }
  .zoomed .code { font-size: 14px; }
</style>
