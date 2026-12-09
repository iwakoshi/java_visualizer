<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { motionAllowed } from '../../motion';
  import { activeMethod, activeMethodId, cursorLine, isExecuting } from '../activeMethod';
  import { stepStatus } from '../progress';

  let { lane, zoomed = false }: { lane: LaneId; zoomed?: boolean } = $props();

  const motion = motionAllowed();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const methodId = $derived(activeMethodId(jv.scenario, st.lastEvents));
  const am = $derived(activeMethod(jv.scenario, methodId));
  const executing = $derived(isExecuting(jv.state, lane));
  /** The highlighted line (execution cursor once the lane is ready): a primitive, so only a line change touches the DOM. */
  const at = $derived(cursorLine(am, jv.clock.storyMs, motion, executing));
  const instructions = $derived((am?.bytecode?.instructions ?? []).map((x) => {
    const [op, comment] = x.text.split(' //');
    return { ...x, op, comment: comment === undefined ? null : `//${comment}` };
  }));
  /** Miniature: the cursor line's instructions first, then the ones that follow. */
  const shown = $derived.by(() => {
    const i = Math.max(0, instructions.findIndex((x) => x.line === at));
    return instructions.slice(i, i + 5);
  });
  /** The javac step running now, during the build phase. */
  const step = $derived.by(() => {
    const k = st.activeSegment?.kind;
    return k === 'javac.parse' || k === 'ap.round' || k === 'javac.emit' ? k : null;
  });

  // ---- zoom: scenario/timeline-static data, derived once per timeline ----
  /** The lane's javac segments in order (parse, one per AP round, emit); AP segments pair with apRounds by index. */
  const javacSegs = $derived(jv.timeline.lanes.find((l) => l.lane === lane)?.segments.filter((x) => x.block === 'javac') ?? []);
  const rounds = $derived(jv.scenario.apRounds);
  const sourceNames = $derived(jv.scenario.sources.map((f) => f.path.split('/').at(-1) ?? f.path));
  const methodLines = $derived.by(() => {
    const code = am?.source?.code.split('\n') ?? [];
    if (!am?.lines.length) return [];
    const from = Math.max(1, Math.min(...am.lines) - 1);
    const to = Math.min(code.length, Math.max(...am.lines) + 1);
    return code.slice(from - 1, to).map((text, i) => ({ n: from + i, text }));
  });

  // ---- zoom: clock-dependent bits ----
  const steps = $derived(javacSegs.map((seg) => ({ seg, ...stepStatus(seg, jv.state.phase, jv.state.simMs) })));
  /** Index (into apRounds) of the latest round that has started, or -1. */
  const roundIdx = $derived(steps.filter((x) => x.seg.kind === 'ap.round' && x.status !== 'pending').length - 1);
  /** Every AP round with its state: done rounds keep their annotations and generated code on screen. */
  const apRounds = $derived(rounds.map((r, i) => ({
    ...r, status: steps.filter((x) => x.seg.kind === 'ap.round')[i]?.status ?? 'pending',
  })));
  const generatedSoFar = $derived(rounds.slice(0, roundIdx + 1).flatMap((r) => r.generated.map((g) => ({
    name: g.path.split('/').at(-1) ?? g.path, round: r.round,
  }))));
  const fileName = (path: string) => path.split('/').at(-1) ?? path;
  const stepLabel = (kind: string, apIndex: number) =>
    kind === 'javac.parse' ? t('zoom.javac.parse', lang)
      : kind === 'javac.emit' ? t('zoom.javac.emit', lang)
        : `AP ${t('zoom.javac.round', lang)} ${rounds[apIndex]?.round ?? apIndex + 1}`;
</script>

