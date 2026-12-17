<script lang="ts" module>
  import type { Lang } from '../../i18n/types';
  import type { Segment } from '../../engine/types';

  /** Kinds the engine emits as segments, plus the warm-up tier labels. */
  type SegKey =
    | 'javac.parse' | 'ap.round' | 'javac.emit' | 'augment.generate' | 'native.analysis' | 'native.compile'
    | 'aot.train' | 'aot.create' | 'jvm.boot' | 'native.boot' | 'cl.scan' | 'reflection' | 'di.wire' | NonNullable<Segment['label']>;

  /** Color per kind of work (global constraints); warm-up segments are colored by their tier label. */
  const COLORS: Record<SegKey, string> = {
    'javac.parse': '#93c5fd', 'javac.emit': '#93c5fd', 'ap.round': '#c4b5fd', 'augment.generate': '#f472b6',
    'native.analysis': '#fb7185', 'native.compile': '#fb7185', 'aot.train': '#38bdf8', 'aot.create': '#7dd3fc',
    'jvm.boot': '#64748b', 'native.boot': '#64748b', 'cl.scan': '#fbbf24', 'reflection': '#fcd34d', 'di.wire': '#fde68a',
    interp: '#9ca3af', c1: '#22d3ee', c2: '#a78bfa', warm: '#34d399', aot: '#34d399',
  };
  const DARK_BG = new Set<string>(['#64748b']);

  /** Point events (cl.load, ready, jit.*) never become segments, so a segment's kind is always a SegKey. */
  const segKey = (s: Segment): SegKey => s.label ?? (s.kind as SegKey);

  /** Startup work a traditional framework does at runtime; grouped under one label because each piece is too narrow to name. */
  const STARTUP_WORK = new Set<Segment['kind']>(['cl.scan', 'reflection', 'di.wire']);

  /** First run of ≥ 2 contiguous runtime-startup segments, or null (Quarkus JVM only has di.wire). */
  function startupGroup(segments: Segment[]): { start: number; end: number } | null {
    let i = segments.findIndex((s) => STARTUP_WORK.has(s.kind));
    if (i < 0) return null;
    let j = i;
    while (j + 1 < segments.length && STARTUP_WORK.has(segments[j + 1].kind)) j++;
    return j > i ? { start: segments[i].start, end: segments[j].end } : null;
  }

  /** Simulated duration for people: "850 ms", "1,2 s". */
  export function fmtMs(ms: number, lang: Lang): string {
    if (ms < 1000) return `${Math.round(ms)} ms`;
    return `${(ms / 1000).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: 1 })} s`;
  }
</script>

<script lang="ts">
  import type { BlockId, LaneId, Phase } from '../../engine/types';
  import { STORY_BUILD_MS, STORY_TOTAL_MS, toStory } from '../../engine/timescale';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';

  let { lane, phase, segments, readyMs, onZoom }: {
    lane: LaneId; phase: Phase;
    /** This lane's segments of `phase`. */
    segments: Segment[];
    /** Run ms at which the lane serves requests; marked on the run bar. */
    readyMs?: number;
    onZoom: (target: { lane: LaneId; block: BlockId }) => void;
  } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
  const from = $derived(phase === 'build' ? 0 : STORY_BUILD_MS);
  const to = $derived(phase === 'build' ? STORY_BUILD_MS : STORY_TOTAL_MS);
  const pct = (storyMs: number) => ((storyMs - from) / (to - from)) * 100;

  const items = $derived(segments.map((s) => {
    const a = toStory(s.phase, s.start, jv.timeline);
    const b = toStory(s.phase, s.end, jv.timeline);
    const key = segKey(s);
    const full = t(`seg.${key}.full`, lang);
    return {
      s, left: pct(a), width: pct(b) - pct(a), color: COLORS[key],
      short: t(`seg.${key}`, lang),
      full,
      title: `${full} · ${fmtMs(s.end - s.start, lang)} — ${t('compare.zoomHint', lang)}`,
    };
  }));

  const group = $derived.by(() => {
    const g = phase === 'run' ? startupGroup(segments) : null;
    if (!g) return null;
    const left = pct(toStory('run', g.start, jv.timeline));
    const secs = ((g.end - g.start) / 1000).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return { left, width: pct(toStory('run', g.end, jv.timeline)) - left, text: `${t('compare.startupGroup', lang)} · ${secs} s` };
  });

  const ms = $derived(jv.clock.storyMs);
  const cursorIn = $derived(phase === 'build' ? ms < STORY_BUILD_MS : ms >= STORY_BUILD_MS);
  const ready = $derived(readyMs === undefined ? null : pct(toStory('run', readyMs, jv.timeline)));
