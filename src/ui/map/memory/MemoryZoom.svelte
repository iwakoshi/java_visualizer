<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import Band from './Band.svelte';
  import CodeCacheBand from './CodeCacheBand.svelte';
  import MetaspaceBand from './MetaspaceBand.svelte';

  let { lane }: { lane: LaneId } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const memory = $derived(jv.state.lanes[lane].memory);
</script>

<div class="memory-zoom">
  {#if memory === null}
    <p class="not-started" data-testid="mem-not-started">{t(lane === 'native' ? 'mem.notStarted.native' : 'mem.notStarted', lang)}</p>
  {:else}
    <MetaspaceBand {lane} />
    <CodeCacheBand {lane} />
    <Band testid="mem-stacks" title={t('map.stacks', lang)} caption="" href="https://docs.oracle.com/en/java/javase/25/docs/specs/man/java.html" />
    <Band testid="mem-heap" title={t('map.heap', lang)} caption="" href="https://docs.oracle.com/en/java/javase/25/gctuning/" />
  {/if}
</div>

<style>
  .memory-zoom { display: flex; flex-direction: column; gap: 8px; }
  .not-started { margin: 0; padding: 10px; color: #9ca3af; border: 1px dashed #4b5563; border-radius: 8px; font-size: 13px; }
</style>
