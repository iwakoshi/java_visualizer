<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { activeProcessorCount, computeFlags } from '../../../flags/rules';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { THREAD_COLORS, busyCompilerThreads, readyPoolThreads, shortThread, splitWaiting } from '../threads';
  import ThreadFlow from './ThreadFlow.svelte';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  /** Above this many cores, squares drop their labels to stay a miniature. */
  const LABELLED_MAX = 16;

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const apc = $derived(activeProcessorCount(jv.timeline.params));
  const cores = $derived(Array.from({ length: apc }, (_, i) => ({ i, thread: st.threads.find((th) => th.core === i) ?? null })));
  const laneTl = $derived(jv.timeline.lanes.find((l) => l.lane === lane));
  const busy = $derived(busyCompilerThreads(laneTl, jv.state.phase, jv.state.simMs));
  /** Runnable threads without a core; compiler threads idle on an empty queue are not waiting for one. */
  const split = $derived(splitWaiting(st.threads, busy));
  const waiting = $derived(split.waiting);
  const compact = $derived(apc > LABELLED_MAX);
  const params = $derived(jv.timeline.params);
  const flags = $derived(computeFlags(params));
  const apcFlag = $derived(flags.find((f) => f.flag === 'ActiveProcessorCount')?.value ?? '');
  const ciFlag = $derived(flags.find((f) => f.flag === 'CICompilerCount')?.value ?? '');
  const fmtCpu = (n: number) => n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
  const LEGEND = [['app', 'zoom.cpu.app'], ['jit-c1', 'zoom.cpu.c1'], ['jit-c2', 'zoom.cpu.c2'], ['gc', 'zoom.cpu.gc']] as const;
  /** Workers stopped by a GC pause: off the cores and not waiting for one. */
  const stopped = $derived(st.threads.filter((th) => th.paused));
  const pause = $derived(st.gc.pause);
  const fmtMs = (ms: number) => ms.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: ms < 10 ? 2 : 0 });
  /** While the workers arrive, the GC has not stopped anyone yet: those off the cores are just at the safepoint. */
  const stoppedLabel = $derived(t(pause?.stage === 'arriving' ? 'zoom.cpu.atSafepoint' : 'zoom.cpu.stopped', lang));
  const toTenth = (ms: number) => Math.round(ms * 10) / 10;
  const fmtTenth = (ms: number) => ms.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: 1 });
  /**
   * Arrival and work parts of the pause, with a total that is the sum of the parts as shown; null outside a pause and
   * in an allocation stall, which is not a safepoint.
   */
  const pauseSplit = $derived.by(() => {
    if (pause === null || pause.safepointMs === null) return null;
    const arrival = toTenth(pause.safepointMs);
    const work = toTenth(pause.durationMs - pause.safepointMs);
    return {
      total: fmtTenth(arrival + work),
      parts: t('zoom.cpu.pauseSplit', lang).replace('{a}', fmtTenth(arrival)).replace('{b}', fmtTenth(work)),
    };
  });
  const virtual = $derived(params.threads === 'virtual');
  /** Pool threads ready to run beyond the listed ones: the queue points to the flow's ready area, which has their count. */
  const moreReady = $derived(readyPoolThreads(st.flight) > 0);
  const idleCarriers = $derived(st.threads.filter((th) => th.idle).length);
  /** The thread's name, with the virtual thread it carries, if any. */
  const fullName = (th: { name: string; mounted?: string }) => (th.mounted ? `${th.name} ◂ ${th.mounted}` : th.name);
</script>

