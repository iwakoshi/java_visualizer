<script lang="ts">
  import { APP_POOL_THREADS } from '../../../engine/constants';
  import type { LaneId, SampledThread, SimState } from '../../../engine/types';
  import type { Lang } from '../../../i18n/types';
  import type { UiKey } from '../../../i18n/strings';
  import { t } from '../../../i18n/i18n';
  import { THREAD_COLORS, readyPoolThreads } from '../threads';

  let { flight, lang }: { flight: NonNullable<SimState['lanes'][LaneId]['flight']>; lang: Lang } = $props();

  interface Area { place: SampledThread['place']; label: UiKey; count: number | null; names: string[] }

  const virtual = $derived(flight.threads === 'virtual');
  const fmt = (n: number) => n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: 0 });
  const poolReady = $derived(readyPoolThreads(flight));
  /** Counts come from the model (`flight`), never from the sample. The virtual ready area has none: the model gives no total for it. */
  const areas = $derived.by((): Area[] => {
    const names = (place: SampledThread['place']) => flight.sample.filter((x) => x.place === place).map((x) => x.name);
    const ready: Area = { place: 'ready', label: 'zoom.flow.ready', count: virtual ? null : poolReady, names: names('ready') };
    return [
      // a pool thread is ready but off the CPU only when the CPU is the limit
      ...(virtual || poolReady > 0 ? [ready] : []),
      { place: 'cpu', label: virtual ? 'zoom.flow.mounted' : 'zoom.flow.onCpu', count: flight.onCpu, names: names('cpu') },
      { place: 'waiting', label: virtual ? 'zoom.flow.unmounted' : 'zoom.flow.holding', count: flight.waiting, names: names('waiting') },
    ];
  });
  const total = $derived(t(virtual ? 'zoom.flow.inFlight' : 'zoom.flow.pool', lang).replace('{n}', fmt(flight.total + poolReady)).replace('{max}', fmt(APP_POOL_THREADS)));
  const excess = $derived(flight.limit === 'load' || Math.round(flight.excessRps) === 0 ? null
    : t(flight.limit === 'pool' ? 'zoom.flow.excessPool' : 'zoom.flow.excessCpu', lang).replace('{x}', fmt(flight.excessRps)));
</script>

<section class="flow" data-testid="thread-flow">
  <p class="total" data-testid="flow-total">{total}</p>
  <div class="areas">
    {#each areas as a (a.place)}
      <div class="area" data-testid="flow-{a.place}">
        <span class="label">{t(a.label, lang)}{#if a.count !== null}: <b>{fmt(a.count)}</b>{/if}</span>
        <div class="chips">
          {#each a.names as name (name)}
            <span class="chip" style:border-color={THREAD_COLORS.app}>{name}</span>
          {:else}
            <span class="none">{t('zoom.flow.noneSampled', lang)}</span>
          {/each}
        </div>
      </div>
    {/each}
  </div>
  {#if excess}<p class="excess" data-testid="flow-excess">{excess}</p>{/if}
  <p class="note">{t('zoom.flow.sample', lang)}</p>
</section>

<style>
  .flow { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  p { margin: 0; }
  .total { font-size: 13px; font-weight: 600; }
  .areas { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; }
  .area { background: #111827; border: 1px solid #374151; border-radius: 6px; padding: 5px 8px; min-width: 0; }
  .label { color: #9ca3af; font-size: 12px; }
  .label b { color: #e5e7eb; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
  .chip { padding: 0 4px; border-left: 3px solid; border-radius: 3px; background: #1f2937; color: #e5e7eb; font-size: 12px; animation: arrive .2s ease-out; }
  .none { color: #6b7280; font-size: 12px; }
  .excess { padding: 4px 8px; border-left: 3px solid #f59e0b; border-radius: 4px; background: #1c1917; color: #fde68a; font-size: 12.5px; }
  .note { color: #6b7280; font-size: 11.5px; line-height: 1.4; }
  @keyframes arrive { from { opacity: 0; } }
  @media (prefers-reduced-motion: reduce) { .chip { animation: none; } }
  @container map (max-width: 440px) {
    .areas { grid-auto-flow: row; }
  }
</style>
