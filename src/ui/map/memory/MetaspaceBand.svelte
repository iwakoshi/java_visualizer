<script lang="ts">
  import { METASPACE_BASE_MB, METASPACE_PER_BEAN_MB } from '../../../engine/constants';
  import { cacheAccepted } from '../../../engine/lanes';
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import Band from './Band.svelte';
  import FromBuild from './FromBuild.svelte';
  import { fmtMb, pct } from './format';

  let { lane }: { lane: LaneId } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const st = $derived(jv.state.lanes[lane]);
  const used = $derived(st.memory?.metaspaceMb ?? null);
  /** Metaspace once every class has loaded: the bar fills toward it. */
  const full = $derived(METASPACE_BASE_MB + METASPACE_PER_BEAN_MB * jv.timeline.params.beans);
  const appLoader = $derived(new Set(jv.scenario.classes.filter((c) => c.loader === 'app').map((c) => c.name)));
  const appClasses = $derived(st.loadedClasses.filter((c) => appLoader.has(c)).map((c) => c.split('.').at(-1) ?? c));
  const fromCache = $derived(cacheAccepted(lane, jv.timeline.params) && st.loadedClasses.length > 0);
</script>

<Band testid="mem-metaspace" title={t('mem.metaspace.title', lang)} value={used === null ? '' : `${fmtMb(used, lang)} ${t('mem.of', lang)} ~${fmtMb(full, lang)}`}
  caption={t('mem.metaspace.caption', lang)} href="https://docs.oracle.com/en/java/javase/25/docs/specs/man/java.html">
  {#if used === null}
    <FromBuild {lane} text={t('mem.metaspace.native', lang)} />
  {:else}
    <div class="bar" aria-hidden="true"><span style:width={pct(used, full)}></span></div>
    <div class="chips">
      <span class="lbl">{t('mem.metaspace.appClasses', lang)}:</span>
      {#each appClasses as c (c)}<span class="chip">{c}</span>{:else}<span class="none">—</span>{/each}
      {#if fromCache}<span class="cache">{t('zoom.cl.fromCache', lang)}</span>{/if}
    </div>
  {/if}
</Band>

<style>
  .bar { height: 10px; background: #1f2937; border-radius: 3px; overflow: hidden; }
  .bar span { display: block; height: 100%; background: #a78bfa; }
  .chips { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; margin-top: 5px; font-size: 11px; }
  .lbl { color: #9ca3af; }
  .chip { background: #374151; border-radius: 4px; padding: 0 5px; font-family: ui-monospace, Menlo, monospace; font-size: 10px; }
  .cache { color: #38bdf8; font-size: 10px; border: 1px solid #38bdf8; border-radius: 4px; padding: 0 4px; }
  .none { color: #6b7280; }
</style>
