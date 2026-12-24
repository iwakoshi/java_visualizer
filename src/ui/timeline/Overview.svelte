<script lang="ts">
  import { STARTUP_SIM_MS, STORY_BUILD_MS, STORY_TOTAL_MS, toSim, toStory } from '../../engine/timescale';
  import type { LaneTimeline } from '../../engine/types';
  import { t } from '../../i18n/i18n';
  import type { UiKey } from '../../i18n/strings';
  import { fmtMs } from '../compare/LaneBar.svelte';
  import { LANE_COLORS, markOpacity, pauseColumns } from '../compare/ThroughputChart.svelte';
  import { getJv } from '../context';
  import { fmtFixed } from '../map/jitView';
  import type { Page } from './window';

  let { lane, page }: { lane: LaneTimeline; page: Page } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
  const uid = $props.id();

  /** Few enough columns that a run full of pauses stays light. */
  const W = 400;
  const H = 60;
  const RUN_STORY_MS = STORY_TOTAL_MS - STORY_BUILD_MS;
  const STEP_MS = 1000;

  const runEndMs = $derived(jv.timeline.runEndMs);
  /** Where a run ms falls (0..1), on the scale of the Compare chart: the startup is stretched. */
  const frac = (runMs: number) => (toStory('run', Math.min(runMs, runEndMs), jv.timeline) - STORY_BUILD_MS) / RUN_STORY_MS;
  const pct = (runMs: number) => `${frac(runMs) * 100}%`;

  const curve = $derived.by(() => {
    const max = Math.max(1, ...lane.throughput.map((p) => p.rps));
    const out: string[] = [];
    let lastX = -Infinity;
    lane.throughput.forEach((p, i) => {
      const x = frac(p.t) * W;
      if (x - lastX < 1 && i !== lane.throughput.length - 1) return;
      lastX = x;
      out.push(`${x.toFixed(1)},${(H - 6 - (p.rps / max) * (H - 12)).toFixed(1)}`);
    });
    return out.join(' ');
  });
  const pauses = $derived(pauseColumns(lane.events, (ms) => frac(ms) * W));
  const deopts = $derived(lane.events.filter((e) => e.kind === 'jit.deopt'));
  /** What the lane does before it is ready; the warm-up segments that follow carry a label. */
  const phases = $derived(lane.segments.filter((s) => s.phase === 'run' && s.label === undefined));
  const ticks = $derived([0, STARTUP_SIM_MS, runEndMs]);

  // the clock moves on every frame: only the cursor and the value follow it
  const running = $derived(jv.state.phase === 'run');
  const now = $derived(running ? jv.state.simMs : 0);

  const seek = (runMs: number) => jv.clock.seek(toStory('run', Math.min(runEndMs, Math.max(0, runMs)), jv.timeline));

  let dragging = false;
  function seekTo(e: PointerEvent & { currentTarget: HTMLElement }) {
    const box = e.currentTarget.getBoundingClientRect();
    if (box.width === 0) return;
    const x = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
    seek(toSim(STORY_BUILD_MS + x * RUN_STORY_MS, jv.timeline).simMs);
  }
  function onpointerdown(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (e.button !== 0) return;
    dragging = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekTo(e);
  }
  function onkeydown(e: KeyboardEvent) {
    const winMs = page.to - page.from;
    const to: Record<string, number> = {
      ArrowRight: now + STEP_MS, ArrowUp: now + STEP_MS, ArrowLeft: now - STEP_MS, ArrowDown: now - STEP_MS,
      PageUp: now + winMs, PageDown: now - winMs, Home: 0, End: runEndMs,
    };
    if (!(e.key in to) || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    seek(to[e.key]);
  }
</script>

<div class="overview">
  <span class="title" id="{uid}-title">{t('timeline.overview', lang)}</span>
  <div class="plot" data-testid="timeline-overview" role="slider" tabindex="0" aria-labelledby="{uid}-title"
    aria-valuemin="0" aria-valuemax={runEndMs / 1000} aria-valuenow={Math.round(now / 100) / 10} aria-valuetext="{fmtFixed(now / 1000, 1, lang)} s"
    {onpointerdown} {onkeydown}
    onpointermove={(e) => { if (dragging) seekTo(e); }}
    onpointerup={() => (dragging = false)} onpointercancel={() => (dragging = false)}
  >
    {#each phases as s (s.start)}
      <span class="phase" data-testid="overview-phase" data-kind={s.kind} title={t(`seg.${s.kind}.full` as UiKey, lang)}
        style:left={pct(s.start)} style:width="{(frac(s.end) - frac(s.start)) * 100}%"></span>
    {/each}
    <svg viewBox="0 0 {W} {H}" preserveAspectRatio="none" aria-hidden="true">
      <polyline fill="none" stroke={LANE_COLORS[lane.lane]} stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" points={curve} />
      {#each pauses as p (p.col)}
        <rect data-testid="overview-gc" x={p.col} y={H - 5} width="1" height="5" opacity={Math.max(0.35, markOpacity(p.share)).toFixed(3)} />
      {/each}
    </svg>
    {#if lane.readyMs <= runEndMs}
      <span class="ready" class:flip={frac(lane.readyMs) > 0.8} data-testid="overview-ready" style:left={pct(lane.readyMs)}><small>{t('compare.ready', lang)}</small></span>
    {/if}
    {#each deopts as d (d.t)}
      <span class="deopt" data-testid="overview-deopt" style:left={pct(d.t)}></span>
    {/each}
    <span class="page" data-testid="timeline-overview-page" style:left={pct(page.from)} style:width="{(frac(page.to) - frac(page.from)) * 100}%"></span>
    {#if running}<span class="cursor" data-testid="timeline-overview-cursor" style:left={pct(now)}></span>{/if}
  </div>
  <div class="ticks" aria-hidden="true">
    {#each ticks as ms (ms)}<span style:left={pct(ms)}>{ms === 0 ? '0 s' : fmtMs(ms, lang)}</span>{/each}
  </div>
  <ul class="legend">
    <li><span class="key curve" style:--lane={LANE_COLORS[lane.lane]}></span>{t('compare.rps', lang)}</li>
    <li><span class="key gc"></span>{t('compare.gc.mark', lang)}</li>
    {#if deopts.length > 0}<li><span class="key diamond"></span>{t('timeline.row.deopt', lang)}</li>{/if}
    <li><span class="key startup"></span>{t('timeline.overview.startup', lang)}</li>
    <li><span class="key frame"></span>{t('timeline.overview.page', lang)}</li>
  </ul>
</div>

<style>
  .overview { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .title { color: #9ca3af; }
  .plot {
    position: relative; height: 60px; background: #111827; border-radius: 4px; cursor: pointer;
    /* a sideways drag moves the time; a vertical one still scrolls the page */
    touch-action: pan-y; user-select: none;
  }
  .plot:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }
  svg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
  rect { fill: #f97316; }
  .phase { position: absolute; top: 0; bottom: 0; background: #374151; border-right: 1px solid #111827; }
  .ready { position: absolute; top: 0; bottom: 0; border-left: 1px dashed #d1d5db; pointer-events: none; }
  .ready small { position: absolute; top: 2px; left: 3px; font-size: 9px; line-height: 1; color: #e5e7eb; text-shadow: 0 0 2px #0b1120; }
  .ready.flip small { left: auto; right: 4px; }
  .deopt {
    position: absolute; bottom: 9px; width: 7px; height: 7px; background: #fca5a5; border: 1px solid #111827;
    transform: translateX(-50%) rotate(45deg); pointer-events: none;
  }
  .page { position: absolute; top: 0; bottom: 0; min-width: 3px; border: 1px solid #f9fafb; border-radius: 2px; background: rgb(249 250 251 / .12); pointer-events: none; }
  .cursor { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #f9fafb; pointer-events: none; }
  .ticks { position: relative; height: 13px; font-size: 10px; color: #9ca3af; }
  .ticks span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
  .ticks span:first-child { transform: none; }
  .ticks span:last-child { transform: translateX(-100%); }
  .legend { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 0; padding: 0; list-style: none; color: #9ca3af; font-size: 10px; }
  .legend li { display: inline-flex; align-items: center; gap: 5px; }
  .key { flex: none; width: 14px; height: 10px; }
  .key.curve { height: 0; border-top: 2px solid var(--lane); }
  .key.gc { width: 2px; height: 5px; background: #f97316; }
  .key.diamond { width: 7px; height: 7px; background: #fca5a5; transform: rotate(45deg); }
  .key.startup { background: #374151; }
  .key.frame { border: 1px solid #f9fafb; border-radius: 2px; background: rgb(249 250 251 / .12); }
</style>
