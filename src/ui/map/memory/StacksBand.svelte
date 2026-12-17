<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { stackColor } from './colors';
  import { threadStacks } from '../stacks';
  import { shortThread } from '../threads';
  import Band from './Band.svelte';

  let { lane }: { lane: LaneId } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const stacks = $derived(threadStacks(jv.state, lane, jv.scenario, jv.timeline));
</script>

<Band testid="mem-stacks" title={t('map.stacks', lang)} value={`${stacks.length} × ${t('mem.stacks.each', lang)}`}
  caption={t('mem.stacks.caption', lang)} href="https://docs.oracle.com/en/java/javase/25/docs/specs/man/java.html">
  <div class="cols">
    {#each stacks as st (st.thread)}
      <div class="col" data-testid="stack" data-thread={st.thread} style:--c={stackColor(st.kind)}>
        <div class="frames">
          {#each st.frames as f, i (i)}
            <span class="frame {f.kind}" data-testid="frame">{f.label}</span>
          {:else}
            <span class="idle">{t('mem.stacks.idle', lang)}</span>
          {/each}
        </div>
        <span class="name">{shortThread(st.thread)}</span>
      </div>
    {/each}
  </div>
  {#if stacks.some((x) => x.kind === 'app')}<p class="note">{t('mem.stacks.simplified', lang)}</p>{/if}
</Band>

<style>
  .cols { display: flex; gap: 4px; overflow-x: auto; padding-bottom: 2px; }
  .col { flex: 1 0 64px; max-width: 160px; display: flex; flex-direction: column; justify-content: flex-end; min-height: 72px;
    border-left: 3px solid var(--c); background: #1f2937; border-radius: 4px; padding: 3px; }
  .frames { display: flex; flex-direction: column-reverse; gap: 2px; }
  .frame { font-family: ui-monospace, Menlo, monospace; font-size: 9px; background: #374151; border-radius: 3px; padding: 1px 3px; overflow-wrap: anywhere; }
  .frame.compile { background: #4c1d95; }
  .frame.jvm { background: #1e3a8a; }
  .idle { color: #6b7280; font-size: 9px; }
  .name { margin-top: 3px; font-size: 9px; color: #9ca3af; }
  .note { margin: 4px 0 0; font-size: 10px; color: #6b7280; }
</style>
