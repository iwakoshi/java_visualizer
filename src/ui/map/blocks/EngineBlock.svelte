<script lang="ts">
  import type { LaneId, MethodState } from '../../../engine/types';
  import { cacheAccepted } from '../../../engine/lanes';
  import { computeFlags, activeProcessorCount, ciCompilerCount } from '../../../flags/rules';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { codeCachePct, counterZones, latestAt, pendingCompiler, tier3Entries, type Compiler } from '../jitView';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  type TierLabel = 'interp' | 'c1' | 'c2' | 'aot';
  const tierLabel = (tier: MethodState['tier']): TierLabel =>
    tier === 'aot' ? 'aot' : tier === 0 ? 'interp' : tier === 4 ? 'c2' : 'c1';
  /** Run ms a deopt stays flagged as just-happened (its animation plays meanwhile). */
  const DEOPT_RECENT_MS = 6000;

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const params = $derived(jv.timeline.params);
  const named = $derived(jv.scenario.hotMethods.map((h) => {
    const m = st.methods.find((x) => x.id === h.id);
    return { hot: h, id: h.id, tier: m?.tier ?? 0, label: tierLabel(m?.tier ?? 0), invocations: m?.invocations ?? 0, compiling: m?.compiling ?? false, profiled: m?.profiled ?? false };
  }));
  const codeCache = $derived(codeCachePct(st.methods));
  const fmt = (n: number) => Math.round(n).toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');

  // ---- zoom: timeline-static data, derived once per timeline ----
  const laneTl = $derived(jv.timeline.lanes.find((l) => l.lane === lane) ?? null);
  /** Per named method: when it entered tier 3 (and its count then), and when it was deoptimized. */
  const history = $derived(new Map(jv.scenario.hotMethods.map((h) => [h.id, {
    tier3: laneTl ? tier3Entries(laneTl, h.id) : [],
    deopts: laneTl?.events.filter((e) => e.kind === 'jit.deopt' && e.data.method === h.id).map((e) => ({ t: e.t })) ?? [],
  }])));
  const ci = $derived(ciCompilerCount(activeProcessorCount(params), params));
  const flags = $derived(computeFlags(params).filter((f) => f.area === 'jit'));
  const namedIds = $derived(new Set(jv.scenario.hotMethods.map((h) => h.id)));

  // ---- zoom: clock-dependent bits ----
  const runMs = $derived(jv.state.phase === 'run' ? jv.state.simMs : -1);
  const rows = $derived(named.map((m) => {
    const h = history.get(m.id);
    const base = h ? latestAt(h.tier3, runMs)?.base ?? 0 : 0;
    const deopt = h ? latestAt(h.deopts, runMs) : null;
    return {
      ...m,
      zones: counterZones(m, base, params),
      deopt,
      deoptRecent: deopt !== null && runMs - deopt.t < DEOPT_RECENT_MS,
    };
  }));
  const queues = $derived.by(() => {
    const q: Record<Compiler, { named: string[]; others: number }> = { c1: { named: [], others: 0 }, c2: { named: [], others: 0 } };
    for (const m of st.methods) {
      if (!m.compiling || m.tier === 'aot') continue;
      const c = q[pendingCompiler(m.tier, params)];
      if (namedIds.has(m.id)) c.named.push(m.id); else c.others++;
    }
    return q;
  });
  const compiled = $derived.by(() => {
    const done = st.methods.filter((m) => m.tier !== 0);
    return { named: done.filter((m) => namedIds.has(m.id)), others: done.filter((m) => !namedIds.has(m.id)).length };
  });
  type Flow = { label: 'zoom.jit.flowProfile' | 'zoom.jit.flowNoProfile' | null; steps: readonly ('t0' | 't1' | 't2' | 't3' | 't4')[] };
  /** Tier paths a method can take; with the cache accepted, a method has the training profile until it deopts, then goes the usual way. */
  const flows = $derived.by((): Flow[] => {
    if (!params.tieredCompilation) return [{ label: null, steps: ['t0', 't4'] }];
    if (params.tieredStopAtLevel === 1) return [{ label: null, steps: ['t0', 't1'] }];
    if (cacheAccepted(lane, params)) return [
      { label: 'zoom.jit.flowProfile', steps: ['t0', 't2', 't4'] },
      { label: 'zoom.jit.flowNoProfile', steps: ['t0', 't3', 't4'] },
    ];
    return [{ label: null, steps: ['t0', 't3', 't4'] }];
  });
  const countersNote = $derived(!params.tieredCompilation ? 'zoom.jit.countersNoTiered' as const
    : params.tieredStopAtLevel === 1 ? 'zoom.jit.countersStopAt1' as const
    : cacheAccepted(lane, params) ? 'zoom.jit.countersNoteProfile' as const : 'zoom.jit.countersNote' as const);
</script>

