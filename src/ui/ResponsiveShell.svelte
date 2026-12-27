<script lang="ts">
  import type { Snippet } from 'svelte';

  /** Layout breakpoint: at or above it everything is visible, below it one tab at a time. */
  const BREAKPOINT = 900;

  let { controls, side, main, mainLabel, sideLabel, wide = $bindable(true) }: {
    controls: Snippet; side: Snippet; main: Snippet;
    mainLabel: string; sideLabel: string;
    /** Measured from this shell's own container width (not the window). */
    wide?: boolean;
  } = $props();

  const uid = $props.id();
  let el: HTMLDivElement;
  let tab = $state<'main' | 'side'>('main');

  $effect(() => {
    // Before the first paint: the observer answers a frame later, too late for the first reported height.
    if (el.clientWidth > 0) wide = el.clientWidth >= BREAKPOINT;
    const RO = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
    if (!RO) return;
    const ro = new RO((entries) => {
      const w = entries[entries.length - 1]?.contentRect.width;
      if (w !== undefined) wide = w >= BREAKPOINT;
    });
    ro.observe(el);
    return () => ro.disconnect();
  });

  const tabs = $derived([
    { id: 'main' as const, label: mainLabel },
    { id: 'side' as const, label: sideLabel },
  ]);

  function onTabKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    tab = tab === 'main' ? 'side' : 'main';
    (el.querySelector(`#${uid}-tab-${tab}`) as HTMLElement | null)?.focus();
  }
</script>

<div class="shell" class:wide bind:this={el} data-wide={wide}>
  <div class="controls">{@render controls()}</div>
  {#if wide}
    <div class="grid">
      <aside class="side">{@render side()}</aside>
      <div class="main">{@render main()}</div>
    </div>
  {:else}
    <div class="tabs" role="tablist" tabindex="-1" onkeydown={onTabKey}>
      {#each tabs as t (t.id)}
        <button
          type="button"
          role="tab"
          id="{uid}-tab-{t.id}"
          aria-selected={tab === t.id}
          aria-controls="{uid}-panel"
          tabindex={tab === t.id ? 0 : -1}
          onclick={() => (tab = t.id)}
        >{t.label}</button>
      {/each}
    </div>
    <div class="tabpanel" role="tabpanel" id="{uid}-panel" aria-labelledby="{uid}-tab-{tab}">
      {#if tab === 'main'}{@render main()}{:else}<div class="side">{@render side()}</div>{/if}
    </div>
  {/if}
</div>

<style>
  .shell { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .controls { position: sticky; top: 0; z-index: 2; }
  .grid { display: grid; grid-template-columns: minmax(260px, 320px) minmax(0, 1fr); gap: 8px; align-items: start; }
  .side { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .main { min-width: 0; }
  .tabs { display: flex; gap: 4px; border-bottom: 1px solid #374151; }
  .tabs button {
    font: inherit; font-size: 12px; color: #d1d5db; background: #374151; border: 0;
    border-radius: 6px 6px 0 0; padding: 5px 10px; cursor: pointer;
  }
  .tabs button[aria-selected='true'] { background: #2563eb; color: #fff; }
  .tabs button:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
