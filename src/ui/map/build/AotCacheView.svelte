<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { methodIds } from '../../../engine/throughput';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import Panel from '../../panels/Panel.svelte';
  import { stepStatus } from '../progress';

  let { lane }: { lane: LaneId } = $props();

  const BUILD_CMD = 'java -XX:AOTCacheOutput=app.aot -cp app.jar …';
  const RUN_CMD = 'java -XX:AOTCache=app.aot -cp app.jar …';

  const jv = getJv();
  const lang = $derived(jv.lang);
  /** The training happens only in the traditional-aot lane's build; other lanes still see what it does, with a note. */
  const segs = $derived(jv.timeline.lanes.find((l) => l.lane === 'traditional-aot')?.segments ?? []);
  const trainSeg = $derived(segs.find((x) => x.kind === 'aot.train') ?? null);
  const createSeg = $derived(segs.find((x) => x.kind === 'aot.create') ?? null);
  const train = $derived(trainSeg ? stepStatus(trainSeg, jv.state.phase, jv.state.simMs) : null);
  const create = $derived(createSeg ? stepStatus(createSeg, jv.state.phase, jv.state.simMs) : null);
  const classCount = $derived(jv.scenario.classes.length);
  const profileCount = $derived(methodIds(jv.scenario).length);
</script>

{#snippet bar(s: { status: 'pending' | 'active' | 'done'; progress: number } | null)}
  {#if s}
    <div class="status {s.status}">
      <span>{t(`zoom.status.${s.status}`, lang)}</span>
      <span class="bar"><span style:width="{Math.round(s.progress * 100)}%"></span></span>
    </div>
  {/if}
{/snippet}

<Panel title={t('block.aot-cache', lang)} color="#2dd4bf" icon="build" testid="build-view-aot-cache">
  <div class="view">
    {#if lane !== 'traditional-aot'}<p class="note">{t('zoom.aot.onlyAot', lang)}</p>{/if}

    <section class:on={train?.status === 'active'}>
      <h4>{t('zoom.aot.train', lang)}</h4>
      {@render bar(train)}
      <p>{t('zoom.aot.trainText', lang)}</p>
      <pre><code>{BUILD_CMD}</code></pre>
      <p class="rec">{t('zoom.aot.recorded', lang)}: <b>{classCount}</b> {t('zoom.aot.classes', lang)}, <b>{profileCount}</b> {t('zoom.aot.profiles', lang)}</p>
      <p class="recnote">{t('zoom.aot.recordedNote', lang)}</p>
    </section>

    <section class:on={create?.status === 'active'}>
      <h4>{t('zoom.aot.create', lang)}</h4>
      {@render bar(create)}
      <p>{t('zoom.aot.createText', lang)}</p>
    </section>

    <section>
      <h4>{t('zoom.aot.run', lang)}</h4>
      <p>{t('zoom.aot.runText', lang)}</p>
      <pre><code>{RUN_CMD}</code></pre>
      <p class="nocode">{t('zoom.aot.noCode', lang)}</p>
    </section>
  </div>
</Panel>

<style>
  .view { display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
  .note { margin: 0; color: #9ca3af; font-size: 12px; }
  section { background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 8px 10px; transition: border-color .3s; }
  section.on { border-color: #2dd4bf; }
  h4 { margin: 0 0 4px; font-size: 11px; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; color: #2dd4bf; }
  p { margin: 4px 0 0; max-width: 75ch; line-height: 1.45; }
  .rec b { color: #2dd4bf; font-variant-numeric: tabular-nums; }
  .recnote { color: #9ca3af; font-size: 12px; }
  .nocode { color: #fcd34d; font-size: 12px; }
  pre { margin: 6px 0 0; padding: 6px 8px; background: #0b1120; border-radius: 6px; overflow-x: auto; }
  code { font-family: ui-monospace, Menlo, monospace; font-size: 12px; }
  .status { display: flex; flex-direction: column; gap: 3px; color: #9ca3af; font-size: 12px; max-width: 420px; }
  .status.active { color: #e5e7eb; }
  .bar { height: 5px; border-radius: 3px; background: #0b1120; overflow: hidden; }
  .bar span { display: block; height: 100%; background: #2dd4bf; }
  @media (prefers-reduced-motion: reduce) { section { transition: none; } }
</style>