{#snippet codeCacheBar()}
  <div class="cc">
    <span>{t('map.codeCache', lang)}</span>
    <span class="bar" role="img" aria-label="{t('map.codeCache', lang)} {codeCache}%"><span style:width="{codeCache}%"></span></span>
    <span class="pct">{codeCache}%</span>
  </div>
{/snippet}

{#if zoomed}
  <div class="zoom">
    <section class="box" data-testid="engine-counters">
      <h4>{t('zoom.jit.counters', lang)}</h4>
      <ul class="rows">
        {#each rows as m (m.id)}
          <li data-testid="engine-method-{m.id}" class:recent={m.deoptRecent}>
            <div class="mh">
              <code>{m.id}()</code>
              <span class="tier {m.label}">{t(`seg.${m.label}`, lang)}</span>
              {#if m.profiled}<span class="prof" data-testid="profile-badge">{t('zoom.jit.profileFromCache', lang)}</span>{/if}
              {#if m.compiling}<span class="q">{t('zoom.jit.queue', lang)}</span>{/if}
              <span class="calls">{fmt(m.invocations)} {t('map.calls', lang)}</span>
            </div>
            <div class="counter">
              {#each m.zones as z, i (i)}
                <span class="zone" style:flex-grow={z.share}><span class="fill" class:c2={i === 1 || !params.tieredCompilation} style:width="{Math.round(z.fill * 100)}%"></span></span>
              {/each}
            </div>
            <div class="marks" data-testid="counter-marks">
              {#each m.zones as z, i (i)}
                <span style:flex-grow={z.share}>{z.threshold}</span>
              {/each}
            </div>
            {#if m.tier === 4 && (m.hot.inlines?.length || m.hot.escapeAnalysis)}
              <div class="badges">
                {#each m.hot.inlines ?? [] as callee (callee)}<span class="badge">{t('zoom.jit.inlined', lang)} {callee}</span>{/each}
                {#if m.hot.escapeAnalysis}<span class="badge">{t('zoom.jit.escape', lang)}</span>{/if}
              </div>
            {/if}
            {#if m.deopt}
              <div class="deopt"><span class="arrow" aria-hidden="true">↩</span> {t('zoom.jit.deopt', lang)} <span class="dim">({(m.deopt.t / 1000).toFixed(1)} s): {t('zoom.jit.deoptBack', lang)}</span></div>
            {/if}
          </li>
        {/each}
      </ul>
      <p class="note">{t(countersNote, lang)}</p>
    </section>

    <section class="box">
      <h4>{t('zoom.jit.tiers', lang)}</h4>
      {#each flows as fl (fl.steps.join())}
        {#if fl.label}<div class="dim flowlabel">{t(fl.label, lang)}</div>{/if}
        <div class="flow">
          {#each fl.steps as f, i (f)}
            {#if i > 0}<span class="to" aria-hidden="true">→</span>{/if}
            <span class="tier {f === 't0' ? 'interp' : f === 't4' ? 'c2' : 'c1'}">{t(`zoom.jit.${f}`, lang)}</span>
          {/each}
        </div>
      {/each}
      {#each (['c1', 'c2'] as const) as c (c)}
        {#if ci[c] > 0}
          <div class="queue {c}" data-testid="jit-queue-{c}">
            <div class="qh">{c.toUpperCase()} · {ci[c]} {t(ci[c] === 1 ? 'zoom.jit.thread' : 'zoom.jit.threads', lang)} · {t('zoom.jit.queue', lang)}: <b>{queues[c].named.length + queues[c].others}</b></div>
            <div class="chips">
              {#each queues[c].named as id (id)}<code class="chip">{id}()</code>{/each}
              {#if queues[c].others}<span class="chip more">+{queues[c].others} {t('zoom.jit.others', lang)}</span>{/if}
              {#if !queues[c].named.length && !queues[c].others}<span class="dim">{t('zoom.jit.queueEmpty', lang)}</span>{/if}
            </div>
          </div>
        {/if}
      {/each}
    </section>

    <section class="box">
      <h4>{t('map.codeCache', lang)}</h4>
      {@render codeCacheBar()}
      <ul class="cached">
        {#each compiled.named as m (m.id)}
          <li><span class="tier {tierLabel(m.tier)}">{t(`seg.${tierLabel(m.tier)}`, lang)}</span> <code>{m.id}()</code></li>
        {/each}
        {#if compiled.others}<li class="dim">+{compiled.others} {t('zoom.jit.others', lang)}</li>{/if}
      </ul>
      <p class="note">{t('zoom.jit.codeCacheNote', lang)}</p>
    </section>

    <p class="flags">
      {#each flags as f (f.flag)}<code>-XX:{f.flag === 'TieredCompilation' ? (f.value === 'true' ? '+' : '-') + f.flag : `${f.flag}=${f.value}`}</code>{/each}
    </p>
  </div>
{:else}
  {#if lane === 'native'}
    <p class="mnote">{t('map.buildTime', lang)}</p>
  {/if}
  <ul class="methods">
    {#each named as m (m.id)}
      <li>
        <span class="tier {m.label}">{t(`seg.${m.label}`, lang)}</span>
        {#if m.profiled}<span class="prof" data-testid="profile-badge" title={t('zoom.jit.profileFromCache', lang)} aria-label={t('zoom.jit.profileFromCache', lang)}>P</span>{/if}
        <code>{m.id}()</code>
        <span class="calls">{m.compiling ? t('map.compiling', lang) : `${fmt(m.invocations)} ${t('map.calls', lang)}`}</span>
      </li>
    {/each}
  </ul>
  {#if lane !== 'native'}{@render codeCacheBar()}{/if}
{/if}

<style>
  .mnote { margin: 0 0 4px; color: #fb7185; font-size: 10.5px; }
  .methods { list-style: none; margin: 0; padding: 0; display: grid; gap: 3px; }
  .methods li { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .tier { flex: none; min-width: 42px; text-align: center; border-radius: 4px; padding: 0 4px; font-size: 10px; font-weight: 600; color: #0b1120; transition: background-color .3s; }
  .tier.interp { background: #9ca3af; }
  .tier.c1 { background: #22d3ee; }
  .tier.c2 { background: #a78bfa; }
  .prof { flex: none; background: #2dd4bf33; color: #5eead4; border-radius: 4px; padding: 0 5px; font-size: 10px; }
  .flowlabel { font-size: 11px; }
  .tier.aot { background: #34d399; }
  code { font-family: ui-monospace, Menlo, monospace; font-size: 10.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .calls { margin-left: auto; flex: none; color: #9ca3af; font-size: 10px; font-variant-numeric: tabular-nums; }
  .cc { display: flex; align-items: center; gap: 6px; margin-top: 6px; color: #9ca3af; font-size: 10px; }
  .cc .bar { flex: 1; height: 7px; border-radius: 4px; background: #111827; overflow: hidden; }
  .cc .bar span { display: block; height: 100%; background: #a78bfa; transition: width .3s; }
  .pct { font-variant-numeric: tabular-nums; }

  .zoom { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, .9fr); gap: 10px; font-size: 13px; color: #e5e7eb; }
  .box { background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 8px 10px; min-width: 0; }
  h4 { margin: 0 0 6px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #9ca3af; }
  .zoom code { font-size: 12px; }
  .zoom .tier { font-size: 11px; padding: 1px 6px; }
  .zoom .calls { font-size: 11px; }
  .zoom .cc { font-size: 11px; }
  .rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  .rows li { border-radius: 6px; padding: 2px 4px; }
  .rows li.recent { animation: deopt 1s ease-in-out 3; }
  @keyframes deopt { 50% { background: #fca5a533; } }
  .mh { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
  .q { color: #fcd34d; font-size: 11px; }
  .counter { display: flex; gap: 2px; height: 8px; margin-top: 4px; }
  .zone { flex-basis: 0; background: #1f2937; border-radius: 3px; overflow: hidden; }
  .fill { display: block; height: 100%; background: #22d3ee; transition: width .3s; }
  .fill.c2 { background: #a78bfa; }
  .marks { display: flex; gap: 2px; color: #9ca3af; font-size: 10.5px; font-variant-numeric: tabular-nums; }
  .marks span { flex-basis: 0; text-align: right; }
  .badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
  .badge { background: #a78bfa33; color: #c4b5fd; border: 1px solid #a78bfa88; border-radius: 4px; padding: 0 6px; font-size: 11.5px; }
  .deopt { margin-top: 4px; color: #fca5a5; font-size: 12px; }
  .arrow { display: inline-block; }
  .recent .arrow { animation: back 1s ease-in-out 3; }
  @keyframes back { 50% { transform: translateX(-4px); } }
  .dim { color: #9ca3af; }
  .note { margin: 8px 0 0; color: #6b7280; font-size: 11px; line-height: 1.4; }
  .flow { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-bottom: 8px; }
  .to { color: #6b7280; }
  .queue { border-left: 3px solid #22d3ee; padding: 2px 0 2px 8px; margin-top: 6px; }
  .queue.c2 { border-color: #a78bfa; }
  .qh { font-size: 12px; color: #9ca3af; }
  .qh b { color: #e5e7eb; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 3px; }
  .chip { background: #1f2937; border-radius: 4px; padding: 0 5px; font-size: 11.5px; }
  .chip.more { color: #9ca3af; }
  .cached { list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 3px; }
  .flags { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 0; color: #c4b5fd; }
  @container map (max-width: 720px) {
    .zoom { grid-template-columns: minmax(0, 1fr); }
  }
  @media (prefers-reduced-motion: reduce) {
    .rows li.recent, .recent .arrow { animation: none; }
    .fill, .tier, .cc .bar span { transition: none; }
  }
</style>
