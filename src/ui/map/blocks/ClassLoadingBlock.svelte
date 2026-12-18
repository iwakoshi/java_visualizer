<script lang="ts">
  import { AOT_REJECTED_WARNING } from '../../../engine/constants';
  import type { LaneId, Scenario } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { initWindows } from '../classInit';
  import { stepStatus } from '../progress';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  type Loader = Scenario['classes'][number]['loader'];
  const LOADERS: Loader[] = ['bootstrap', 'platform', 'app'];

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const counts = $derived.by(() => {
    const loaded = new Set(st.loadedClasses);
    return LOADERS.map((loader) => {
      const all = jv.scenario.classes.filter((c) => c.loader === loader);
      return { loader, total: all.length, loaded: all.filter((c) => loaded.has(c.name)).length };
    });
  });
  const latest = $derived(st.loadedClasses.at(-1)?.split('.').at(-1) ?? null);
  /** Runtime startup work a traditional framework does here. */
  const step = $derived.by(() => {
    const k = st.activeSegment?.kind;
    return k === 'cl.scan' || k === 'reflection' ? k : null;
  });

  // ---- zoom: timeline-static data, derived once per timeline ----
  const PHASES = ['load', 'verify', 'prepare', 'init'] as const;
  const laneTl = $derived(jv.timeline.lanes.find((l) => l.lane === lane) ?? null);
  /** Run ms of each cl.load, in load order. */
  const loadTimes = $derived(laneTl?.events.filter((e) => e.kind === 'cl.load').map((e) => e.t) ?? []);
  /** Classes the JVM took from the AOT cache (loaded and linked at boot). */
  const fromCache = $derived(new Set(laneTl?.events.filter((e) => e.kind === 'cl.load' && String(e.data.source ?? '').startsWith('aot-cache')).map((e) => e.data.class as string) ?? []));
  /** The JVM prints the rejection at boot, so it is only shown once the run phase has started. */
  const cacheRejected = $derived(jv.state.phase === 'run' && (laneTl?.events.some((e) => e.kind === 'aot.rejected') ?? false));
  const inits = $derived(laneTl ? initWindows(laneTl) : []);
  const loaderOf = $derived(new Map(jv.scenario.classes.map((c) => [c.name, c.loader])));
  /** Startup work of a traditional framework, whose cost grows with the number of beans. */
  const runtimeSegs = $derived(laneTl?.segments.filter((x) => x.phase === 'run' && x.block === 'classloading'
    && (x.kind === 'cl.scan' || x.kind === 'reflection' || x.kind === 'di.wire')) ?? []);
  const runtimeTotal = $derived(runtimeSegs.reduce((a, x) => a + (x.end - x.start), 0));
  const fmt = (n: number) => Math.round(n).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
  const short = (name: string) => name.split('.').at(-1) ?? name;

  // ---- zoom: clock-dependent bits ----
  /** Load/link phase the latest loaded class is in, until the next class loads; init has its own time (initWindows). */
  const phaseIdx = $derived.by(() => {
    const i = st.loadedClasses.length - 1;
    if (i < 0 || jv.state.phase !== 'run') return -1;
    const from = loadTimes[i];
    const to = loadTimes[i + 1] ?? from + (from - (loadTimes[i - 1] ?? 0));
    const p = to > from ? (jv.state.simMs - from) / (to - from) : 1;
    return Math.min(PHASES.length - 1, Math.max(0, Math.floor(p * PHASES.length)));
  });
  function phaseState(i: number, k: number): { on: boolean; now: boolean } {
    const ms = jv.state.simMs;
    if (PHASES[k] === 'init') return { on: ms >= inits[i].start, now: ms >= inits[i].start && ms < inits[i].end };
    if (fromCache.has(st.loadedClasses[i])) return { on: true, now: false };   // load and link were done at boot
    const last = i === st.loadedClasses.length - 1;
    return { on: !last || k <= phaseIdx, now: last && k === phaseIdx };
  }
  const runtime = $derived(runtimeSegs.map((seg) => ({ seg, ...stepStatus(seg, jv.state.phase, jv.state.simMs) })));