</script>

<div class="bar" class:grouped={group !== null} data-testid="lane-bar" data-phase={phase}>
  {#each items as it, i (i)}
    <button
      type="button"
      class="seg"
      class:dark={DARK_BG.has(it.color)}
      style:left="{it.left}%"
      style:width="{it.width}%"
      style:background={it.color}
      title={it.title}
      aria-label={it.full}
      data-testid="segment"
      data-lane={lane}
      data-kind={it.s.kind}
      data-label={it.s.label}
      onclick={() => onZoom({ lane, block: it.s.block })}
    ><span class="txt">{it.short}</span></button>
  {/each}
  {#if group}
    <span class="group" style:left="{group.left}%" style:width="{group.width}%" style:pointer-events="none"
      data-testid="startup-group">
      <span class="group-txt">{group.text}</span>
    </span>
  {/if}
  {#if ready !== null}
    <span class="ready" style:left="{ready}%" data-testid="ready-marker" aria-hidden="true"><span class="ready-txt">{t('compare.ready', lang)}</span></span>
  {/if}
  {#if cursorIn}
    <span class="cursor" style:left="{pct(ms)}%" data-testid="lane-cursor" aria-hidden="true"></span>
  {/if}
</div>

<style>
  .bar {
    position: relative; height: 24px; border-radius: 4px;
    background: #111827; outline: 1px solid #1f2937;
  }
  .seg {
    position: absolute; top: 0; bottom: 0; min-width: 1px; padding: 0; margin: 0; border: 0;
    border-right: 1px solid #0b1120; overflow: hidden; cursor: pointer;
    display: flex; align-items: center; justify-content: center;
    color: #111827; font: inherit; font-size: 10px; white-space: nowrap;
    container-type: inline-size;
  }
  .seg.dark { color: #e5e7eb; }
  .seg:hover { filter: brightness(1.15); }
  .seg:focus-visible { outline: 2px solid #e5e7eb; outline-offset: -2px; z-index: 2; }
  .txt { overflow: hidden; text-overflow: ellipsis; padding: 0 3px; }
  /* Too narrow for any readable label: the title still has the full name. */
  @container (max-width: 26px) { .txt { display: none; } }
  .bar.grouped { margin-bottom: 24px; }
  /* Bracket under the grouped segments; never takes clicks from them. */
  .group {
    position: absolute; top: calc(100% + 2px); height: 4px;
    border: 1px solid #fcd34d; border-top: 0; border-radius: 0 0 2px 2px;
  }
  .group-txt {
    position: absolute; top: 5px; left: 0; font-size: 9px; line-height: 1; color: #fcd34d; white-space: nowrap;
  }
  .ready {
    position: absolute; top: -4px; bottom: -4px; width: 2px; margin-left: -1px;
    background: #e5e7eb; pointer-events: none; z-index: 1;
  }
  .ready-txt {
    position: absolute; bottom: 100%; left: 3px; font-size: 9px; line-height: 1; color: #e5e7eb;
    white-space: nowrap; text-shadow: 0 0 2px #0b1120;
  }
  .cursor {
    position: absolute; top: -5px; bottom: -5px; width: 2px; margin-left: -1px;
    background: #f9fafb; box-shadow: 0 0 0 1px #0b1120; pointer-events: none; z-index: 3;
  }
</style>
