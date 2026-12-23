<script lang="ts" module>
  import { stopsApp } from '../../engine/gcSummary';
  import type { LaneId, TimelineEvent } from '../../engine/types';

  /** A column of pause marks: viewBox x (1 unit wide) and the share of its time spent paused. */
  export interface PauseColumn { col: number; share: number }

  /**
   * Bins a lane's stops (run-phase gc.* events with data.pause, and ZGC allocation stalls) into 1-unit x columns: one entry per occupied column,
   * with the paused share of that column (Σ of the pauses' overlap with it, in x units, capped at 1). A pause too short
   * to span a unit still marks the column it starts in. Sorted by column.
   */
  export function pauseColumns(events: TimelineEvent[], xOf: (runMs: number) => number): PauseColumn[] {
    const share = new Map<number, number>();
    for (const e of events) {
      if (e.phase !== 'run' || !e.kind.startsWith('gc.') || !stopsApp(e)) continue;
      const x0 = xOf(e.t);
      const x1 = Math.max(x0, xOf(e.t + Number(e.data.durationMs)));
      const first = Math.floor(x0);
      for (let c = first; c < Math.max(x1, first + 1); c++) {
        share.set(c, (share.get(c) ?? 0) + Math.max(0, Math.min(x1, c + 1) - Math.max(x0, c)));
      }
    }
    return [...share].sort((a, b) => a[0] - b[0]).map(([col, s]) => ({ col, share: Math.min(1, s) }));
  }

  /** Opacity of a mark: the square root of its paused share lifts rare pauses a little, with a faint floor. */
  export const markOpacity = (share: number) => Math.max(0.08, Math.min(1, Math.sqrt(share)));

  /**
   * Top of the chart and height of the thread pool ceiling, in req/s. A ceiling up to 5% above the highest curve joins
   * the scale; further up it would flatten the curves, so it gets no line, unless the pool is what limits a curve
   * (`poolBound`): the gap is then the CPU time per request, which the ceiling leaves out.
   */
  export function chartScale(highest: number, ceiling: number | null, poolBound = false): { max: number; line: number | null } {
    const line = ceiling !== null && (poolBound || ceiling <= 1.05 * highest) ? ceiling : null;
    return { max: Math.max(highest, line ?? 0), line };
  }

  /** Lane colors of the chart and the lane toggles; native (long dashes), traditional (dots) and traditional + AOT cache (dash-dot) are drawn dashed. */
  export const LANE_COLORS: Record<LaneId, string> = {
    traditional: '#fbbf24', 'traditional-aot': '#38bdf8', 'quarkus-jvm': '#f472b6', native: '#fb7185',
  };
</script>

<script lang="ts">
  import { reachesC2 } from '../../engine/bets';
  import { APP_POOL_THREADS } from '../../engine/constants';
  import { poolCapacityRps, poolCeilingRps } from '../../engine/threads';
  import type { LaneTimeline } from '../../engine/types';
  import { STARTUP_SIM_MS, STORY_BUILD_MS, STORY_TOTAL_MS, toStory } from '../../engine/timescale';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import { fmtMs } from './LaneBar.svelte';

  let { lanes }: { lanes: LaneTimeline[] } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);

  const W = 1000;
  const H = 120;

  const xOf = (runMs: number) => ((toStory('run', runMs, jv.timeline) - STORY_BUILD_MS) / (STORY_TOTAL_MS - STORY_BUILD_MS)) * W;
  const highest = $derived(Math.max(1, ...lanes.flatMap((l) => l.throughput.map((p) => p.rps))));
  /** What the pool of platform threads can serve; with virtual threads it stays as a reference. */
  const ceiling = $derived(poolCeilingRps(jv.timeline.params.ioMs));
  /**
   * Drawn lanes whose capacity ends the run at the pool limit rather than the CPU's. Like the curves, this is about
   * capacity, so the load does not matter. The limit is infinite, never reached, with virtual threads or no wait.
   */
  const poolBound = $derived(lanes.filter((l) => {
    const last = l.samples.at(-1);
    return last !== undefined && last.liveRps >= poolCapacityRps(jv.timeline.params, last.cpuUs);
  }).length);
  const scale = $derived(chartScale(highest, ceiling, poolBound > 0));
  const yOf = (rps: number) => H - (rps / scale.max) * (H - 8);

  /** One point per ~half viewBox unit is plenty: thousands of samples would only bloat the DOM. */
  function points(l: LaneTimeline): string {
    const out: string[] = [];
    let lastX = -Infinity;
    l.throughput.forEach((p, i) => {
      const x = xOf(p.t);
      if (x - lastX < 0.5 && i !== l.throughput.length - 1) return;
      lastX = x;
      out.push(`${x.toFixed(1)},${yOf(p.rps).toFixed(1)}`);
    });
    return out.join(' ');
  }

  /** Traditional is drawn last, dashed, so it stays visible where it overlaps Quarkus JVM at peak; the dash-dot AOT cache lane goes just before it. */
  const DRAW_ORDER: LaneId[] = ['native', 'quarkus-jvm', 'traditional-aot', 'traditional'];
  const DASH: Record<LaneId, string | undefined> = { native: '5 3', 'quarkus-jvm': undefined, 'traditional-aot': '6 2 1 2', traditional: '2 3' };
  const lines = $derived(
    [...lanes].sort((a, b) => DRAW_ORDER.indexOf(a.lane) - DRAW_ORDER.indexOf(b.lane)).map((l) => ({ lane: l.lane, points: points(l) })),
  );
  /**
   * Pause marks: each visible lane on its own thin row at the bottom (lane k at y = H − 3·(k + 1), 2 units high), one
   * mark per occupied x column, darker where the column is more paused, so a mostly paused lane reads darker than ZGC.
   */
  const MARK_ROW = 3;
  const MARK_H = 2;
  const marks = $derived(
    lanes.flatMap((l, k) =>
      pauseColumns(l.events, xOf).map((c) => ({ lane: l.lane, x: c.col, y: H - MARK_ROW * (k + 1), share: c.share })),
    ),
  );
  const cursorX = $derived(
    jv.clock.storyMs <= STORY_BUILD_MS ? 0 : ((jv.clock.storyMs - STORY_BUILD_MS) / (STORY_TOTAL_MS - STORY_BUILD_MS)) * W,
  );
  const ticks = $derived([0, STARTUP_SIM_MS, jv.timeline.runEndMs].map((ms) => ({ ms, left: (xOf(ms) / W) * 100 })));
  const fmtRps = (n: number) => Math.round(n).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
  const ceilingText = $derived(ceiling === null ? null
    : t('compare.ceiling', lang).replace('{n}', fmtRps(APP_POOL_THREADS)).replace('{x}', fmtRps(ceiling))
      + (poolBound === 0 ? '' : t(poolBound === lanes.length ? 'compare.ceiling.limit' : 'compare.ceiling.limitSome', lang)));
  /** What the JIT settings change in the curves, said only when they are not the default and a drawn lane runs C2. */
  const jitText = $derived.by(() => {
    const p = jv.timeline.params;
    if (!reachesC2(p) || lanes.every((l) => l.lane === 'native')) return null;
    if (!p.inlining) return t('compare.jit.noInline', lang);
    return p.itemTypes === 3 ? t('compare.jit.types3', lang) : null;
  });
