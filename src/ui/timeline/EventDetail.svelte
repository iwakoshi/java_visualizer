<script lang="ts">
  import { notRecorded, type JfrEvent, type Recording } from '../../engine/jfr';
  import { loc, t } from '../../i18n/i18n';
  import type { UiKey } from '../../i18n/strings';
  import { getJv } from '../context';
  import { fmtFixed } from '../map/jitView';
  import { fmtMb, fmtPause } from '../map/memory/format';
  import { blockOf } from './selection';
  import type { Place } from './window';

  let { event, recording, onPrev, onNext, place = null }: {
    /** The shown event; null before the first. */
    event: JfrEvent | null;
    recording: Recording;
    /** null at the end of the list. */
    onPrev: (() => void) | null;
    onNext: (() => void) | null;
    /** Where the event is in its mark, when it is selected and the mark holds several. */
    place?: Place | null;
  } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);

  const TITLE: Record<JfrEvent['name'], UiKey> = {
    'jdk.SafepointBegin': 'timeline.event.stop',
    'jdk.GCPhasePause': 'timeline.event.pause',
    'jdk.GCPhaseConcurrent': 'timeline.event.concurrent',
    'jdk.ZAllocationStall': 'timeline.event.stall',
    'jdk.Compilation': 'timeline.event.compilation',
    'jdk.Deoptimization': 'timeline.event.deopt',
    'jdk.ClassLoad': 'timeline.event.class',
  };

  function fill(key: UiKey, values: Record<string, string>): string {
    return Object.entries(values).reduce((s, [k, v]) => s.replace(`{${k}}`, v), t(key, lang));
  }
  const num = (n: number) => n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
  /** The parts of a stop keep one decimal whatever their size, so that they add up to the total. */
  const part = (ms: number) => `${fmtFixed(ms, 1, lang)} ms`;
  /** `ms`, below `limitMs`, with the decimals it takes not to read the same as it. */
  function under(ms: number, limitMs: number): string {
    let s = fmtPause(ms, lang);
    for (let digits = 1; digits <= 6 && s === fmtPause(limitMs, lang); digits++) {
      if (fmtFixed(ms, digits, lang) !== fmtFixed(limitMs, digits, lang)) s = `${fmtFixed(ms, digits, lang)} ms`;
    }
    return s;
  }
  const methodName = (id: string) => (id.startsWith('anon-') ? t('timeline.detail.anon', lang) : id);

  /** Names shown in code after the JFR one: the method and its compiler thread, the method and why it was discarded, or the class and its loader. */
  const names = $derived.by((): string[] => {
    if (!event) return [];
    const c = event.compilation;
    if (c) return [methodName(c.method), `${c.compiler.toUpperCase()} CompilerThread${c.thread}`];
    const { method, reason, class: className, loader } = event.source!.data;
    if (event.row === 'deopt') return [methodName(String(method)), String(reason)];
    return event.row === 'classes' ? [String(className), String(loader)] : [];
  });

  const facts = $derived.by((): string[] => {
    if (!event) return [];
    const c = event.compilation;
    if (c) {
      const split = fill('timeline.detail.compilation', { q: fmtPause(Math.max(0, c.start - c.enqueuedAt), lang), d: fmtPause(c.end - c.start, lang) });
      return [split, `tier ${c.tier}`];
    }
    const { durationMs, safepointMs, freedMb, threads, cycle } = event.source!.data;
    // the pauses of a ZGC cycle free nothing: the cycle does, and its threads are the concurrent ones
    const collects = event.row === 'concurrent' || (event.row === 'gc' && cycle === undefined);
    return [
      event.name === 'jdk.SafepointBegin' || event.name === 'jdk.GCPhasePause'
        ? fill('timeline.detail.stop', { total: part(Number(durationMs)), a: part(Number(safepointMs)), b: part(Number(durationMs) - Number(safepointMs)) })
        : event.end > event.start ? fill('timeline.detail.duration', { d: fmtPause(event.end - event.start, lang) }) : null,
      event.row === 'concurrent' ? fill('timeline.detail.cycle', { c: String(cycle) }) : null,
      collects && Number(freedMb) > 0 ? fill('timeline.detail.freed', { mb: fmtMb(Number(freedMb), lang) }) : null,
      collects ? fill('timeline.detail.gcThreads', { n: num(Number(threads)) }) : null,
    ].filter((s) => s !== null);
  });

  const left = $derived.by(() => {
    const why = event && notRecorded(event, recording);
    if (!event || !why) return null;
    return why.why === 'off' ? t('timeline.detail.off', lang)
      : fill('timeline.detail.short', { d: under(event.end - event.start, why.limitMs), l: fmtPause(why.limitMs, lang) });
  });

  /** The scenario's words for what is behind the event. The arrival of the threads has its own, below. */
  const story = $derived.by(() => {
    if (!event || event.name === 'jdk.SafepointBegin') return null;
    const kind = event.source?.kind ?? 'jit.compiled';
    const { source, reason, cycle } = event.source?.data ?? {};
    const { sourceCaptions, captions, refs, laneRefs } = jv.scenario;
    const caption = sourceCaptions?.[String(source ?? reason)]?.[kind] ?? captions[kind];
    return {
      // the caption of gc.concurrent is about the cycle, which runs with the app; its pauses stop it
      caption: event.row === 'gc' && kind === 'gc.concurrent' ? t('timeline.detail.zgcPause', lang) : caption && loc(caption, lang),
      // the source of gc.concurrent is about ZGC; a G1 mark is explained with G1's other collections
      ref: cycle === 'mark' ? refs['gc.mixed'] : laneRefs?.[jv.config.lane]?.[kind] ?? refs[kind],
    };
  });
