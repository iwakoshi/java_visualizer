<script lang="ts" module>
  import type { Mode } from '../embed/params';
  import type { UiKey } from '../i18n/strings';
  import type { IconName } from './Icon.svelte';

  export type PanelId = 'settings' | 'flags' | 'explanation';

  /** Icon and label of each mode, in toolbar order. */
  export const MODE_UI = {
    map: { icon: 'map', label: 'mode.map' },
    compare: { icon: 'compare', label: 'mode.compare' },
    timeline: { icon: 'timeline', label: 'mode.timeline' },
  } as const satisfies Record<Mode, { icon: IconName; label: UiKey }>;
</script>

<script lang="ts">
  import type { Speed } from '../embed/params';
  import { t } from '../i18n/i18n';
  import type { Lang } from '../i18n/types';
  import { getJv } from './context';
  import Icon from './Icon.svelte';

  let { visible, onToggle, onShare, onLang, configHref }: {
    visible: Record<PanelId, boolean>;
    onToggle: (id: PanelId) => void;
    onShare: () => void;
    onLang: (lang: Lang) => void;
    /** Address of the config generator; without it there is no link (embeds). */
    configHref?: string;
  } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
  const SPEEDS: Speed[] = [0.25, 0.5, 1, 2, 4];
  const PANELS: { id: PanelId; key: 'panel.settings' | 'panel.flags' | 'panel.explanation' }[] = [
    { id: 'settings', key: 'panel.settings' },
    { id: 'flags', key: 'panel.flags' },
    { id: 'explanation', key: 'panel.explanation' },
  ];
  const MODES = Object.keys(MODE_UI) as Mode[];
  const LANGS: Lang[] = ['pt', 'en'];

  let viewOpen = $state(false);
  const uid = $props.id();

  const speedIndex = $derived(Math.max(0, SPEEDS.indexOf(jv.config.speed)));
  const time = $derived(`${t(jv.state.phase === 'build' ? 'phase.build' : 'phase.run', lang)} ${(jv.state.simMs / 1000).toFixed(3)} s`);

  function setSpeed(i: number) {
    const s = SPEEDS[Math.min(SPEEDS.length - 1, Math.max(0, Math.round(i)))];
    jv.config.speed = s;
    jv.clock.setSpeed(s);
  }

  let menuWrap = $state<HTMLDivElement>();

  /**
   * Keyboard: closes when focus moves to a control outside the menu. A null relatedTarget is ignored:
   * Safari and Firefox do not focus buttons on click, so a click on a menu item blurs with no target.
   */
  function closeOnFocusOut(e: FocusEvent) {
    const next = e.relatedTarget as Node | null;
    if (next && !(e.currentTarget as HTMLElement).contains(next)) viewOpen = false;
  }

  /** Pointer: closes on a press outside the menu (composedPath also sees inside the web component's shadow root). */
  $effect(() => {
    if (!viewOpen || !menuWrap) return;
    const wrap = menuWrap;
    const onDown = (e: PointerEvent) => { if (!e.composedPath().includes(wrap)) viewOpen = false; };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  });
</script>