{#if zoomed}
  <div class="zoom">
    <section class="pipe" aria-label={t('zoom.javac.pipeline', lang)}>
      <h4>{t('zoom.javac.pipeline', lang)}</h4>
      <ol>
        {#each steps as s, i (i)}
          {@const apIndex = steps.slice(0, i).filter((x) => x.seg.kind === 'ap.round').length}
          <li class="st {s.status}" class:ap={s.seg.kind === 'ap.round'} title={t(`zoom.status.${s.status}`, lang)}>
            {stepLabel(s.seg.kind, apIndex)}
            <span class="bar"><span style:width="{Math.round(s.progress * 100)}%"></span></span>
          </li>
        {/each}
      </ol>
    </section>

    <div class="cols">
      <section class="ap" data-testid="javac-ap" aria-label={t('zoom.ap.title', lang)}>
        <h4>{t('zoom.ap.title', lang)}</h4>
        {#if roundIdx < 0}<p class="dim">{t('zoom.ap.waiting', lang)}</p>{/if}
        <ol class="rounds">
          {#each apRounds as r, i (r.round)}
            <li class="round {r.status}" class:current={i === roundIdx} data-testid="ap-round" data-status={r.status}>
              <div class="rh">{t('zoom.javac.round', lang)} {r.round} · {t(`zoom.status.${r.status}`, lang)}</div>
              {#if r.status !== 'pending'}
                <p class="dim">{t(i === 0 ? 'zoom.ap.input1' : 'zoom.ap.inputN', lang)}</p>
                <div class="lbl">{t('zoom.ap.annotations', lang)}</div>
                {#if r.annotations.length}
                  <div class="chips">{#each r.annotations as a (a)}<code class="chip">@{a}</code>{/each}</div>
                {:else}
                  <p class="dim">{t('zoom.ap.noAnnotations', lang)}</p>
                {/if}
                <div class="lbl">{t('zoom.ap.generated', lang)}</div>
                {#each r.generated as g (g.path)}
                  <div class="gen">
                    <code class="gname">+ {fileName(g.path)}</code>
                    <pre>{g.code}</pre>
                  </div>
                {:else}
                  <p class="dim">{t('zoom.ap.none', lang)}</p>
                {/each}
                {#if i === apRounds.length - 1}<p class="final">{t('zoom.ap.final', lang)}</p>{/if}
              {/if}
            </li>
          {/each}
        </ol>
      </section>

      <section class="files" aria-label={t('zoom.javac.files', lang)}>
        <h4>{t('zoom.javac.files', lang)}</h4>
        <ul>
          {#each sourceNames as f (f)}<li><code>{f}</code></li>{/each}
          {#each generatedSoFar as g (g.name)}
            <li class="new"><code>{g.name}</code> <span class="tag">{t('zoom.javac.generated', lang)} · {t('zoom.javac.round', lang)} {g.round}</span></li>
          {/each}
        </ul>
      </section>
    </div>

    <div class="cols sbs">
      <section data-testid="javac-source" aria-label={t('block.source', lang)}>
        <h4>{am?.source ? fileName(am.source.path) : ''} · <code>{am?.hot.className}.{am?.hot.method}()</code></h4>
        <div class="code">
          {#each methodLines as l (l.n)}
            <div class="ln" class:hl={l.n === at} data-active={l.n === at} data-line={l.n}><span class="no">{l.n}</span>{l.text}</div>
          {/each}
        </div>
      </section>
      <section data-testid="javac-bytecode" aria-label={t('zoom.bytecode', lang)}>
        <h4>{t('zoom.bytecode', lang)}</h4>
        <div class="code bc">
          {#each instructions as x (x.offset)}
            <div class="ins" class:hl={x.line === at} data-active={x.line === at} data-line={x.line}>
              <span class="off">{x.offset}:</span>{x.op}{#if x.comment}<span class="cmt"> {x.comment}</span>{/if}
            </div>
          {/each}
        </div>
      </section>
    </div>
    <p class="dim">{t(executing ? 'zoom.cursor' : 'zoom.mapping', lang)}</p>
  </div>
{:else}
  <div class="meth">
    <code>{am ? `${am.hot.className}.${am.hot.method}()` : ''}</code>
    {#if step}<span class="step" class:ap={step === 'ap.round'}>{t(`seg.${step}`, lang)}</span>{/if}
  </div>
  <div class="bc mini">
    {#each shown as x (x.offset)}
      <div class="ins" class:hl={x.line === at} data-active={x.line === at} data-line={x.line}><span class="off">{x.offset}</span>{x.op}</div>
    {/each}
  </div>
{/if}

<style>
  .meth { display: flex; align-items: center; justify-content: space-between; gap: 6px; color: #9ca3af; font-size: 10px; margin-bottom: 2px; }
  .meth code { font-family: ui-monospace, Menlo, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .step { flex: none; background: #93c5fd; color: #0b1120; border-radius: 4px; padding: 0 5px; font-weight: 600; }
  .step.ap { background: #c4b5fd; }
  .bc { font-family: ui-monospace, Menlo, monospace; line-height: 1.5; color: #fbbf24; }
  .bc.mini { font-size: 10.5px; }
  .ins { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; border-radius: 3px; transition: background-color .2s; }
  .ins.hl, .ln.hl { background: #2563eb55; }
  .off { display: inline-block; width: 3.5ch; color: #6b7280; }
  .zoom { display: flex; flex-direction: column; gap: 10px; font-size: 13px; color: #e5e7eb; }
  h4 { margin: 0 0 6px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #93c5fd; }
  h4 code { text-transform: none; letter-spacing: 0; color: #e5e7eb; }
  .pipe ol { display: flex; flex-wrap: wrap; gap: 6px; margin: 0; padding: 0; list-style: none; }
  .st { display: flex; flex-direction: column; gap: 3px; min-width: 92px; padding: 4px 8px; border-radius: 6px; background: #111827; border: 1px solid #374151; color: #9ca3af; font-size: 12px; }
  .st.active { border-color: #93c5fd; color: #e5e7eb; }
  .st.ap.active { border-color: #c4b5fd; }
  .st.done { color: #e5e7eb; }
  .st .bar { height: 4px; border-radius: 2px; background: #1f2937; overflow: hidden; }
  .st .bar span { display: block; height: 100%; background: #93c5fd; }
  .st.ap .bar span { background: #c4b5fd; }
  .cols { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 10px; }
  .cols.sbs { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .cols > section { background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 8px 10px; min-width: 0; }
  .ap { border-color: #c4b5fd66 !important; }
  .ap h4 { color: #c4b5fd; }
  .dim { margin: 0 0 4px; color: #9ca3af; font-size: 12px; }
  .lbl { margin: 6px 0 3px; color: #9ca3af; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .chip { font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; background: #1f2937; border-radius: 4px; padding: 1px 6px; color: #c4b5fd; }
  .rounds { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  .round { border: 1px solid #374151; border-radius: 6px; padding: 4px 8px; }
  .round.pending { opacity: .5; }
  .round.current { border-color: #c4b5fd; box-shadow: 0 0 0 1px #c4b5fd55; }
  .rh { font-size: 12px; font-weight: 600; color: #c4b5fd; }
  .gen { border-left: 3px solid #c4b5fd; padding-left: 8px; margin-top: 2px; }
  .gname { font-family: ui-monospace, Menlo, monospace; color: #c4b5fd; font-weight: 600; }
  pre { margin: 4px 0 0; max-height: 180px; overflow: auto; font-size: 11.5px; line-height: 1.45; color: #d1d5db; background: #0b1120; border-radius: 6px; padding: 6px 8px; }
  .final { margin: 6px 0 0; color: #34d399; font-size: 12px; }
  .files ul { margin: 0; padding: 0; list-style: none; display: grid; gap: 2px; }
  .files code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
  .files .new code { color: #c4b5fd; }
  .tag { color: #9ca3af; font-size: 11px; }
  .code { font-family: ui-monospace, Menlo, monospace; font-size: 13px; line-height: 1.55; overflow-x: auto; }
  .ln { white-space: pre; border-radius: 3px; transition: background-color .2s; }
  .no { display: inline-block; width: 3ch; color: #6b7280; }
  .cmt { color: #6b7280; }
  @container map (max-width: 640px) {
    .cols, .cols.sbs { grid-template-columns: minmax(0, 1fr); }
  }
  @media (prefers-reduced-motion: reduce) { .ins, .ln { transition: none; } }
</style>
