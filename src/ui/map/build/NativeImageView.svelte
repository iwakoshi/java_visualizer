<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import Panel from '../../panels/Panel.svelte';
  import { stepStatus } from '../progress';

  let { lane }: { lane: LaneId } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
  /** native-image runs only in the native lane's build; other lanes still see what it does, with a note. */
  const segs = $derived(jv.timeline.lanes.find((l) => l.lane === 'native')?.segments ?? []);
  const analysisSeg = $derived(segs.find((x) => x.kind === 'native.analysis') ?? null);
  const compileSeg = $derived(segs.find((x) => x.kind === 'native.compile') ?? null);
  /** Methods the app runs are, by definition, reachable from main. */
  const reachable = $derived(jv.scenario.hotMethods.map((h) => h.id));

  const analysis = $derived(analysisSeg ? stepStatus(analysisSeg, jv.state.phase, jv.state.simMs) : null);
  const compile = $derived(compileSeg ? stepStatus(compileSeg, jv.state.phase, jv.state.simMs) : null);
  /** How many of the reachable methods the analysis has found so far. */
  const found = $derived(analysis ? Math.ceil(analysis.progress * reachable.length) : 0);
</script>

{#snippet bar(s: { status: 'pending' | 'active' | 'done'; progress: number } | null)}
  {#if s}
    <div class="status {s.status}">
      <span>{t(`zoom.status.${s.status}`, lang)}</span>
      <span class="bar"><span style:width="{Math.round(s.progress * 100)}%"></span></span>
    </div>
  {/if}
{/snippet}

<Panel title={t('block.native-image', lang)} color="#fb7185" icon="build" testid="build-view-native-image">
  <div class="view">
    {#if lane !== 'native'}<p class="note">{t('zoom.ni.onlyNative', lang)}</p>{/if}

    <section class:on={analysis?.status === 'active'}>
      <h4>{t('zoom.ni.reach', lang)}</h4>
      {@render bar(analysis)}
      <p>{t('zoom.ni.reachText', lang)}</p>
      <ul class="tree">
        <li class="root"><code>main</code></li>
        {#each reachable as m, i (m)}
          <li class:found={i < found}><code>{m}()</code></li>
        {/each}
        <li class="more" class:found={analysis?.status === 'done'}>{t('zoom.ni.reachMore', lang)}</li>
      </ul>
    </section>

    <section class:on={analysis?.status === 'active'}>
      <h4>{t('zoom.ni.init', lang)}</h4>
      <p>{t('zoom.ni.initText', lang)}</p>
    </section>

    <section class:on={compile?.status === 'active'}>
      <h4>{t('zoom.ni.compile', lang)}</h4>
      {@render bar(compile)}
      <p>{t('zoom.ni.compileText', lang)}</p>
      <p class="pgo">{t('zoom.ni.pgo', lang)}</p>
    </section>
  </div>
</Panel>

<style>
  .view { display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
  .note { margin: 0; color: #9ca3af; font-size: 12px; }
  section { background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 8px 10px; transition: border-color .3s; }
  section.on { border-color: #fb7185; }
  h4 { margin: 0 0 4px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #fb7185; }
  p { margin: 4px 0 0; max-width: 75ch; line-height: 1.45; }
  .pgo { color: #fcd34d; font-size: 12px; }
  .status { display: flex; flex-direction: column; gap: 3px; color: #9ca3af; font-size: 12px; max-width: 420px; }
  .status.active { color: #e5e7eb; }
  .bar { height: 5px; border-radius: 3px; background: #0b1120; overflow: hidden; }
  .bar span { display: block; height: 100%; background: #fb7185; }
  .tree { list-style: none; margin: 6px 0 0; padding: 0 0 0 4px; display: grid; gap: 2px; }
  .tree li { padding-left: 14px; position: relative; color: #6b7280; transition: color .3s; }
  .tree li::before { content: '└'; position: absolute; left: 0; color: #4b5563; }
  .tree li.root { padding-left: 0; color: #e5e7eb; }
  .tree li.root::before { content: none; }
  .tree li.found { color: #34d399; }
  .tree .more { font-size: 12px; }
  code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
  @media (prefers-reduced-motion: reduce) { section, .tree li { transition: none; } }
</style>
