<script lang="ts">
  import type { Snippet } from 'svelte';
  import { jfrRows, notRecorded, type JfrEvent, type JfrRow } from '../../engine/jfr';
  import { activeProcessorCount, ciCompilerCount } from '../../flags/rules';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import { asDrawn, marksOf, nearestMark, pageX, type Mark, type Page, type Place } from './window';

  let { events, page, selected, onSelect, detail }: {
    events: JfrEvent[]; page: Page; selected: number | null; onSelect: (id: number) => void;
    /** Drawn below the rows, with the place of the selected event in its mark when that holds several. */
    detail?: Snippet<[Place | null]>;
  } = $props();

  /** Narrowest mark drawn, and the distance under which two events share one. */
  const MIN_PX = 3;
  const REACH_PX = 8;
  const MAX_TRACKS = 4;
  /** Assumed plot width until it is measured. */
  const FALLBACK_PX = 600;

  const jv = getJv();
  const lang = $derived(jv.lang);
  const num = (n: number) => n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
  const params = $derived(jv.timeline.params);
  const rec = $derived(jv.config.rec);

  let rowsEl: HTMLDivElement;
  let plotPx = $state(0);
  $effect(() => {
    const plot = rowsEl.querySelector('.overlay')!;
    plotPx = plot.clientWidth;
    const RO = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (!RO) return;
    const ro = new RO((entries) => (plotPx = entries[entries.length - 1]?.contentRect.width ?? 0));
    ro.observe(plot);
    return () => ro.disconnect();
  });
  const widthPx = $derived(plotPx || FALLBACK_PX);

  const threads = $derived(ciCompilerCount(activeProcessorCount(params), params));

  /** Events drawn together: same track, same kind of event and same side of the recording. */
  interface Group { track: number; recorded: boolean; events: JfrEvent[] }
  interface Row { id: JfrRow; threads: number | null; tracks: number; groups: Group[] }

  /** Everything of the lane that does not depend on the page. */
  const rows = $derived(jfrRows(jv.config.lane).map((id): Row => {
    const compilers = id === 'c1' || id === 'c2' ? threads[id] : null;
    const groups = new Map<string, Group>();
    let tracks = compilers === null ? 1 : Math.max(1, Math.min(MAX_TRACKS, compilers));
    for (const e of events) {
      if (e.row !== id) continue;
      const track = e.track % MAX_TRACKS;
      const recorded = notRecorded(e, rec) === null;
      const key = `${track} ${recorded} ${e.name}`;
      tracks = Math.max(tracks, track + 1);
      const group = groups.get(key);
      if (group) group.events.push(e);
      else groups.set(key, { track, recorded, events: [e] });
    }
    return { id, threads: compilers, tracks, groups: [...groups.values()] };
  }));
  const hasStalls = $derived(events.some((e) => e.name === 'jdk.ZAllocationStall'));
  const zgcTracks = $derived(rows.some((r) => r.id === 'concurrent' && r.tracks > 1));

  /** More threads than tracks: bars of different threads can overlap. */
  const sharedTracks = $derived(rows.some((r) => r.threads !== null && r.threads > r.tracks));

  interface Drawn extends Mark {
    recorded: boolean;
    track: number;
    /** Share of the mark, in %, that is threads arriving (a group shows its first event's). */
    arrival: number;
    /** Whether "×n" fits before the next mark of the track. */
    labelled: boolean;
  }

  function drawn(r: Row): Drawn[] {
    const marks = r.groups.flatMap((g) => marksOf(g.events, page, MIN_PX / widthPx).map((m): Drawn => {
      const arrived = pageX(m.events[0].end, page);
      return { ...m, recorded: g.recorded, track: g.track, arrival: m.x1 > m.x0 ? ((arrived - m.x0) / (m.x1 - m.x0)) * 100 : 0, labelled: false };
    }));
    // later is on top: outlines beneath what is recorded, and long marks beneath short ones
    marks.sort((a, b) => Number(a.recorded) - Number(b.recorded) || (b.x1 - b.x0) - (a.x1 - a.x0));
    for (let track = 0; track < r.tracks; track++) {
      const inOrder = marks.filter((m) => m.track === track).sort((a, b) => a.x0 - b.x0);
      inOrder.forEach((m, i) => {
        const free = ((inOrder[i + 1]?.x0 ?? 1) - m.x1) * widthPx - MIN_PX;
        m.labelled = m.events.length > 1 && free > 10 + 6 * num(m.events.length).length;
      });
    }
    return marks;
  }

  // the clock moves on every frame: only the cursor follows it
  const building = $derived(jv.state.phase === 'build');
  const cursor = $derived(building ? null : pageX(jv.state.simMs, page) * 100);
  const shown = $derived(rows.map((r) => {
    const marks = building ? [] : drawn(r);
    return { ...r, marks, byTrack: Array.from({ length: r.tracks }, (_, track) => marks.filter((m) => m.track === track)) };
  }));

  const place = $derived.by((): Place | null => {
    if (selected === null) return null;
    for (const r of shown) for (const m of r.marks) {
      const i = m.events.findIndex((e) => e.id === selected);
      if (i >= 0) return m.events.length > 1 ? { index: i + 1, count: m.events.length } : null;
    }
    return null;
  });

  const count = (marks: Drawn[]) => marks.reduce((n, m) => n + m.events.length, 0);
  /** Why a compiler's row stays empty, when no thread runs that compiler. */
  const offText = (r: Row) => (r.threads === 0 ? t(r.id === 'c1' ? 'timeline.off.c1' : 'timeline.off.c2', lang) : null);
  const threadsText = (r: Row) => (r.threads !== null && r.threads > 1 ? t('timeline.threads', lang).replace('{n}', num(r.threads)) : null);
  function summary(r: Row, marks: Drawn[]): string {
    const left = count(marks.filter((m) => !m.recorded));
    return [
      t(`timeline.row.${r.id}`, lang),
      threadsText(r),
      t('timeline.row.count', lang).replace('{n}', num(count(marks))),
      left > 0 ? t('timeline.row.left', lang).replace('{n}', num(left)) : null,
      offText(r),
    ].filter((s) => s !== null).join('. ');
  }
  const ticks = $derived([page.from, (page.from + page.to) / 2, page.to].map((ms) => `${num(ms / 1000)} s`));

  function pick(e: MouseEvent & { currentTarget: HTMLElement }, r: Row, onPage: Drawn[]) {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const x = (e.clientX - box.left) / box.width;
    const reach = REACH_PX / box.width;
    const marks = onPage.map((m) => asDrawn(m, MIN_PX / box.width));
    const track = Math.floor(((e.clientY - box.top) / box.height) * r.tracks);
    const hit = nearestMark(marks.filter((m) => m.track === track), x, reach) ?? nearestMark(marks, x, reach);
    if (hit) onSelect(hit.events[0].id);
  }