{#snippet mini()}
  <div class="cores" class:compact>
    {#each cores as c (c.i)}
      <div class="core" data-testid="core" title="{t('map.core', lang)} {c.i}: {c.thread ? fullName(c.thread) : t('map.idle', lang)}">
        {#if !compact}<span class="cn">{t('map.core', lang)} {c.i}</span>{/if}
        {#if c.thread}
          <span class="th" data-testid="core-thread" style:background={THREAD_COLORS[c.thread.kind]}>{compact ? '' : shortThread(c.thread.name)}</span>
        {:else}
          <span class="th idle">{compact ? '' : t('map.idle', lang)}</span>
        {/if}
      </div>
    {/each}
  </div>
  <div class="foot">
    <span>{t('map.activeCpus', lang)}: <b>{apc}</b></span>
    {#if stopped.length}
      <span class="stop" data-testid="cpu-stopped-mini">{stoppedLabel}: <b>{stopped.length}</b>{#if pause?.stretched}{' '}({t('zoom.cpu.stretchedShort', lang)}){/if}</span>
    {/if}
    {#if st.flight}
      <span data-testid="cpu-waiting-mini">{t('zoom.cpu.waitingMini', lang)}: <b>{fmtCpu(st.flight.waiting)}</b></span>
    {/if}
    {#if waiting.length}
      <span class="wait">{t('map.waiting', lang)}:
        {#each waiting.slice(0, 4) as th (th.name)}<span class="chip" style:border-color={THREAD_COLORS[th.kind]}>{shortThread(th.name)}</span>{/each}
        {#if waiting.length > 4}<span class="more">+{waiting.length - 4}</span>{/if}
      </span>
    {/if}
  </div>
{/snippet}

{#if zoomed}
  <div class="zoom">
    <p class="apc">
      {t('zoom.cpu.machine', lang)}: <b>{params.cores}</b> {t('zoom.cpu.cores', lang)}
      × {params.containerCpuLimit === null ? t('zoom.cpu.noContainer', lang) : `${t('zoom.cpu.container', lang)}: ${fmtCpu(params.containerCpuLimit)}`}
      → <code>-XX:ActiveProcessorCount={apcFlag}</code> · <code>-XX:CICompilerCount={ciFlag}</code>
    </p>
    <div class="legend">
      {#each LEGEND as [kind, key] (kind)}<span data-kind={kind}><i style:background={THREAD_COLORS[kind]}></i>{t(key, lang)}</span>{/each}
    </div>
    {#if pause}
      <p class="pause" data-testid="cpu-gc-pause">
        <b>{t(pause.kind === 'gc.stall' ? 'zoom.cpu.stall' : 'zoom.cpu.pause', lang)}</b> · <code>{pause.kind}</code> · {pauseSplit?.total ?? fmtMs(pause.durationMs)} ms{#if pause.stretched} · <em>{t('zoom.cpu.stretched', lang)}</em>{/if}{#if pause.skipped > 0} · <span data-testid="cpu-gc-skipped">+{pause.skipped} {t('zoom.cpu.skipped', lang)}</span>{/if}
      </p>
      {#if pauseSplit}
        <div class="safepoint" data-testid="cpu-safepoint">
          <p><b>{t(pause.stage === 'arriving' ? 'zoom.cpu.arriving' : 'zoom.cpu.atStop', lang)}</b> · {pauseSplit.parts}</p>
          <p class="note">{t('zoom.cpu.safepointNote', lang)}</p>
        </div>
      {/if}
    {:else if st.gc.concurrentThreads > 0}
      <p class="pause conc" data-testid="cpu-gc-concurrent">{t('zoom.cpu.concurrent', lang)}: <b>{st.gc.concurrentThreads}</b></p>
    {/if}
    <ol class="lanes" class:compact class:virtual>
      {#each cores as c (c.i)}
        <li class="lane" data-testid="core-lane">
          <span class="cn">{t('map.core', lang)} {c.i}</span>
          {#if c.thread}
            <span class="run" style:background={THREAD_COLORS[c.thread.kind]}>{fullName(c.thread)}</span>
          {:else}
            <span class="run idle">{t('map.idle', lang)}</span>
          {/if}
        </li>
      {/each}
    </ol>
    <div class="queue" data-testid="cpu-waiting">
      <span class="qh">{t(virtual && st.ready ? 'zoom.cpu.queueVirtual' : 'zoom.cpu.queue', lang)}{#if !moreReady}: <b>{waiting.length}</b>{/if}</span>
      <div class="chips">
        {#each waiting as th (th.name)}<span class="chip" style:border-color={THREAD_COLORS[th.kind]}>{fullName(th)}</span>{/each}
        {#if moreReady}<span class="none">{t(waiting.length ? 'zoom.cpu.queueAndReady' : 'zoom.cpu.queueReady', lang)}</span>
        {:else if !waiting.length}<span class="none">{st.threads.length ? t('zoom.cpu.queueEmpty', lang) : t('zoom.cpu.notRunning', lang)}</span>{/if}
      </div>
    </div>
    {#if stopped.length}
      <div class="queue stopped" data-testid="cpu-stopped">
        <span class="qh">{stoppedLabel}: <b>{stopped.length}</b></span>
        <div class="chips">
          {#each stopped as th (th.name)}<span class="chip" style:border-color={THREAD_COLORS[th.kind]}>{fullName(th)}</span>{/each}
        </div>
      </div>
    {/if}
    {#if idleCarriers}
      <p class="idle" data-testid="cpu-idle-carriers">{t('zoom.cpu.idleCarriers', lang).replace('{n}', fmtCpu(idleCarriers))}</p>
    {/if}
    {#if split.idleJit.length}
      <p class="idle">{t('zoom.cpu.idleJit', lang)}: {split.idleJit.map((th) => th.name).join(', ')}</p>
    {/if}
    {#if st.flight}
      {#if pause && pause.kind !== 'gc.stall'}<p class="idle" data-testid="cpu-flow-held">{t('zoom.flow.held', lang)}</p>{/if}
      <ThreadFlow flight={st.flight} {lang} />
    {/if}
    {#if virtual}
      <div class="note" data-testid="cpu-virtual-notes">
        <p>{t('zoom.cpu.pinning', lang)}</p>
        <p>{t('zoom.cpu.enableVirtual', lang)} <a href="https://docs.oracle.com/en/java/javase/25/core/virtual-threads.html" target="_blank" rel="noopener noreferrer">{t('explain.source', lang)} ↗</a></p>
      </div>
    {/if}
    <p class="note">{t('zoom.cpu.note', lang)} {t('zoom.cpu.gcNote', lang)}</p>
  </div>
{:else}
  {@render mini()}
{/if}

<style>
  .cores { display: grid; grid-template-columns: repeat(auto-fill, minmax(52px, 1fr)); gap: 4px; }
  .core { background: #111827; border: 1px solid #374151; border-radius: 6px; padding: 3px; text-align: center; min-width: 0; }
  .cn { display: block; color: #9ca3af; font-size: 9.5px; }
  .th { display: block; margin-top: 2px; border-radius: 3px; color: #0b1120; font-size: 10px; font-weight: 600; min-height: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: background-color .2s; }
  .th.idle { background: transparent; color: #6b7280; font-weight: 400; }
  .cores.compact { grid-template-columns: repeat(auto-fill, minmax(10px, 1fr)); gap: 2px; }
  .compact .core { padding: 1px; border-radius: 2px; }
  .compact .th { margin: 0; min-height: 8px; }
  .compact .th.idle { background: #1f2937; }
  .foot { display: flex; flex-wrap: wrap; gap: 2px 8px; margin-top: 4px; color: #9ca3af; font-size: 10px; }
  .foot b { color: #e5e7eb; }
  .chip { display: inline-block; margin-left: 2px; padding: 0 4px; border-left: 3px solid; border-radius: 3px; background: #111827; color: #e5e7eb; }
  .more { margin-left: 2px; }
  .zoom { display: flex; flex-direction: column; gap: 8px; font-size: 13px; color: #e5e7eb; }
  .apc { margin: 0; color: #9ca3af; }
  .apc b { color: #e5e7eb; }
  .apc code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: #c4b5fd; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 12px; color: #9ca3af; font-size: 12px; }
  .legend i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 4px; vertical-align: -1px; }
  .lanes { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
  .lanes.compact { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); }
  .lanes.compact.virtual { grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr)); }
  .lane { display: flex; align-items: center; gap: 8px; background: #111827; border: 1px solid #374151; border-radius: 6px; padding: 3px 6px; min-width: 0; }
  .lane .cn { flex: none; width: 7ch; font-size: 12px; }
  .run { flex: 1; min-width: 0; border-radius: 4px; padding: 1px 8px; color: #0b1120; font-weight: 600; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; transition: background-color .2s; }
  .run.idle { background: repeating-linear-gradient(90deg, #1f2937 0 6px, #111827 6px 12px); color: #6b7280; font-weight: 400; }
  .queue { background: #111827; border: 1px dashed #4b5563; border-radius: 6px; padding: 5px 8px; }
  .qh { color: #9ca3af; font-size: 12px; }
  .qh b { color: #e5e7eb; }
  .queue .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
  .queue .chip { margin: 0; font-size: 12px; }
  .none { color: #6b7280; font-size: 12px; }
  .idle { margin: 0; color: #9ca3af; font-size: 12px; }
  .stop { color: #fdba74; }
  .stop b { color: #fed7aa; }
  .pause { margin: 0; padding: 4px 8px; border-left: 3px solid #f97316; border-radius: 4px; background: #1c1917; color: #fed7aa; font-size: 12.5px; overflow-wrap: anywhere; }
  .pause code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
  .pause em { color: #fdba74; }
  .pause.conc { color: #e5e7eb; background: #111827; }
  .queue.stopped { border-color: #f97316; }
  .note { margin: 0; color: #6b7280; font-size: 11.5px; line-height: 1.4; max-width: 80ch; }
  .note p { margin: 0 0 4px; overflow-wrap: anywhere; }
  .note a { color: #93c5fd; }
  .note a:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
  .safepoint { padding: 4px 8px; border-left: 3px solid #f97316; border-radius: 4px; background: #1c1917; color: #fed7aa; font-size: 12.5px; }
  .safepoint p { margin: 0; }
  .safepoint .note { margin-top: 2px; color: #9ca3af; }
  @media (prefers-reduced-motion: reduce) { .th, .run { transition: none; } }
</style>
