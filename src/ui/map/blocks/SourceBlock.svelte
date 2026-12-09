<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { motionAllowed } from '../../motion';
  import { activeMethod, activeMethodId, cursorLine, isExecuting } from '../activeMethod';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  const motion = motionAllowed();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const methodId = $derived(activeMethodId(jv.scenario, jv.state.lanes[lane].lastEvents));
  const am = $derived(activeMethod(jv.scenario, methodId));
  const lines = $derived(am?.source?.code.replace(/\n$/, '').split('\n') ?? []);
  const executing = $derived(isExecuting(jv.state, lane));
  /** The highlighted line (execution cursor once the lane is ready): a primitive, so only a line change touches the DOM. */
  const at = $derived(cursorLine(am, jv.clock.storyMs, motion, executing));
  const inMethod = $derived(new Set(am?.lines ?? []));
  /** Lines shown by the miniature; the zoom shows the whole file. */
  const WINDOW = 7;
  /** A window from just above the method, sliding down only if the cursor would leave it (1-based numbers). */
  const shown = $derived.by(() => {
    const all = lines.map((text, i) => ({ n: i + 1, text }));
    if (zoomed) return all;
    let from = Math.max(1, (am?.line ?? 1) - 1);
    if (at !== null && at >= from + WINDOW) from = at - WINDOW + 1;
    return all.slice(from - 1, from - 1 + WINDOW);
  });
</script>

<div class:zoomed>
  <div class="file">
    {#if zoomed}{am?.source?.path ?? ''}{:else}{am?.source?.path.split('/').at(-1) ?? ''}{/if}
    {#if zoomed && am}<span class="meth"><code>{am.hot.className}.{am.hot.method}()</code> · {t(executing ? 'zoom.cursor' : 'zoom.method', lang)}</span>{/if}
  </div>
  <div class="code">
    {#each shown as l (l.n)}
      <div class="ln" class:hl={l.n === at} class:in={zoomed && inMethod.has(l.n)} data-active={l.n === at} data-line={l.n}>
        <span class="no">{l.n}</span><code>{l.text}</code>
      </div>
    {/each}
  </div>
</div>

<style>
  .file { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 8px; color: #9ca3af; font-size: 10px; margin-bottom: 2px; }
  .meth code { font-family: ui-monospace, Menlo, monospace; color: #e5e7eb; }
  .code { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; line-height: 1.5; color: #d1d5db; overflow: hidden; }
  .ln { display: flex; gap: 6px; white-space: pre; border-radius: 3px; transition: background-color .2s; }
  .ln.in { box-shadow: inset 2px 0 0 #93c5fd88; }
  .ln.hl { background: #2563eb55; color: #fff; }
  .no { flex: none; width: 2ch; text-align: right; color: #6b7280; }
  code { font: inherit; overflow: hidden; text-overflow: ellipsis; }
  .zoomed .file { font-size: 12px; margin-bottom: 6px; }
  .zoomed .code { font-size: 14px; overflow-x: auto; }
  @media (prefers-reduced-motion: reduce) { .ln { transition: none; } }
</style>