<div class="bar" data-testid="toolbar">
  <div class="group">
    {#if jv.clock.playing}
      <button type="button" class="btn primary" onclick={() => jv.clock.pause()}><Icon name="pause" />{t('ctrl.pause', lang)}</button>
    {:else}
      <button type="button" class="btn primary" onclick={() => jv.clock.play()}><Icon name="play" />{t('ctrl.run', lang)}</button>
    {/if}
    <button type="button" class="btn" onclick={() => jv.clock.step()}><Icon name="step" />{t('ctrl.step', lang)}</button>
    <button type="button" class="btn" onclick={() => jv.clock.reset()}><Icon name="reset" />{t('ctrl.reset', lang)}</button>
    <span class="time" data-testid="clock-time" data-story-ms={Math.round(jv.clock.storyMs)} aria-live="off">{time}</span>
  </div>

  <label class="group speed">
    <span>{t('ctrl.speed', lang)}</span>
    <input
      type="range" min="0" max={SPEEDS.length - 1} step="1" value={speedIndex}
      aria-valuetext="{SPEEDS[speedIndex]}x"
      oninput={(e) => setSpeed(Number(e.currentTarget.value))}
    />
    <output>{SPEEDS[speedIndex]}x</output>
  </label>

  <div class="group seg" data-testid="mode-toggle" role="group" aria-label={MODES.map((m) => t(MODE_UI[m].label, lang)).join(' / ')}>
    {#each MODES as m (m)}
      <button type="button" class="btn" aria-pressed={jv.config.mode === m} onclick={() => (jv.config.mode = m)}>
        <Icon name={MODE_UI[m].icon} />{t(MODE_UI[m].label, lang)}
      </button>
    {/each}
  </div>

  <div class="group seg" role="group" aria-label={t('ctrl.lang', lang)}>
    {#each LANGS as l (l)}
      <button type="button" class="btn" aria-pressed={lang === l} onclick={() => onLang(l)}>{l.toUpperCase()}</button>
    {/each}
  </div>

  <div class="group menu-wrap" bind:this={menuWrap} onfocusout={closeOnFocusOut}>
    <button
      type="button" class="btn" aria-haspopup="menu" aria-expanded={viewOpen} aria-controls="{uid}-view"
      onclick={() => (viewOpen = !viewOpen)}
    ><Icon name="eye" />{t('ctrl.view', lang)}</button>
    {#if viewOpen}
      <div class="menu" role="menu" id="{uid}-view" tabindex="-1" onkeydown={(e) => { if (e.key === 'Escape') viewOpen = false; }}>
        {#each PANELS as p (p.id)}
          <button type="button" role="menuitemcheckbox" aria-checked={visible[p.id]} onclick={() => onToggle(p.id)}>
            <span class="check" aria-hidden="true">{visible[p.id] ? '✓' : ''}</span>{t(p.key, lang)}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <button type="button" class="btn" data-testid="share-button" onclick={onShare}><Icon name="share" />{t('ctrl.share', lang)}</button>

  {#if configHref}
    <a class="btn" href={configHref}><Icon name="sliders" />{t('ctrl.config', lang)}</a>
  {/if}
</div>

<style>
  .bar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
    background: #1f2937; border: 1px solid #374151; border-radius: 8px; padding: 6px 8px;
  }
  .group { display: flex; align-items: center; gap: 4px; }
  .btn {
    display: inline-flex; align-items: center; gap: 4px;
    font: inherit; font-size: 12px; color: #e5e7eb; background: #374151;
    border: 0; border-radius: 6px; padding: 4px 8px; cursor: pointer; text-decoration: none;
  }
  .btn:hover { background: #4b5563; }
  .btn.primary { background: #2563eb; color: #fff; }
  .btn[aria-pressed='true'] { background: #2563eb; color: #fff; }
  .btn:focus-visible, .menu button:focus-visible, input:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
  .seg { gap: 2px; }
  .time {
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px;
    color: #34d399; min-width: 12ch; padding-left: 4px; font-variant-numeric: tabular-nums;
  }
  .speed { font-size: 12px; color: #9ca3af; }
  .speed input { width: 80px; accent-color: #2563eb; }
  .speed output { font-family: ui-monospace, Menlo, monospace; color: #e5e7eb; min-width: 4ch; }
  .menu-wrap { position: relative; }
  .menu {
    position: absolute; top: calc(100% + 4px); left: 0; z-index: 5; min-width: 170px;
    display: flex; flex-direction: column; background: #111827; border: 1px solid #374151;
    border-radius: 6px; padding: 4px;
  }
  .menu button {
    display: flex; gap: 6px; text-align: left; font: inherit; font-size: 12px; color: #e5e7eb;
    background: none; border: 0; border-radius: 4px; padding: 4px 6px; cursor: pointer;
  }
  .menu button:hover { background: #1f2937; }
  .check { width: 1em; color: #34d399; }
</style>
