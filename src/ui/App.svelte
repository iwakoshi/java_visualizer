<script lang="ts">
  import { flushSync, onMount } from 'svelte';
  import { parseConfig, type ViewConfig } from '../embed/params';
  import { jfrEvents } from '../engine/jfr';
  import { simulate } from '../engine/simulate';
  import { stateAt } from '../engine/state';
  import { STORY_TOTAL_MS, toStory, withBuildScale } from '../engine/timescale';
  import type { BlockId, LaneId } from '../engine/types';
  import { detectLang, t } from '../i18n/i18n';
  import type { Lang } from '../i18n/types';
  import { createClock } from '../player/clock.svelte';
  import { SCENARIOS, scenarioFor } from '../scenarios';
  import { setJv } from './context';
  import CompareView from './compare/CompareView.svelte';
  import MapView from './map/MapView.svelte';
  import { runInTurns, type Defer } from './opening';
  import ResponsiveShell from './ResponsiveShell.svelte';
  import { seekTarget } from './timeline/selection';
  import TimelineView from './timeline/TimelineView.svelte';
  import Toolbar, { MODE_UI, type PanelId } from './Toolbar.svelte';
  import ExplanationPanel from './panels/ExplanationPanel.svelte';
  import FlagsPanel from './panels/FlagsPanel.svelte';
  import SettingsPanel from './panels/SettingsPanel.svelte';
  import Tour from './onboarding/Tour.svelte';
  import ShareDialog from './share/ShareDialog.svelte';

  let { embed, config: initial, autoplayGate, shareBase, defer, onOpened }: {
    embed: boolean;
    /** From the embedding page or web component; without it the app reads `location.search`. */
    config?: Partial<ViewConfig>;
    /** Defers autoplay until it calls `start` (e.g. once visible); returns a cancel function. */
    autoplayGate?: (el: HTMLElement, start: () => void) => () => void;
    /** Base URL for share snippets (`embed.html`, `wc/jvm-visualizer.js`); defaults to this page. */
    shareBase?: string;
    /** Opens the page in turns, one per call, so the browser never stops for long; without it, all at once. */
    defer?: Defer;
    /** Once, when the whole page is in place (its height is the real one from here on). */
    onOpened?: () => void;
  } = $props();

  const known = Object.keys(SCENARIOS);
  // Initial values only: later prop changes do not reset the user's view.
  const start = (() => {
    const fromUrl = initial === undefined && typeof location !== 'undefined' ? location.search : '';
    // An explicit `undefined` must not override a parsed default.
    const given = Object.fromEntries(Object.entries(initial ?? {}).filter(([, v]) => v !== undefined));
    return { ...parseConfig(new URLSearchParams(fromUrl), known), ...given } as ViewConfig;
  })();
  const config: ViewConfig = $state(start);

  const detected = detectLang(typeof navigator === 'undefined' ? undefined : navigator.language);
  const lang: Lang = $derived(config.lang ?? detected);

  const reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wantsAutoplay = start.autoplay && !reducedMotion;
  // svelte-ignore state_referenced_locally
  const gate = autoplayGate;

  const scenario = $derived(scenarioFor(config.scenario, config.params.itemTypes));
  // Re-simulates whenever any param changes; the clock (and its storyMs) is untouched.
  const simulated = $derived(simulate(scenario, $state.snapshot(config.params)));
  /** Lanes on screen set the build scale; the map also counts its lane in focus, which Compare may have hidden. */
  const scaleLanes = $derived<LaneId[]>(config.mode === 'compare' ? [...config.lanes] : [...config.lanes, config.lane]);
  const timeline = $derived(withBuildScale(simulated, scaleLanes));

  /** Where Step stops: the engine events of the lanes on screen or, in the timeline, the marks of its lane. */
  function stepTimes(): number[] {
    if (config.mode === 'timeline') {
      const lane = timeline.lanes.find((l) => l.lane === config.lane)!;
      // a link's seconds may come back a float error before its event: that one is already shown
      return jfrEvents(lane).map((e) => seekTarget(e, timeline)).filter((ms) => ms > clock.storyMs + 1e-6);
    }
    return timeline.lanes.filter((l) => scaleLanes.includes(l.lane)).flatMap((l) => l.events.map((e) => toStory(e.phase, e.t, timeline)));
  }

  const clock = createClock({
    totalMs: STORY_TOTAL_MS,
    eventStoryTimes: stepTimes,
    initialMs: start.t,
    // svelte-ignore state_referenced_locally
    autoplay: wantsAutoplay && !gate && !defer,
  });
  clock.setSpeed(start.speed);
  $effect(() => () => clock.destroy());

  const simState = $derived(stateAt(timeline, scenario, clock.storyMs));

  const jv = setJv({
    clock,
    config,
    get scenario() { return scenario; },
    get timeline() { return timeline; },
    get state() { return simState; },
    get lang() { return lang; },
    // svelte-ignore state_referenced_locally
    shareBase,
    zoomTo(lane: LaneId, block: BlockId | null) {
      config.mode = 'map';
      config.lane = lane;
      config.zoom = block;
    },
  });

  /** How much of the page is there: 0 the toolbar, 1 the main view, 2–4 one more side panel each, 5 all of it. */
  const OPENED = 5;
  // svelte-ignore state_referenced_locally
  let opened = $state(defer ? 0 : OPENED);
  onMount(() => {
    if (!defer) return onOpened?.();
    // Each lane on screen is its own turn: reading any field runs it.
    const shown = config.mode === 'compare' ? config.lanes : [config.lane];
    const lanes = shown.map((id) => () => void timeline.lanes.find((l) => l.lane === id)?.segments);
    const parts = Array.from({ length: OPENED }, () => () => flushSync(() => (opened += 1)));
    return runInTurns([...lanes, ...parts, () => {
      if (wantsAutoplay && !gate) clock.play();
      onOpened?.();
    }], defer);
  });

  const visible = $state<Record<PanelId, boolean>>({ settings: true, flags: true, explanation: true });

  let shareOpen = $state(false);
  const share = () => (shareOpen = true);

  const TOURED = 'jv.toured';
  // Only the full-page app greets first-time visitors; storage may be unavailable (privacy modes).
  // Initial value only, like `config`: a later prop change does not start a tour.
  // svelte-ignore state_referenced_locally
  let touring = $state(!embed && !wasToured());
  function wasToured(): boolean {
    try { return localStorage.getItem(TOURED) !== null; } catch { return false; }
  }
  function endTour() {
    touring = false;
    try { localStorage.setItem(TOURED, '1'); } catch { /* ignore */ }
  }

  let root = $state<HTMLDivElement>();
  let gated = false;
  $effect(() => {
    if (!wantsAutoplay || !gate || !root || gated || opened < OPENED) return;
    gated = true;
    return gate(root, () => clock.play());
  });
  $effect(() => {
    // Inside a web component the host page owns <html lang>; elsewhere this document is ours.
    if (root && !(root.getRootNode() instanceof ShadowRoot)) document.documentElement.lang = lang;
  });