</script>

<section class="detail" data-testid="timeline-detail" data-event={event?.id} aria-label={t('timeline.detail', lang)}>
  <div class="nav">
    <button type="button" class="btn" disabled={!onPrev} onclick={() => onPrev?.()}><span aria-hidden="true">◀</span> {t('timeline.prev', lang)}</button>
    <button type="button" class="btn" disabled={!onNext} onclick={() => onNext?.()}>{t('timeline.next', lang)} <span aria-hidden="true">▶</span></button>
  </div>
  <!-- read out as the reader moves through the events, not while the run plays -->
  <div class="body" aria-live={jv.clock.playing ? 'off' : 'polite'}>
    {#if event}
      <p class="title">
        <span>{fmtFixed(event.start / 1000, 3, lang)} s</span> · <b>{fill(TITLE[event.name], { c: event.row.toUpperCase() })}</b>
        {#if place}<span class="place">{fill('timeline.detail.place', { i: num(place.index), n: num(place.count) })}</span>{/if}
      </p>
      <p><code class="jfr">{event.name}</code>{#each names as name, i (i)}{' · '}<code>{name}</code>{/each}</p>
      {#if facts.length > 0}<p>{facts.join(' · ')}</p>{/if}
      {#if left}<p class="left">{left}</p>{/if}
      {#if event.name === 'jdk.SafepointBegin'}<p>{t('timeline.detail.arrival', lang)}</p>{/if}
      {#if event.name === 'jdk.ZAllocationStall'}<p>{t('timeline.detail.stall', lang)}</p>{/if}
      {#if event.inlined?.length}
        <p>{t('timeline.detail.inlined', lang)} <code>{event.inlined.join(', ')}</code> ({t('timeline.detail.inlining', lang)} <code>jdk.CompilerInlining</code>)</p>
      {/if}
      {#if story?.caption}<p class="caption">{story.caption}</p>{/if}
    {:else}
      <!-- with nothing shown, no next event means that the run has none -->
      <p>{t(onNext ? 'timeline.detail.none' : 'timeline.detail.empty', lang)}</p>
    {/if}
  </div>
  {#if event}
    <div class="links">
      <button type="button" class="btn" onclick={() => jv.zoomTo(jv.config.lane, blockOf(event))}>{t('timeline.map', lang)}</button>
      {#if story?.ref}<a href={story.ref} target="_blank" rel="noopener noreferrer">{t('explain.source', lang)} ↗</a>{/if}
    </div>
    {#if event.row === 'stopped' || event.row === 'gc'}<p class="note">{t('timeline.map.sample', lang)}</p>{/if}
  {/if}
</section>

<style>
  .detail {
    display: flex; flex-direction: column; gap: 6px; min-width: 0;
    background: #111827; border: 1px solid #374151; border-radius: 6px; padding: 8px;
  }
  .nav { display: flex; justify-content: space-between; gap: 8px; }
  /* room for a usual detail, so that what is below moves less from event to event */
  .body { display: flex; flex-direction: column; gap: 4px; min-height: 8em; }
  p { margin: 0; color: #d1d5db; line-height: 1.45; overflow-wrap: anywhere; }
  .title { color: #e5e7eb; font-size: 12px; font-variant-numeric: tabular-nums; }
  .place { margin-left: 6px; padding: 1px 6px; border: 1px solid #6b7280; border-radius: 999px; font-size: 10px; color: #d1d5db; white-space: nowrap; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11px; color: #e5e7eb; }
  .jfr { color: #34d399; }
  .left { border-left: 2px dashed #9ca3af; padding-left: 6px; }
  .links { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
  .note { color: #9ca3af; }
  .btn { font: inherit; color: #e5e7eb; background: #374151; border: 0; border-radius: 6px; padding: 3px 8px; cursor: pointer; }
  .btn:hover:enabled { background: #4b5563; }
  .btn:disabled { opacity: .45; cursor: default; }
  .btn:focus-visible, a:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
  a { color: #93c5fd; }
</style>