</script>

<div class="chart" data-testid="throughput-chart">
  <div class="axis-y">
    <span class="name">{t('compare.rps', lang)}</span>
    <span class="max">{fmtRps(scale.max)}</span>
  </div>
  <div class="plot">
    <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" role="img" aria-label={t('compare.rps', lang)}>
      <line class="grid" x1={xOf(STARTUP_SIM_MS)} x2={xOf(STARTUP_SIM_MS)} y1="0" y2={H} />
      {#if scale.line !== null}
        <line class="ceiling" data-testid="pool-ceiling" x1="0" x2={W} y1={yOf(scale.line)} y2={yOf(scale.line)} />
      {/if}
      {#each lines as l (l.lane)}
        <polyline
          fill="none" stroke={LANE_COLORS[l.lane]} stroke-width={l.lane === 'quarkus-jvm' ? 3 : 2}
          vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-dasharray={DASH[l.lane]}
          points={l.points} data-lane={l.lane}
        />
      {/each}
      {#each marks as m (m.lane + ':' + m.x)}
        <rect class="gc-mark" data-testid="gc-mark" data-lane={m.lane} data-share={m.share.toFixed(4)}
          x={m.x} y={m.y} width="1" height={MARK_H} fill={LANE_COLORS[m.lane]} opacity={markOpacity(m.share).toFixed(3)}
        ><title>{t('compare.gc.mark', lang)} · {(m.share * 100).toFixed(m.share < 0.1 ? 1 : 0)}%</title></rect>
      {/each}
      <rect class="future" x={cursorX} y="0" width={W - cursorX} height={H} />
      <line class="cursor" data-testid="chart-cursor" x1={cursorX} x2={cursorX} y1="0" y2={H} vector-effect="non-scaling-stroke" />
    </svg>
    <div class="ticks" aria-hidden="true">
      {#each ticks as tk (tk.ms)}<span style:left="{tk.left}%">{tk.ms === 0 ? '0 s' : fmtMs(tk.ms, lang)}</span>{/each}
    </div>
  </div>
  {#if ceilingText}
    <p class="ceiling-text" class:keyed={scale.line !== null} data-testid="pool-ceiling-text">{ceilingText}</p>
  {/if}
  {#if jitText}
    <p class="jit-text" data-testid="jit-text">{jitText}</p>
  {/if}
</div>

<style>
  .chart { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 6px; align-items: stretch; }
  .axis-y { display: flex; flex-direction: column; justify-content: space-between; color: #9ca3af; font-size: 11px; }
  .max { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #d1d5db; }
  .plot { min-width: 0; }
  svg { display: block; width: 100%; height: 120px; background: #111827; border-radius: 4px; }
  .grid { stroke: #374151; stroke-dasharray: 3 3; vector-effect: non-scaling-stroke; }
  .ceiling { stroke: #d1d5db; stroke-width: 1; stroke-dasharray: 10 4; vector-effect: non-scaling-stroke; }
  .future { fill: #0b1120; opacity: .6; }
  .cursor { stroke: #f9fafb; stroke-width: 2; }
  .ticks { position: relative; height: 14px; font-size: 10px; color: #6b7280; }
  .ticks span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .ticks span:first-child { transform: none; }
  .ticks span:last-child { transform: translateX(-100%); }
  /* below the plot, in its column: never over the curves */
  .ceiling-text, .jit-text { grid-column: -2 / -1; margin: 0; min-width: 0; color: #d1d5db; font-size: 11px; line-height: 1.4; overflow-wrap: anywhere; }
  .ceiling-text.keyed::before { content: ''; display: inline-block; width: 24px; margin-right: 6px; border-top: 1px dashed #d1d5db; vertical-align: middle; }
  @container compare (max-width: 560px) {
    .chart { grid-template-columns: minmax(0, 1fr); }
    .axis-y { flex-direction: row; gap: 8px; }
  }
</style>
