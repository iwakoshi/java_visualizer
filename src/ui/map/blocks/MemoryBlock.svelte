<script lang="ts">
  import { METASPACE_BASE_MB, METASPACE_PER_BEAN_MB } from '../../../engine/constants';
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import MemoryZoom from '../memory/MemoryZoom.svelte';
  import { COLLECTOR_NAME, fmtMb, pct } from '../memory/format';
  import { gcStoryGap, isFastGc } from '../memory/gcPace';
  import { threadStacks } from '../stacks';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  const MAX_CHIPS = 6;

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const mem = $derived(st.memory);
  const appLoader = $derived(new Set(jv.scenario.classes.filter((c) => c.loader === 'app').map((c) => c.name)));
  /** The app's own classes are the interesting ones; JDK classes only count. */
  const appClasses = $derived(st.loadedClasses.filter((c) => appLoader.has(c)).map((c) => c.split('.').at(-1) ?? c));
  const metaFull = $derived(METASPACE_BASE_MB + METASPACE_PER_BEAN_MB * jv.timeline.params.beans);
  const codeUsed = $derived(mem?.codeCache ? mem.codeCache.usedMb['non-nmethods'] + mem.codeCache.usedMb.profiled + mem.codeCache.usedMb['non-profiled'] : null);
  const stacks = $derived(mem ? threadStacks(jv.state, lane, jv.scenario, jv.timeline).length : 0);
  const fromBuild = $derived(t('mem.fromBuild', lang));
  const fastGc = $derived(isFastGc(gcStoryGap(mem?.heap, jv.state.simMs, jv.timeline)));
  const heap = $derived(mem?.heap ?? null);
  const heapUsed = $derived(heap ? heap.edenMb + heap.survivorMb + heap.oldMb : 0);
  const bars = $derived([
    { id: 'meta', label: t('mem.metaspace.title', lang), value: mem ? (mem.metaspaceMb === null ? fromBuild : fmtMb(mem.metaspaceMb, lang)) : '—',
      width: mem?.metaspaceMb != null ? pct(mem.metaspaceMb, metaFull) : '0%', color: '#a78bfa' },
    { id: 'code', label: t('mem.codecache.title', lang), value: mem ? (codeUsed === null ? fromBuild : fmtMb(codeUsed, lang)) : '—',
      width: codeUsed !== null && mem?.codeCache ? pct(codeUsed, mem.codeCache.reservedMb) : '0%', color: '#22d3ee' },
    { id: 'stacks', label: t('map.stacks', lang), value: mem ? `${stacks} ${t('mem.mini.threads', lang)}` : '—',
      width: pct(stacks, 16), color: '#60a5fa' },
    { id: 'heap', label: t('map.heap', lang),
      value: heap ? `${COLLECTOR_NAME[heap.collector]} · ${fmtMb(heapUsed, lang)} / ${fmtMb(heap.layout.heapMb, lang)}` : '—',
      width: heap ? (fastGc ? '100%' : pct(heap.edenMb, heap.layout.edenMb)) : '0%', color: '#34d399',
      old: heap ? pct(heap.oldMb, heap.layout.oldMb) : '0%', fast: fastGc },
  ]);
</script>

{#if zoomed}
  <MemoryZoom {lane} />
{:else}
  {#each bars as b (b.id)}
    <div class="row" data-testid="mini-bar" data-fast={String(b.fast ?? false)}>
      <span class="lbl">{b.label} <b>{b.value}</b></span>
      <div class="bar" aria-hidden="true">
        <span class:held={b.fast} style:width={b.width} style:background={b.color}></span>
        {#if b.old}<span class="old" style:width={b.old}></span>{/if}
      </div>
      {#if b.id === 'meta' && appClasses.length}
        <div class="chips">
          {#each appClasses.slice(0, MAX_CHIPS) as c (c)}<span class="chip">{c}</span>{/each}
          {#if appClasses.length > MAX_CHIPS}<span class="chip more">+{appClasses.length - MAX_CHIPS}</span>{/if}
        </div>
      {/if}
    </div>
  {/each}
{/if}

<style>
  .row + .row { margin-top: 4px; }
  .lbl { color: #9ca3af; font-size: 10px; }
  .lbl b { color: #e5e7eb; font-weight: 600; }
  .bar { display: flex; gap: 2px; height: 6px; margin-top: 2px; }
  .bar span { display: block; height: 100%; border-radius: 2px; min-width: 0; }
  .bar .old { background: #fbbf24; }
  .bar .held { opacity: .45; }
  .chips { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 2px; }
  .chip { background: #374151; border-radius: 4px; padding: 0 5px; font-family: ui-monospace, Menlo, monospace; font-size: 10px; }
  .chip.more { color: #9ca3af; }
</style>
