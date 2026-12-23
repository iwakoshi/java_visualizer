<script lang="ts" module>
  import type { BlockId, LaneId } from '../../engine/types';
  import type { FlagValue } from '../../flags/rules';

  /** Flags of other areas the CPU zoom shows too. */
  const CPU_ZOOM_EXTRAS = ['CICompilerCount', 'UseCountedLoopSafepoints', 'LoopStripMiningIter'];

  /**
   * Whether flag `f` governs the block in focus (no zoom, or a block without flags: every flag).
   * The CPU zoom also shows CICompilerCount (derived from the CPU count, spec §6.2, item 6) and the
   * loop safepoint flags (how fast the threads on the CPUs reach a safepoint).
   */
  export function inFocus(zoom: BlockId | null, f: FlagValue): boolean {
    if (zoom === 'aot-cache') return f.area === 'aot';
    if (zoom === 'memory') return f.area === 'gc';
    if (zoom === 'engine') return f.area === 'jit';
    if (zoom === 'cpu') return f.area === 'cpu' || CPU_ZOOM_EXTRAS.includes(f.flag);
    return true;
  }

  /**
   * AOT-cache flags only exist on the traditional-aot lane. On the native lane there is no JIT, and
   * GraalVM Community's default Serial GC has no parallel or concurrent threads.
   */
  export function appliesTo(lane: LaneId, f: FlagValue): boolean {
    if (f.area === 'aot') return lane === 'traditional-aot';
    return !(lane === 'native' && (f.area === 'jit' || f.area === 'gc'));
  }

  /** Command-line form: system properties as -D, booleans as -XX:+/-, the rest as -XX:Name=value. */
  export function cliForm(f: FlagValue): string {
    if (f.flag.includes('.')) return `-D${f.flag}=${f.value}`;
    if (f.value === 'true' || f.value === 'false') return `-XX:${f.value === 'true' ? '+' : '-'}${f.flag}`;
    return `-XX:${f.flag}=${f.value}`;
  }
</script>

<script lang="ts">
  import { AOT_REJECTED_WARNING } from '../../engine/constants';
  import { computeFlags } from '../../flags/rules';
  import { loc, t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import Panel from './Panel.svelte';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const flags = $derived(computeFlags(jv.timeline.params)
    .filter((f) => inFocus(jv.config.zoom, f))
    .map((f) => ({ ...f, applies: appliesTo(jv.config.lane, f) })));
  const rejected = $derived(jv.config.lane === 'traditional-aot' && jv.timeline.params.aotCache === 'rejected');
  /** Why a flag is shown as not applicable on this lane: [badge text, hint]. */
  const naText = (f: FlagValue) => f.area === 'aot'
    ? ([t('flag.na.aot', lang), t('flag.na.aot.hint', lang)] as const)
    : ([t('flag.na.native', lang), t(f.area === 'gc' ? 'flag.na.native.gcHint' : 'flag.na.native.hint', lang)] as const);
</script>

<Panel title={t('panel.flags', lang)} color="#a78bfa" icon="flag" count={flags.length} testid="flags-panel">
  <ul class="flags">
    {#each flags as f (f.flag)}
      <li data-testid="flag-{f.flag}" data-na={!f.applies} class:na={!f.applies}>
        <div class="line">
          <code>{cliForm(f)}</code>
          {#if f.applies}
            <span class="badge {f.source}">{t(`flag.source.${f.source}` as const, lang)}</span>
          {:else}
            {@const na = naText(f)}
            <span class="badge na" title={na[1]}>{na[0]}</span>
          {/if}
        </div>
        <p class="rule">{loc(f.rule, lang)}</p>
      </li>
    {/each}
  </ul>
  {#if rejected}
    <div class="rejected" data-testid="flags-aot-rejected">
      <code>-XX:+UseZGC</code>
      <p class="rule">{t('flag.aot.rejected', lang)}</p>
      <p class="rule" data-testid="flags-aot-gc-note">{t('flag.aot.rejectedGcNote', lang)}</p>
      <code class="warning">{AOT_REJECTED_WARNING}</code>
    </div>
  {/if}
</Panel>

<style>
  .flags { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  code {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px;
    color: #c4b5fd; overflow-wrap: anywhere;
  }
  .badge { font-size: 10px; border-radius: 999px; padding: 0 6px; border: 1px solid currentColor; }
  .badge.default { color: #9ca3af; }
  .badge.derived { color: #22d3ee; }
  .badge.explicit { color: #fbbf24; }
  .badge.na { color: #fb7185; }
  li.na code { color: #6b7280; text-decoration: line-through; }
  .rejected { margin-top: 10px; padding: 6px 8px; border: 1px solid #fcd34d88; border-radius: 6px; }
  .warning { color: #fcd34d; }
  .rule { margin: 2px 0 0; color: #9ca3af; font-size: 11px; line-height: 1.4; }
</style>
