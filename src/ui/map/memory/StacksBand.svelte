<script lang="ts">
  import { APP_POOL_THREADS } from '../../../engine/constants';
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { stackColor } from './colors';
  import { threadStacks } from '../stacks';
  import { shortThread } from '../threads';
  import Band from './Band.svelte';

  let { lane }: { lane: LaneId } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const stacks = $derived(threadStacks(jv.state, lane, jv.scenario, jv.timeline));
  /** Requests in flight; null before the lane is ready and when requests never wait. */
  const flight = $derived(jv.state.lanes[lane].flight);
  const fmt = (n: number) => n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
</script>

<Band testid="mem-stacks" title={t('map.stacks', lang)} value={`${stacks.length} × ${t('mem.stacks.each', lang)}`}
  caption={t(jv.timeline.params.threads === 'virtual' ? 'mem.stacks.captionVirtual' : 'mem.stacks.caption', lang)} href="https://docs.oracle.com/en/java/javase/25/docs/specs/man/java.html">
  <div class="cols">
    {#each stacks as st (st.thread)}
      <div class="col" data-testid="stack" data-thread={st.thread} style:--c={stackColor(st.kind)}>
        <div class="frames">
          {#each st.frames as f, i (i)}
            <span class="frame {f.kind}" data-testid="frame">{f.label}</span>
          {:else}
            <span class="idle">{t('mem.stacks.idle', lang)}</span>
          {/each}
        </div>
        <span class="name">{shortThread(st.thread)}</span>
      </div>
    {/each}
  </div>
  {#if flight?.threads === 'platform'}
    <p class="requests" data-testid="stacks-pool">{t('mem.stacks.pool', lang).replace('{n}', fmt(APP_POOL_THREADS))}</p>
  {:else if flight}
    <p class="requests" data-testid="stacks-virtual">{t(flight.waiting === 1 ? 'mem.stacks.virtualOne' : 'mem.stacks.virtual', lang).replace('{n}', fmt(flight.waiting))}</p>
  {/if}
  {#if stacks.some((x) => x.kind === 'app')}<p class="note">{t('mem.stacks.simplified', lang)}</p>{/if}
</Band>

<style>
  .cols { display: flex; gap: 4px; overflow-x: auto; padding-bottom: 2px; }
  .col { flex: 1 0 64px; max-width: 160px; display: flex; flex-direction: column; justify-content: flex-end; min-height: 72px;
    border-left: 3px solid var(--c); background: #1f2937; border-radius: 4px; padding: 3px; }
  .frames { display: flex; flex-direction: column-reverse; gap: 2px; }
  .frame { font-family: ui-monospace, Menlo, monospace; font-size: 9px; background: #374151; border-radius: 3px; padding: 1px 3px; overflow-wrap: anywhere; }
  .frame.compile { background: #4c1d95; }
  .frame.jvm { background: #1e3a8a; }
  .idle { color: #6b7280; font-size: 9px; }
  .name { margin-top: 3px; font-size: 9px; color: #9ca3af; }
  .requests { margin: 4px 0 0; font-size: 11px; color: #d1d5db; }
  .note { margin: 4px 0 0; font-size: 10px; color: #6b7280; }
</style>
