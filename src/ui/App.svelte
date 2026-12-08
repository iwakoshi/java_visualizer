<script lang="ts">
  import { parseConfig, type ViewConfig } from '../embed/params';
  import { simulate } from '../engine/simulate';
  import { stateAt } from '../engine/state';
  import { STORY_TOTAL_MS, toStory } from '../engine/timescale';
  import type { BlockId, LaneId } from '../engine/types';
  import { detectLang, t } from '../i18n/i18n';
  import type { Lang } from '../i18n/types';
  import { createClock } from '../player/clock.svelte';
  import { DEFAULT_SCENARIO_ID, SCENARIOS } from '../scenarios';
  import { setJv } from './context';
  import Icon from './Icon.svelte';
  import ResponsiveShell from './ResponsiveShell.svelte';
  import Toolbar, { type PanelId } from './Toolbar.svelte';
  import ExplanationPanel from './panels/ExplanationPanel.svelte';
  import FlagsPanel from './panels/FlagsPanel.svelte';
  import SettingsPanel from './panels/SettingsPanel.svelte';

  /** `config` comes from the web component's attributes; pages read `location.search` instead. */
  let { embed, config: initial }: { embed: boolean; config?: Partial<ViewConfig> } = $props();

  const known = Object.keys(SCENARIOS);
  // Initial values only: later prop changes do not reset the user's view.
  const start = (() => {
    const fromUrl = initial === undefined && typeof location !== 'undefined' ? location.search : '';
    return { ...parseConfig(new URLSearchParams(fromUrl), known), ...initial };
  })();
  const config: ViewConfig = $state(start);

  const detected = detectLang(typeof navigator === 'undefined' ? undefined : navigator.language);
  const lang: Lang = $derived(config.lang ?? detected);

  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const scenario = $derived(SCENARIOS[config.scenario] ?? SCENARIOS[DEFAULT_SCENARIO_ID]);
  // Re-simulates whenever any param changes; the clock (and its storyMs) is untouched.
  const timeline = $derived(simulate(scenario, $state.snapshot(config.params)));

  const clock = createClock({
    totalMs: STORY_TOTAL_MS,
    eventStoryTimes: () => timeline.lanes.flatMap((l) => l.events.map((e) => toStory(e.phase, e.t, timeline))),
    initialMs: start.t,
    autoplay: start.autoplay && !reducedMotion,
  });
  clock.setSpeed(start.speed);
  $effect(() => () => clock.destroy());

  const simState = $derived(stateAt(timeline, scenario, clock.storyMs));

  setJv({
    clock,
    config,
    get scenario() { return scenario; },
    get timeline() { return timeline; },
    get state() { return simState; },
    get lang() { return lang; },
    zoomTo(lane: LaneId, block: BlockId | null) {
      config.mode = 'map';
      config.lane = lane;
      config.zoom = block;
    },
  });

  const visible = $state<Record<PanelId, boolean>>({ settings: true, flags: true, explanation: true });

  /** Task 15 replaces this with the ShareDialog. */
  function share() {}

  let root: HTMLDivElement;
  $effect(() => {
    // Inside a web component the host page owns <html lang>; elsewhere this document is ours.
    if (!(root.getRootNode() instanceof ShadowRoot)) document.documentElement.lang = lang;
  });
</script>

<div class="jv-root" data-testid="app-root" data-embed={embed} bind:this={root} lang={lang}>
  <ResponsiveShell mainLabel={t(config.mode === 'map' ? 'mode.map' : 'mode.compare', lang)} sideLabel={t('tab.panels', lang)}>
    {#snippet controls()}
      <Toolbar
        {visible}
        onToggle={(id) => (visible[id] = !visible[id])}
        onShare={share}
        onLang={(l) => (config.lang = l)}
      />
    {/snippet}
    {#snippet side()}
      {#if visible.settings}<SettingsPanel />{/if}
      {#if visible.flags}<FlagsPanel />{/if}
      {#if visible.explanation}<ExplanationPanel />{/if}
    {/snippet}
    {#snippet main()}
      <div class="main-view" data-testid="main-view" data-mode={config.mode}>
        {#if config.mode === 'map'}
          <!-- Task 13 replaces this placeholder with MapView. -->
          <div class="placeholder" data-testid="map-placeholder">
            <Icon name="map" size={20} />
            <strong>{t('map.title', lang)}</strong>
            <span>{t('map.zoom', lang)}: {config.zoom ? t(`block.${config.zoom}` as const, lang) : t('map.overview', lang)}</span>
          </div>
        {:else}
          <!-- Task 12 replaces this placeholder with CompareView. -->
          <div class="placeholder" data-testid="compare-placeholder">
            <Icon name="compare" size={20} />
            <strong>{t('compare.title', lang)}</strong>
          </div>
        {/if}
      </div>
    {/snippet}
  </ResponsiveShell>
  <footer class="foot">
    <span>{t('disclaimer.illustrative', lang)}</span>
    <span aria-hidden="true">·</span>
    <span>{t('model.version', lang)}</span>
  </footer>
</div>

<style>
  .jv-root {
    box-sizing: border-box; display: flex; flex-direction: column; gap: 8px;
    background: #0b1120; color: #e5e7eb; padding: 8px; min-width: 0;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: 13px; line-height: 1.4;
  }
  .jv-root :global(*), .jv-root :global(*::before), .jv-root :global(*::after) { box-sizing: border-box; }
  .main-view { min-height: 240px; }
  .placeholder {
    display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
    min-height: 240px; border: 1px dashed #374151; border-radius: 8px; color: #9ca3af;
  }
  .placeholder strong { color: #e5e7eb; font-size: 14px; }
  .foot { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11px; color: #6b7280; }
  @media (prefers-reduced-motion: reduce) {
    .jv-root :global(*) { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
  }
</style>