</script>

<div class="jv-root" data-testid="app-root" data-embed={embed} bind:this={root} lang={lang}
  aria-busy={opened < OPENED || undefined}>
  <ResponsiveShell mainLabel={t(MODE_UI[config.mode].label, lang)} sideLabel={t('tab.panels', lang)}>
    {#snippet controls()}
      <Toolbar
        {visible}
        onToggle={(id) => (visible[id] = !visible[id])}
        onShare={share}
        onLang={(l) => (config.lang = l)}
        configHref={embed ? undefined : `config.html?lang=${lang}`}
      />
    {/snippet}
    {#snippet side()}
      {#if visible.settings && opened >= 2}<SettingsPanel />{/if}
      {#if visible.flags && opened >= 3}<FlagsPanel />{/if}
      {#if visible.explanation && opened >= 4}<ExplanationPanel />{/if}
    {/snippet}
    {#snippet main()}
      {#if opened >= 1}
        <div class="main-view" data-testid="main-view" data-mode={config.mode}>
          {#if config.mode === 'map'}
            <MapView />
          {:else if config.mode === 'compare'}
            <CompareView onZoom={({ lane, block }) => jv.zoomTo(lane, block)} />
          {:else}
            <TimelineView />
          {/if}
        </div>
      {/if}
    {/snippet}
  </ResponsiveShell>
  {#if opened >= OPENED}
    <footer class="foot">
      <span>{t('disclaimer.illustrative', lang)}</span>
      <span aria-hidden="true">·</span>
      <span>{t('model.version', lang)}</span>
    </footer>
  {/if}
  {#if touring && root && opened >= OPENED}<Tour {root} onDone={endTour} />{/if}
  {#if shareOpen}<ShareDialog onClose={() => (shareOpen = false)} />{/if}
</div>

<style>
  .jv-root {
    box-sizing: border-box; display: flex; flex-direction: column; gap: 8px;
    background: #0b1120; color: #e5e7eb; padding: 8px; min-width: 0;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: 13px; line-height: 1.4;
  }
  .jv-root :global(*), .jv-root :global(*::before), .jv-root :global(*::after) { box-sizing: border-box; }
  .main-view { min-height: 240px; }
  .foot { display: flex; flex-wrap: wrap; gap: 6px; font-size: 11px; color: #6b7280; }
  @media (prefers-reduced-motion: reduce) {
    .jv-root :global(*) { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
  }
</style>
