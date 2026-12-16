<script lang="ts" module>
  import type { BlockId, LaneId } from '../../engine/types';
  import type { FlagValue } from '../../flags/rules';

  /**
   * Whether flag `f` governs the block in focus (no zoom, or a block without flags: every flag).
   * The CPU zoom also shows CICompilerCount: it is derived from the CPU count (spec §6.2, item 6).
   */
  export function inFocus(zoom: BlockId | null, f: FlagValue): boolean {
    if (zoom === 'engine') return f.area === 'jit';
    if (zoom === 'cpu') return f.area === 'cpu' || f.flag === 'CICompilerCount';
    return true;
  }

  /** On the native lane there is no JIT, and GraalVM Community's default Serial GC has no parallel or concurrent threads. */
  export function appliesTo(lane: LaneId, f: FlagValue): boolean {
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
  import { computeFlags } from '../../flags/rules';
  import { loc, t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import Panel from './Panel.svelte';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const flags = $derived(computeFlags(jv.timeline.params)
    .filter((f) => inFocus(jv.config.zoom, f))
    .map((f) => ({ ...f, applies: appliesTo(jv.config.lane, f) })));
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
            <span class="badge na" title={t(f.area === 'gc' ? 'flag.na.native.gcHint' : 'flag.na.native.hint', lang)}>{t('flag.na.native', lang)}</span>
          {/if}
        </div>
        <p class="rule">{loc(f.rule, lang)}</p>
      </li>
    {/each}
  </ul>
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
  .rule { margin: 2px 0 0; color: #9ca3af; font-size: 11px; line-height: 1.4; }
</style>
