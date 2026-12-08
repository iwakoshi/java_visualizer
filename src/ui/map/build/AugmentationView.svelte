<script lang="ts">
  import type { GeneratedArtifact, LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import Panel from '../../panels/Panel.svelte';
  import { stepStatus } from '../progress';

  let { lane }: { lane: LaneId } = $props();

  type Kind = GeneratedArtifact['kind'];
  const KINDS: Kind[] = ['di', 'proxy', 'config', 'other'];

  const jv = getJv();
  const lang = $derived(jv.lang);
  /** Scenario-static: artifacts grouped by kind, the ones with code first. */
  const groups = $derived(KINDS.map((kind) => {
    const items = jv.scenario.augmentation.filter((a) => a.kind === kind);
    return { kind, items: [...items.filter((a) => a.code), ...items.filter((a) => !a.code)] };
  }).filter((g) => g.items.length > 0));
  /** The augmentation step of this lane (the traditional lane has none). */
  const seg = $derived(jv.timeline.lanes.find((l) => l.lane === lane)?.segments.find((x) => x.kind === 'augment.generate') ?? null);
  const status = $derived(seg ? stepStatus(seg, jv.state.phase, jv.state.simMs) : null);
</script>

<Panel title={t('block.augmentation', lang)} color="#f472b6" icon="build" testid="build-view-augmentation">
  <div class="view">
    <p class="lead">
      <b>{jv.scenario.augmentation.length}</b> {t('zoom.aug.count', lang)}: <em>{t('zoom.aug.lead', lang)}</em>
    </p>
    {#if status}
      <div class="status {status.status}">
        <span>{t('seg.augment.generate.full', lang)} · {t(`zoom.status.${status.status}`, lang)}</span>
        <span class="bar"><span style:width="{Math.round(status.progress * 100)}%"></span></span>
      </div>
    {:else}
      <p class="note">{t('zoom.aug.traditional', lang)}</p>
    {/if}
    <p class="dim">{t('zoom.aug.grouped', lang)}</p>
    {#each groups as g (g.kind)}
      <details class="group" open={g.kind === 'di'} data-testid="aug-group-{g.kind}">
        <summary>{t(`zoom.aug.kind.${g.kind}`, lang)} <span class="count">{g.items.length}</span></summary>
        <ul>
          {#each g.items as a (a.name)}
            <li data-testid="aug-item">
              {#if a.code}
                <details open>
                  <summary><code>{a.name}</code></summary>
                  <pre>{a.code}</pre>
                </details>
              {:else}
                <code>{a.name}</code>
              {/if}
            </li>
          {/each}
        </ul>
      </details>
    {/each}
  </div>
</Panel>

<style>
  .view { display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
  .lead { margin: 0; }
  .lead em { color: #f472b6; font-style: normal; font-weight: 600; }
  .note, .dim { margin: 0; color: #9ca3af; font-size: 12px; }
  .status { display: flex; flex-direction: column; gap: 3px; color: #9ca3af; font-size: 12px; max-width: 420px; }
  .status.active { color: #e5e7eb; }
  .bar { height: 5px; border-radius: 3px; background: #111827; overflow: hidden; }
  .bar span { display: block; height: 100%; background: #f472b6; }
  .group { background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 6px 10px; }
  summary { cursor: pointer; color: #e5e7eb; }
  summary:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; border-radius: 3px; }
  .group > summary { font-weight: 600; }
  .count { margin-left: 4px; background: #f472b633; color: #f472b6; border-radius: 999px; padding: 0 7px; font-size: 11px; }
  ul { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 3px; }
  code { font-family: ui-monospace, Menlo, monospace; font-size: 11.5px; color: #d1d5db; word-break: break-all; }
  li summary code { color: #f9a8d4; }
  pre { margin: 4px 0 6px; max-height: 260px; overflow: auto; font-size: 11px; line-height: 1.45; color: #fbbf24; background: #0b1120; border-radius: 6px; padding: 6px 8px; }
</style>
