<script lang="ts">
  import type { C2Facts, HotMethod, LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { c2View, objectMbPerS, type SeenType } from '../c2View';
  import { fmtFixed } from '../jitView';

  let { lane, hot }: { lane: LaneId; hot: HotMethod & { c2: C2Facts } } = $props();

  /** Smallest rate shown as a number (two decimals). */
  const MIN_SHOWN_MB_PER_S = 0.01;

  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const params = $derived(jv.timeline.params);
  const laneTl = $derived(jv.timeline.lanes.find((l) => l.lane === lane)!);
  const view = $derived(c2View(laneTl, hot, params, jv.state.phase === 'run' ? jv.state.simMs : -1));

  /** 'Item.price' → 'price': the virtual call as the source writes it. */
  const virtualName = $derived(hot.c2.virtualCall.slice(hot.c2.virtualCall.lastIndexOf('.') + 1));
  /** C2 profiles 2 receiver types per call: with a third one it keeps the virtual call. */
  const virtual = $derived(view.inlined && view.known >= 3);
  const targets = $derived(view.inlined && !virtual ? hot.c2.receivers.slice(0, view.known).map((r) => `${r.className}.${virtualName}`) : []);
  const callTag = $derived(view.inlined ? 'zoom.c2.inlined' as const : 'zoom.c2.call' as const);

  /** Why there is no tree to show. */
  const noTree = $derived.by(() => {
    if (view.status === 'noC2') return 'zoom.c2.noC2' as const;
    if (view.status === 'waiting') return 'zoom.c2.waiting' as const;
    const tier = st.methods.find((m) => m.id === hot.id)?.tier ?? 0;
    return tier === 0 ? 'zoom.c2.deopted' as const : 'zoom.c2.deoptedC1' as const;
  });

  /** Whether a listed type undid a bet: only then is there discarded code and a recovery to speak of. */
  const deopted = $derived(view.seen.some((s) => s.outcome === 'deopt'));

  const allocated = $derived.by(() => {
    const mb = objectMbPerS(hot.c2.object.bytes, Math.min(params.load, st.rps));
    return t('zoom.c2.allocated', lang)
      .replace('{n}', String(hot.c2.object.bytes))
      .replace('{x}', mb < MIN_SHOWN_MB_PER_S ? `< ${fmtFixed(MIN_SHOWN_MB_PER_S, 2, lang)}` : `≈ ${fmtFixed(mb, 2, lang)}`);
  });

  /** What the arrival of the `i`-th type did to the C2 code, if there is something to say. */
  function effect(s: SeenType, i: number) {
    if (s.reason) return `zoom.c2.${s.reason}` as const;
    if (s.outcome === 'noBet') return 'zoom.c2.noBet' as const;
    // with C1 only there is no C2 compile for the type to be ahead of
    if (s.outcome === 'beforeC2' && view.status !== 'noC2') return i === 1 ? 'zoom.c2.beforeC2.2' as const : 'zoom.c2.beforeC2.3' as const;
    return null;
  }
</script>

<section class="panel" data-testid="c2-panel">
  <h4>{t('zoom.c2.title', lang)} <code>{hot.id}()</code></h4>
  <div class="cols">
    <div class="col">
      <h5>{t('zoom.c2.tree', lang)}</h5>
      {#if view.status === 'compiled'}
        <ul class="tree" data-testid="c2-tree">
          <li>
            <code>{hot.method}()</code> <span class="dim">{hot.c2.bytes} bytes</span>
            <ul>
              {#each hot.c2.calls as call (call)}
                <li><code>{call}()</code> <span class="tag" class:in={view.inlined}>{t(callTag, lang)}</span></li>
              {/each}
              <li>
                <code>{virtualName}()</code>
                {#if virtual}
                  <span class="tag">{t('zoom.c2.virtual', lang)}</span>
                {:else}
                  {#if !view.inlined}<span class="tag">{t('zoom.c2.call', lang)}</span>{/if}
                  <span class="dim">{t(view.known === 1 ? 'zoom.c2.knownOne' : 'zoom.c2.known', lang).replace('{n}', String(view.known))}</span>
                {/if}
                {#if targets.length}
                  <ul>
                    {#each targets as target (target)}
                      <li><code>{target}()</code> <span class="tag in">{t('zoom.c2.inlined', lang)}</span></li>
                    {/each}
                  </ul>
                {/if}
              </li>
            </ul>
          </li>
        </ul>
      {:else}
        <p>{t(noTree, lang)}</p>
      {/if}
    </div>

    <div class="col">
      <h5>{t('zoom.c2.object', lang)}</h5>
      <p><code>{hot.c2.object.name}</code> <span class="dim">· {hot.c2.object.bytes} bytes</span></p>
      {#if view.eliminated}
        <p>{t('zoom.c2.eliminated', lang)}</p>
      {:else if st.ready}
        <p>{allocated} <span class="dim">({t('zoom.c2.allocatedNote', lang)})</span></p>
      {/if}

      {#if view.seen.length}
        <h5 class="next">{t('zoom.c2.types', lang)}</h5>
        <ul class="seen">
          {#each view.seen as s, i (s.className)}
            {@const why = effect(s, i)}
            <li>
              <span class="at">{fmtFixed(s.t / 1000, 1, lang)} s</span>
              <div>
                <code>{s.className}</code>
                {#if why}<span>{t(why, lang)}</span>{/if}
                {#if s.reason}<code class="reason">{s.reason}</code>{/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  </div>
  {#if deopted}<p class="note">{#if params.inlining}{t('zoom.c2.callers', lang)}{' '}{/if}{t('zoom.c2.onlyTotal', lang)}</p>{/if}
  <p class="note">
    {t('zoom.c2.tryIt', lang)}
    <code>-Xlog:deoptimization=debug</code> · <code>-XX:+UnlockDiagnosticVMOptions -XX:+PrintInlining</code>
  </p>
</section>

<style>
  .panel { grid-column: 1 / -1; background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 8px 10px; min-width: 0; }
  h4, h5 { margin: 0 0 6px; font-size: 11px; font-weight: 600; color: #9ca3af; }
  h4 { letter-spacing: .04em; text-transform: uppercase; }
  h4 code { text-transform: none; letter-spacing: normal; color: #e5e7eb; }
  h5.next { margin-top: 10px; }
  code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; overflow-wrap: anywhere; }
  p { margin: 0 0 4px; line-height: 1.4; }
  .cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; }
  .col { min-width: 0; }
  .dim { color: #9ca3af; }
  .tree, .tree ul, .seen { list-style: none; margin: 0; padding: 0; }
  .tree ul { margin-left: 5px; padding-left: 10px; border-left: 1px solid #4b5563; }
  .tree li { margin-top: 3px; }
  .tag { border: 1px solid #4b5563; border-radius: 4px; padding: 0 5px; font-size: 11px; color: #d1d5db; }
  .tag.in { background: #a78bfa33; border-color: #a78bfa88; color: #c4b5fd; }
  .seen { display: grid; gap: 4px; }
  .seen li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; line-height: 1.4; }
  .at { min-width: 44px; text-align: right; color: #9ca3af; font-variant-numeric: tabular-nums; }
  .reason { color: #c4b5fd; }
  .note { margin: 8px 0 0; color: #9ca3af; font-size: 11px; }
  .note code { font-size: 11px; color: #c4b5fd; }
  @container map (max-width: 720px) {
    .cols { grid-template-columns: minmax(0, 1fr); }
  }
</style>
