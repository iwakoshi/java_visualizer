<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { activeMethod, activeMethodId } from '../activeMethod';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const methodId = $derived(activeMethodId(jv.scenario, st.lastEvents));
  const am = $derived(activeMethod(jv.scenario, methodId));
  /** The active line's instructions first, then the ones that follow (constant-pool comments dropped). */
  const shown = $derived.by(() => {
    const ins = am?.bytecode?.instructions ?? [];
    const i = Math.max(0, ins.findIndex((x) => x.line === am?.line));
    return ins.slice(i, i + 5).map((x) => ({ ...x, text: x.text.split(' //')[0] }));
  });
  /** The javac step running now, during the build phase. */
  const step = $derived.by(() => {
    const k = st.activeSegment?.kind;
    return k === 'javac.parse' || k === 'ap.round' || k === 'javac.emit' ? k : null;
  });
</script>

{#snippet mini()}
  <div class="meth">
    <code>{am ? `${am.hot.className}.${am.hot.method}()` : ''}</code>
    {#if step}<span class="step" class:ap={step === 'ap.round'}>{t(`seg.${step}`, lang)}</span>{/if}
  </div>
  <div class="bc">
    {#each shown as x (x.offset)}
      <div class="ins" class:hl={x.line === am?.line}><span class="off">{x.offset}</span>{x.text}</div>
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
  .meth { display: flex; align-items: center; justify-content: space-between; gap: 6px; color: #9ca3af; font-size: 10px; margin-bottom: 2px; }
  .meth code { font-family: ui-monospace, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .step { flex: none; background: #93c5fd; color: #0b1120; border-radius: 4px; padding: 0 5px; font-weight: 600; }
  .step.ap { background: #c4b5fd; }
  .bc { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; line-height: 1.5; color: #fbbf24; }
  .ins { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-radius: 3px; }
  .ins.hl { background: #2563eb55; }
  .off { display: inline-block; width: 3ch; color: #6b7280; }
  .zoomed { font-size: 1.3em; }
  .zoomed .bc { font-size: 14px; }
</style>
