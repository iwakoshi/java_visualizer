<script lang="ts" module>
  import type { BlockId } from '../../engine/types';
  import type { FlagValue } from '../../flags/rules';

  /** Flag area governing the block in focus; null = show every flag. */
  export function areaFor(zoom: BlockId | null): FlagValue['area'] | null {
    if (zoom === 'engine') return 'jit';
    if (zoom === 'cpu') return 'cpu';
    return null;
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
  const flags = $derived.by(() => {
    const area = areaFor(jv.config.zoom);
    return computeFlags(jv.timeline.params).filter((f) => area === null || f.area === area);
  });
</script>

<Panel title={t('panel.flags', lang)} color="#a78bfa" icon="flag" count={flags.length} testid="flags-panel">
  <ul class="flags">
    {#each flags as f (f.flag)}
      <li data-testid="flag-{f.flag}">
        <div class="line">
          <code>{cliForm(f)}</code>
          <span class="badge {f.source}">{t(`flag.source.${f.source}` as const, lang)}</span>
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
  .rule { margin: 2px 0 0; color: #9ca3af; font-size: 11px; line-height: 1.4; }
</style>