</script>

{#snippet mini()}
  {#if lane === 'native'}
    <p class="note">{t('map.buildTime', lang)}</p>
  {/if}
  <ul class="loaders">
    {#each counts as c (c.loader)}
      <li class:done={c.total > 0 && c.loaded === c.total} class:busy={c.loaded > 0 && c.loaded < c.total}>
        <span>{t(`map.loader.${c.loader}`, lang)}</span>
        <span class="n">{c.loaded}/{c.total}{c.total > 0 && c.loaded === c.total ? ' ✓' : ''}</span>
      </li>
    {/each}
  </ul>
  <div class="foot">
    {#if step}<span class="step" class:refl={step === 'reflection'}>{t(`seg.${step}`, lang)}</span>{/if}
    {#if latest}<code class="latest">→ {latest}</code>{/if}
  </div>
  <div class="phases">{t('map.clPhases', lang)}</div>
{/snippet}

{#if zoomed}
  <div class="zoom">
    <section class="box">
      <h4>{t('zoom.cl.tree', lang)}</h4>
      <ol class="tree">
        {#each counts as c, depth (c.loader)}
          <li style:margin-left="{depth * 16}px" class:busy={c.loaded > 0 && c.loaded < c.total} class:done={c.total > 0 && c.loaded === c.total}>
            <div class="lh"><span>{depth > 0 ? '└ ' : ''}{t(`map.loader.${c.loader}`, lang)}</span><span class="n">{c.loaded}/{c.total}</span></div>
            <div class="names">
              {#each st.loadedClasses.filter((n) => loaderOf.get(n) === c.loader) as n (n)}<code title={n}>{short(n)}</code>{/each}
            </div>
          </li>
        {/each}
      </ol>
      <p class="note">{t('zoom.cl.delegation', lang)}</p>
    </section>

    <section class="box">
      <h4>{t('zoom.cl.order', lang)}</h4>
      {#if st.loadedClasses.length}
        <ol class="order">
          {#each st.loadedClasses as n, i (n)}
            {@const last = i === st.loadedClasses.length - 1}
            <li class:last>
              <span class="idx">{i + 1}</span><code title={n}>{n}</code>
              {#if fromCache.has(n)}<span class="cache" data-testid="from-cache">{t('zoom.cl.fromCache', lang)}</span>{/if}
              <span class="phases">
                {#each PHASES as ph, k (ph)}
                  {@const s = phaseState(i, k)}
                  <span class="ph" class:on={s.on} class:now={s.now} data-phase={ph} data-on={s.on}>{t(`zoom.cl.phase.${ph}`, lang)}</span>
                {/each}
              </span>
            </li>
          {/each}
        </ol>
      {:else}
        <p class="none">{t('zoom.cl.none', lang)}</p>
      {/if}
      <p class="note">{t('zoom.cl.phasesNote', lang)}</p>
      {#if fromCache.size}<p class="note">{t('zoom.cl.fromCacheNote', lang)}</p>{/if}
    </section>

    {#if cacheRejected}
      <section class="box warn" data-testid="cl-cache-rejected">
        <code>{AOT_REJECTED_WARNING}</code>
        <p class="note">{t('zoom.cl.cacheRejected', lang)}</p>
      </section>
    {/if}

    {#if runtimeSegs.length}
      <section class="box cost" data-testid="cl-runtime-cost">
        <h4>{t('zoom.cl.runtimeCost', lang)} · {jv.timeline.params.beans} {t('zoom.cl.beans', lang)} · {fmt(runtimeTotal)} ms</h4>
        {#each runtime as r (r.seg.kind)}
          <div class="crow {r.status}">
            <span class="cl">{t(`seg.${r.seg.kind as 'cl.scan' | 'reflection' | 'di.wire'}.full`, lang)}</span>
            <span class="cbar" style:flex-grow={(r.seg.end - r.seg.start) / runtimeTotal}>
              <span class={r.seg.kind.replace('.', '-')} style:width="{Math.round(r.progress * 100)}%"></span>
            </span>
            <span class="ms">{fmt(r.seg.end - r.seg.start)} ms</span>
          </div>
        {/each}
      </section>
    {:else if lane === 'quarkus-jvm'}
      <p class="note">{t('zoom.cl.noScan', lang)}</p>
    {/if}
  </div>
{:else}
  {@render mini()}
{/if}

<style>
  .note { margin: 0 0 4px; color: #fb7185; font-size: 10.5px; }
  .loaders { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
  .loaders li { display: flex; justify-content: space-between; gap: 6px; padding: 1px 5px; border-radius: 4px; background: #111827; color: #9ca3af; }
  .loaders li.busy { color: #e5e7eb; box-shadow: inset 3px 0 0 #60a5fa; }
  .loaders li.done { color: #34d399; }
  .n { font-variant-numeric: tabular-nums; }
  .foot { display: flex; align-items: center; gap: 6px; min-height: 18px; margin-top: 3px; }
  .step { background: #fbbf24; color: #0b1120; border-radius: 4px; padding: 0 5px; font-weight: 600; font-size: 10px; }
  .step.refl { background: #fcd34d; }
  .latest { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; color: #e5e7eb; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .phases { color: #6b7280; font-size: 10px; }
  .zoom { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr); gap: 10px; font-size: 13px; color: #e5e7eb; }
  .box { background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 8px 10px; min-width: 0; }
  h4 { margin: 0 0 6px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #9ca3af; }
  .zoom code { font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; }
  .tree { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .tree li { border-left: 3px solid #374151; padding-left: 6px; }
  .tree li.busy { border-color: #60a5fa; }
  .tree li.done { border-color: #34d399; }
  .lh { display: flex; justify-content: space-between; gap: 6px; }
  .names { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 2px; }
  .names code { background: #1f2937; border-radius: 3px; padding: 0 4px; color: #d1d5db; }
  .order { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; max-height: 300px; overflow: auto; }
  .order li { display: flex; align-items: center; gap: 6px; min-width: 0; color: #9ca3af; }
  .order li.last { color: #e5e7eb; }
  .order code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .idx { flex: none; width: 2.5ch; text-align: right; color: #6b7280; font-size: 11px; }
  .phases { flex: none; display: flex; gap: 2px; }
  .ph { font-size: 10px; border-radius: 3px; padding: 0 4px; background: #1f2937; color: #6b7280; }
  .ph.on { background: #34d39933; color: #34d399; }
  .ph.now { background: #60a5fa; color: #0b1120; font-weight: 600; }
  .order li:not(.last) .phases { opacity: .55; }
  .cache { flex: none; background: #2dd4bf33; color: #5eead4; border-radius: 3px; padding: 0 4px; font-size: 10px; }
  .warn { grid-column: 1 / -1; border-color: #fcd34d88; }
  .warn > code { color: #fcd34d; }
  .none { margin: 0; color: #6b7280; }
  .note { margin: 6px 0 0; color: #6b7280; font-size: 11.5px; line-height: 1.4; }
  .zoom > .note { grid-column: 1 / -1; margin: 0; }
  .cost { grid-column: 1 / -1; display: grid; gap: 4px; }
  .crow { display: flex; align-items: center; gap: 8px; color: #9ca3af; }
  .crow.active { color: #e5e7eb; }
  .cl { flex: none; width: 34%; font-size: 12px; }
  .cbar { flex-basis: 0; height: 10px; border-radius: 3px; background: #1f2937; overflow: hidden; }
  .cbar span { display: block; height: 100%; }
  .cbar .cl-scan { background: #fbbf24; }
  .cbar .reflection { background: #fcd34d; }
  .cbar .di-wire { background: #fde68a; }
  .ms { flex: none; margin-left: auto; font-variant-numeric: tabular-nums; font-size: 12px; }
  @container map (max-width: 640px) {
    .zoom { grid-template-columns: minmax(0, 1fr); }
  }
</style>
