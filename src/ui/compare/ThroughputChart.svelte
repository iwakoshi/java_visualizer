<script lang="ts" module>
  import type { LaneId } from '../../engine/types';

  /** Lane colors of the chart and the lane toggles; native (long dashes), traditional (dots) and traditional + AOT cache (dash-dot) are drawn dashed. */
  export const LANE_COLORS: Record<LaneId, string> = {
    traditional: '#fbbf24', 'traditional-aot': '#38bdf8', 'quarkus-jvm': '#f472b6', native: '#fb7185',
  };
</script>

<script lang="ts">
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
  const max = $derived(Math.max(1, ...lanes.flatMap((l) => l.throughput.map((p) => p.rps))));
  const yOf = (rps: number) => H - (rps / max) * (H - 8);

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
  /** One x per pause event (any gc.* event with data.pause). A single path per lane would hide the lane attribute, so one thin line per mark. */
  const marks = $derived(
    lanes.flatMap((l) =>
      l.events
        .filter((e) => e.phase === 'run' && e.kind.startsWith('gc.') && e.data.pause === true)
        .map((e) => ({ lane: l.lane, x: xOf(e.t) })),
    ),
  );
  const cursorX = $derived(
    jv.clock.storyMs <= STORY_BUILD_MS ? 0 : ((jv.clock.storyMs - STORY_BUILD_MS) / (STORY_TOTAL_MS - STORY_BUILD_MS)) * W,
  );
  const ticks = $derived([0, STARTUP_SIM_MS, jv.timeline.runEndMs].map((ms) => ({ ms, left: (xOf(ms) / W) * 100 })));
  const fmtRps = (n: number) => Math.round(n).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
</script>

<div class="chart" data-testid="throughput-chart">
  <div class="axis-y">
    <span class="name">{t('compare.rps', lang)}</span>
    <span class="max">{fmtRps(max)}</span>
  </div>
  <div class="plot">
    <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" role="img" aria-label={t('compare.rps', lang)}>
      <line class="grid" x1={xOf(STARTUP_SIM_MS)} x2={xOf(STARTUP_SIM_MS)} y1="0" y2={H} />
      {#each lines as l (l.lane)}
        <polyline
          fill="none" stroke={LANE_COLORS[l.lane]} stroke-width={l.lane === 'quarkus-jvm' ? 3 : 2}
          vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-dasharray={DASH[l.lane]}
          points={l.points} data-lane={l.lane}
        />
      {/each}
      {#each marks as m, i (i)}
        <line class="gc-mark" data-testid="gc-mark" data-lane={m.lane} x1={m.x} x2={m.x} y1={H - 10} y2={H}
          stroke={LANE_COLORS[m.lane]} vector-effect="non-scaling-stroke" />
      {/each}
      <rect class="future" x={cursorX} y="0" width={W - cursorX} height={H} />
      <line class="cursor" data-testid="chart-cursor" x1={cursorX} x2={cursorX} y1="0" y2={H} vector-effect="non-scaling-stroke" />
    </svg>
    <div class="ticks" aria-hidden="true">
      {#each ticks as tk (tk.ms)}<span style:left="{tk.left}%">{tk.ms === 0 ? '0 s' : fmtMs(tk.ms, lang)}</span>{/each}
    </div>
  </div>
</div>

<style>
  .chart { display: grid; grid-template-columns: 150px minmax(0, 1fr); gap: 6px; align-items: stretch; }
  .axis-y { display: flex; flex-direction: column; justify-content: space-between; color: #9ca3af; font-size: 11px; }
  .max { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #d1d5db; }
  .plot { min-width: 0; }
  svg { display: block; width: 100%; height: 120px; background: #111827; border-radius: 4px; }
  .grid { stroke: #374151; stroke-dasharray: 3 3; vector-effect: non-scaling-stroke; }
  .future { fill: #0b1120; opacity: .6; }
  .gc-mark { stroke-width: 1; opacity: .7; }
  .cursor { stroke: #f9fafb; stroke-width: 2; }
  .ticks { position: relative; height: 14px; font-size: 10px; color: #6b7280; }
  .ticks span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .ticks span:first-child { transform: none; }
  .ticks span:last-child { transform: translateX(-100%); }
  @container compare (max-width: 560px) {
    .chart { grid-template-columns: minmax(0, 1fr); }
    .axis-y { flex-direction: row; gap: 8px; }
  }
</style>