</script>

<div class="window" data-testid="timeline-window">
  <div class="rows" bind:this={rowsEl}>
    {#each shown as r (r.id)}
      {@const off = offText(r)}
      {@const threadCount = threadsText(r)}
      <div class="row" data-testid="timeline-row" data-row={r.id}>
        <div class="label" aria-hidden="true">
          <span class="name">{t(`timeline.row.${r.id}`, lang)}</span>
          {#if threadCount}<small>{threadCount}</small>{/if}
        </div>
        <!-- pointer only: the keyboard moves through the events with previous and next -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
        <div class="plot" class:split={r.tracks > 1} role="img" aria-label={summary(r, r.marks)} onclick={(e) => pick(e, r, r.marks)}>
          {#each r.byTrack as marks, track (track)}
            <div class="track">
              {#each marks as m (m.events[0].id)}
                {@const stall = m.events[0].name === 'jdk.ZAllocationStall'}
                <span class="mark {r.id}" class:stall class:left={!m.recorded} class:packed={m.events.length > 1 && !m.labelled} class:selected={m.events.some((e) => e.id === selected)}
                  data-testid="timeline-mark" data-count={m.events.length} data-recorded={m.recorded}
                  data-selected={m.events.some((e) => e.id === selected)}
                  title={stall ? t('timeline.key.stall', lang) : undefined}
                  style:--x="{m.x0 * 100}%" style:--w="{(m.x1 - m.x0) * 100}%"
                >
                  {#if r.id === 'stopped' && !stall}
                    <span class="arrival" style:width="{m.arrival}%"></span><span class="stop"></span>
                  {/if}
                  {#if m.labelled}<span class="n">×{num(m.events.length)}</span>{/if}
                </span>
              {/each}
            </div>
          {/each}
          {#if off}<span class="off">{off}</span>{/if}
        </div>
      </div>
    {/each}
    <div class="overlay" aria-hidden="true">
      {#if cursor !== null}<span class="cursor" data-testid="timeline-cursor" style:left="{cursor}%"></span>{/if}
    </div>
  </div>
  <div class="ticks" data-testid="timeline-ticks">
    {#each ticks as tick, i (i)}<span>{tick}</span>{/each}
  </div>

  {#if building}<p class="text">{t('timeline.building', lang)}</p>{/if}
  {#if jv.config.lane === 'native'}<p class="text">{t('timeline.native.rows', lang)}</p>{/if}

  <ul class="legend" data-testid="timeline-legend">
    <li><span class="key"><span class="arrival"></span></span>{t('timeline.key.arrival', lang)}</li>
    <li><span class="key"><span class="stop"></span></span>{t('timeline.key.stop', lang)}</li>
    {#if hasStalls}<li><span class="key stall"></span>{t('timeline.key.stall', lang)}</li>{/if}
    {#if zgcTracks}<li>{t('timeline.key.zgc', lang)}</li>{/if}
    {#if sharedTracks}<li>{t('timeline.key.strips', lang)}</li>{/if}
    <li><b>×3</b> {t('timeline.key.group', lang)}</li>
    <li><span class="key packed"></span>{t('timeline.key.packed', lang)}</li>
    {#if rec !== 'all'}<li><span class="key left"></span>{t('timeline.key.left', lang)}</li>{/if}
  </ul>
  {@render detail?.(place)}
</div>

<style>
  .window { --label: 92px; --gap: 6px; container: timeline / inline-size; display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .rows { position: relative; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .row { display: grid; grid-template-columns: var(--label) minmax(0, 1fr); gap: var(--gap); align-items: center; }
  .label { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 4px; min-width: 0; line-height: 1.2; }
  .name { color: #e5e7eb; }
  .label small { color: #9ca3af; font-size: 10px; }
  .plot {
    position: relative; display: flex; flex-direction: column; gap: 2px;
    min-height: 20px; box-sizing: border-box; padding: 3px 0; background: #111827; border-radius: 3px; cursor: pointer;
  }
  .track { position: relative; flex: 1 0 14px; }
  .split .track { flex-basis: 10px; }
  .off { position: absolute; inset: 0 6px; display: flex; align-items: center; color: #9ca3af; font-size: 10px; line-height: 1.1; }

  .mark {
    --c: #f97316;
    position: absolute; top: 0; bottom: 0; left: min(var(--x), 100% - 3px); width: max(3px, var(--w)); box-sizing: border-box;
    display: flex; align-items: flex-end; background: var(--c); border-radius: 1px;
  }
  /* a dark edge keeps back-to-back marks apart; under 3 px there is no room for it */
  .mark.c1, .mark.c2, .mark.concurrent { box-shadow: inset -1px 0 #111827; }
  .mark.c1 { --c: #22d3ee; }
  .mark.c2 { --c: #a78bfa; }
  .mark.classes { --c: #60a5fa; }
  .mark.concurrent { --c: #fdba74; background: repeating-linear-gradient(0deg, var(--c) 0 2px, #7c4a1e 2px 4px); }
  .mark.stopped { --c: #ef4444; background: none; }
  .mark.deopt { --c: #fca5a5; background: none; }
  .mark.deopt::before {
    content: ''; position: absolute; left: 50%; top: 50%; width: 8px; height: 8px;
    background: var(--c); transform: translate(-50%, -50%) rotate(45deg);
  }
  /* arrival: hatched and half as tall; stop: solid and full height */
  .arrival { flex: none; min-width: 1px; height: 50%; background: repeating-linear-gradient(135deg, #fbbf24 0 2px, #78350f 2px 4px); }
  .stop { flex: 1 1 0; min-width: 0; height: 100%; background: #ef4444; }
  .mark.stall, .key.stall { --c: #f472b6; background: repeating-linear-gradient(90deg, var(--c) 0 3px, #500724 3px 6px); }
  .mark.left { background: none; border: 1px solid var(--c); box-shadow: none; }
  .mark.left .stop { background: none; }
  .mark.left .arrival { min-width: 0; }
  /* a light cap: several events, and no room to write how many */
  .mark.packed::after { content: ''; position: absolute; top: 0; left: 0; width: min(100%, 6px); height: 3px; background: #f9fafb; border-bottom: 1px solid #111827; }
  .key.packed { width: 4px; background: #9ca3af; border-top: 3px solid #f9fafb; }
  .mark.selected { outline: 2px solid #f9fafb; outline-offset: 1px; z-index: 1; }
  .n { position: absolute; left: calc(100% + 2px); top: 50%; transform: translateY(-50%); color: #d1d5db; font-size: 9px; line-height: 1; white-space: nowrap; }

  .overlay { position: absolute; inset: 0 0 0 calc(var(--label) + var(--gap)); pointer-events: none; }
  .cursor { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #f9fafb; opacity: .85; }
  .ticks { display: flex; justify-content: space-between; margin-left: calc(var(--label) + var(--gap)); color: #9ca3af; font-size: 10px; }
  /* equal boxes keep the middle label at the middle whatever the others' width */
  .ticks span { flex: 1 1 0; }
  .ticks span:nth-child(2) { text-align: center; }
  .ticks span:last-child { text-align: right; }

  .text { margin: 0; color: #d1d5db; }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 0; padding: 0; list-style: none; color: #9ca3af; font-size: 10px; }
  .legend li { display: inline-flex; align-items: center; gap: 5px; }
  .legend b { font-weight: 400; color: #d1d5db; }
  .key { display: inline-flex; align-items: flex-end; width: 14px; height: 10px; box-sizing: border-box; }
  .key .arrival { width: 100%; }
  .key.left { border: 1px solid #d1d5db; border-radius: 1px; }
  /* narrow: each label goes above its row, and the plots take the whole width */
  @container timeline (max-width: 560px) {
    .rows { gap: 5px; }
    .row { grid-template-columns: minmax(0, 1fr); gap: 1px; }
    /* over the cursor, which would otherwise cross out the label */
    .label { position: relative; z-index: 1; justify-self: start; padding-right: 4px; background: #1f2937; }
    .overlay { inset: 0; }
    .ticks { margin-left: 0; }
  }
</style>
