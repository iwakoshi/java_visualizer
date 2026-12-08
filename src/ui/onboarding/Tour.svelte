<script lang="ts">
  import { onMount } from 'svelte';
  import type { UiKey } from '../../i18n/strings';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import { motionAllowed } from '../motion';

  /** `root` is the app root: anchors are looked up inside it (works in a shadow root too). */
  let { root, onDone }: { root: HTMLElement; onDone: () => void } = $props();

  const STEPS: { anchor: string; key: UiKey }[] = [
    { anchor: 'toolbar', key: 'tour.toolbar' },
    { anchor: 'settings-panel', key: 'tour.settings' },
    { anchor: 'main-view', key: 'tour.map' },
    { anchor: 'mode-toggle', key: 'tour.compare' },
    { anchor: 'flags-panel', key: 'tour.flags' },
    { anchor: 'explanation-panel', key: 'tour.explanation' },
  ];

  const jv = getJv();
  const lang = $derived(jv.lang);
  const uid = $props.id();
  const animate = motionAllowed();

  let index = $state(0);
  let rect = $state<{ top: number; left: number; width: number; height: number } | null>(null);
  let card: HTMLDivElement;
  const last = $derived(index === STEPS.length - 1);

  function locate() {
    const el = root.querySelector<HTMLElement>(`[data-testid="${STEPS[index].anchor}"]`);
    const r = el?.getBoundingClientRect();
    // No anchor (hidden panel, narrow tab layout) or not laid out: show the step centered.
    rect = el && r && (r.width > 0 || r.height > 0)
      ? { top: r.top, left: r.left, width: r.width, height: r.height }
      : null;
  }

  $effect(() => {
    index;
    root.querySelector<HTMLElement>(`[data-testid="${STEPS[index].anchor}"]`)
      ?.scrollIntoView?.({ block: 'nearest', behavior: animate ? 'smooth' : 'auto' });
    locate();
  });

  onMount(() => {
    window.addEventListener('resize', locate);
    window.addEventListener('scroll', locate, true);
    card.querySelector<HTMLElement>('[data-tour-next]')?.focus();
    return () => {
      window.removeEventListener('resize', locate);
      window.removeEventListener('scroll', locate, true);
    };
  });

  function next() {
    if (last) onDone();
    else index += 1;
  }

  const cardStyle = $derived.by(() => {
    if (!rect) return '';
    const below = rect.top + rect.height + 8;
    const top = below + 150 < window.innerHeight ? below : Math.max(8, rect.top - 150);
    const left = Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - 328));
    return `top:${top}px;left:${left}px;`;
  });
</script>

<div class="tour" data-testid="tour" data-step={index}>
  {#if rect}
    <div
      class="spot" class:anim={animate} aria-hidden="true"
      style="top:{rect.top - 4}px;left:{rect.left - 4}px;width:{rect.width + 8}px;height:{rect.height + 8}px;"
    ></div>
  {:else}
    <div class="dim" aria-hidden="true"></div>
  {/if}
  <div
    class="card" class:center={!rect} role="dialog" aria-modal="false" aria-labelledby="{uid}-t" style={cardStyle}
    bind:this={card}
  >
    <p id="{uid}-t" class="text">{t(STEPS[index].key, lang)}</p>
    <div class="row">
      <span class="count">{index + 1}/{STEPS.length}</span>
      <button type="button" class="btn" onclick={onDone}>{t('tour.skip', lang)}</button>
      <button type="button" class="btn primary" data-tour-next onclick={next}>{t(last ? 'tour.done' : 'tour.next', lang)}</button>
    </div>
  </div>
</div>

<style>
  .tour { position: fixed; inset: 0; z-index: 15; pointer-events: none; }
  .dim { position: absolute; inset: 0; background: rgba(2, 6, 23, .6); }
  .spot {
    position: absolute; border-radius: 8px; border: 2px solid #93c5fd;
    box-shadow: 0 0 0 9999px rgba(2, 6, 23, .6);
  }
  .spot.anim { transition: top .2s, left .2s, width .2s, height .2s; }
  .card {
    position: absolute; width: min(320px, calc(100% - 16px)); pointer-events: auto;
    background: #1f2937; color: #e5e7eb; border: 1px solid #374151; border-radius: 10px; padding: 10px 12px;
    box-shadow: 0 6px 24px rgba(0, 0, 0, .5);
  }
  .card.center { top: 50%; left: 50%; transform: translate(-50%, -50%); }
  .text { margin: 0 0 8px; font-size: 13px; }
  .row { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
  .count { margin-right: auto; font-size: 11px; color: #9ca3af; }
  .btn {
    font: inherit; font-size: 12px; color: #e5e7eb; background: #374151; border: 0; border-radius: 6px;
    padding: 4px 10px; cursor: pointer;
  }
  .btn:hover { background: #4b5563; }
  .btn.primary { background: #2563eb; color: #fff; }
  .btn:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
