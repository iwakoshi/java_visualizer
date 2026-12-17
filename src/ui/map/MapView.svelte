<script lang="ts" module>
  import type { Component } from 'svelte';
  import type { BlockId, LaneId } from '../../engine/types';
  import ClassLoadingBlock from './blocks/ClassLoadingBlock.svelte';
  import CpuBlock from './blocks/CpuBlock.svelte';
  import EngineBlock from './blocks/EngineBlock.svelte';
  import JavacBlock from './blocks/JavacBlock.svelte';
  import MemoryBlock from './blocks/MemoryBlock.svelte';
  import SourceBlock from './blocks/SourceBlock.svelte';

  type BuildBlockId = 'augmentation' | 'native-image' | 'aot-cache';
  type MapBlockId = Exclude<BlockId, BuildBlockId>;
  type BlockProps = { lane: LaneId; zoomed?: boolean };

  /** Level-1 order (the path from source code to the CPU); memory has no detailed zoom in v1. */
  const BLOCKS: { id: MapBlockId; view: Component<BlockProps>; zoomable: boolean }[] = [
    { id: 'source', view: SourceBlock, zoomable: true },
    { id: 'javac', view: JavacBlock, zoomable: true },
    { id: 'classloading', view: ClassLoadingBlock, zoomable: true },
    { id: 'memory', view: MemoryBlock, zoomable: false },
    { id: 'engine', view: EngineBlock, zoomable: true },
    { id: 'cpu', view: CpuBlock, zoomable: true },
  ];

  const isBuildView = (b: BlockId): b is BuildBlockId => b === 'augmentation' || b === 'native-image' || b === 'aot-cache';
</script>

<script lang="ts">
  import { scale, fade } from 'svelte/transition';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import Icon from '../Icon.svelte';
  import Breadcrumb from './Breadcrumb.svelte';
  import LaneSelector from './LaneSelector.svelte';
  import MovedToBuild from './MovedToBuild.svelte';
  import { motionAllowed } from '../motion';
  import AugmentationView from './build/AugmentationView.svelte';
  import AotCacheView from './build/AotCacheView.svelte';
  import NativeImageView from './build/NativeImageView.svelte';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const lane = $derived(jv.config.lane);
  const zoom = $derived(jv.config.zoom);
  const zoomedBlock = $derived(BLOCKS.find((b) => b.id === zoom) ?? null);
  /** The block where the lane's current work happens, outlined on the overview. */
  const hot = $derived(jv.state.lanes[lane].activeSegment?.block ?? null);

  /** Transitions are cut with reduced motion (and where Web Animations are missing). */
  const motion = motionAllowed() && typeof HTMLElement !== 'undefined' && typeof HTMLElement.prototype.animate === 'function';
  const duration = motion ? 250 : 0;

  let grid = $state<HTMLDivElement>();
  /** Where the zoom grows from: the clicked tile's center (relative to the stage) and its relative size. */
  let origin = $state<{ x: number; y: number; start: number } | null>(null);

  function open(id: MapBlockId, tile: HTMLElement) {
    const g = grid?.getBoundingClientRect();
    const r = tile.getBoundingClientRect();
    origin = g && g.width > 0
      ? { x: r.left - g.left + r.width / 2, y: r.top - g.top + r.height / 2, start: Math.min(0.9, Math.max(0.2, r.width / g.width)) }
      : null;
    jv.zoomTo(lane, id);
  }

  let stage = $state<HTMLDivElement>();
  /** Last zoom seen by the focus effect (plain variable: reading it must not re-run the effect). */
  let shownZoom: BlockId | null = jv.config.zoom;
  /**
   * Keeps keyboard focus when a zoom change destroys the focused control (tile button, breadcrumb,
   * moved-to-build button): zooming in focuses the new region, going back focuses the originating tile
   * (or the first tile, coming back from a build view, which has none).
   */
  $effect(() => {
    const z = zoom;
    if (z === shownZoom || !stage) return;
    const from = shownZoom;
    shownZoom = z;
    // Inside a shadow root (the web component), the document only sees the host: ask the stage's own root.
    const focused = (stage.getRootNode() as Document | ShadowRoot).activeElement;
    if (focused && focused !== document.body) return;   // focus survived (e.g. the lane selector)
    const target = z === null
      ? stage.querySelector<HTMLElement>(`[data-testid="block-${from}"] button`) ?? stage.querySelector<HTMLElement>('.grid button')
      : stage.querySelector<HTMLElement>('[data-zoom-region]');
    target?.focus();
  });
</script>

<section class="map" data-testid="map-view" aria-label={t('map.title', lang)}>
  <div class="bar">
    <Breadcrumb block={zoom} onRoot={() => (jv.config.zoom = null)} />
    <LaneSelector />
  </div>

  <div class="stage" bind:this={stage}>
    {#if zoom === null}
      <div class="grid" bind:this={grid} in:fade={{ duration }}>
        {#each BLOCKS as b, i (b.id)}
          {@const title = `${i + 1}. ${t(`block.${b.id}`, lang)}`}
          <article class="tile" class:hot={hot === b.id} data-testid="block-{b.id}" data-zoomed="false" aria-label={title}>
            <h3 class="head">
              {#if b.zoomable}
                <button type="button" class="zoom" title={t('map.zoomHint', lang)}
                  onclick={(e) => open(b.id, e.currentTarget.closest('article')!)}>
                  <span>{title}</span><Icon name="expand" size={12} />
                </button>
              {:else}
                <span>{title}</span>
              {/if}
            </h3>
            <b.view {lane} zoomed={false} />
          </article>
        {/each}
      </div>
    {:else if isBuildView(zoom)}
      <div data-zoom-region tabindex="-1" in:scale={{ duration, start: 0.85 }}>
        {#if zoom === 'augmentation'}
          <AugmentationView {lane} />
        {:else if zoom === 'aot-cache'}
          <AotCacheView {lane} />
        {:else}
          <NativeImageView {lane} />
        {/if}
      </div>
    {:else if lane === 'native' && (zoom === 'classloading' || zoom === 'engine')}
      <div data-zoom-region tabindex="-1" in:scale={{ duration, start: 0.85 }}>
        <MovedToBuild {lane} block={zoom} />
      </div>
    {:else if zoomedBlock}
      <article class="tile zoomed" data-zoom-region tabindex="-1" data-testid="block-{zoomedBlock.id}" data-zoomed="true"
        aria-label={t(`block.${zoomedBlock.id}`, lang)}
        style:transform-origin={origin ? `${origin.x}px ${origin.y}px` : 'center top'}
        in:scale={{ duration, start: origin?.start ?? 0.85 }}>
        <zoomedBlock.view {lane} zoomed={true} />
      </article>
    {/if}
  </div>
</section>

<style>
  .map { container: map / inline-size; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; }
  .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
  .tile {
    position: relative; min-width: 0; background: #1f2937; border: 1px solid #374151; border-radius: 8px; padding: 8px;
    transition: border-color .3s, box-shadow .3s;
  }
  .tile.hot { border-color: #2563eb; box-shadow: 0 0 0 2px #2563eb55; }
  .head {
    display: flex; align-items: center; gap: 6px; margin: 0 0 6px;
    font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: #9ca3af;
  }
  .zoom {
    display: flex; align-items: center; justify-content: space-between; gap: 6px; width: 100%;
    font: inherit; letter-spacing: inherit; text-transform: inherit; text-align: left;
    color: inherit; background: none; border: 0; padding: 0; cursor: pointer;
  }
  .zoom :global(svg) { color: #60a5fa; }
  /* The whole tile is the zoom target; the button keeps a short accessible name. */
  .zoom::after { content: ''; position: absolute; inset: 0; border-radius: 8px; }
  .tile:has(.zoom:hover) { border-color: #4b5563; }
  .zoom:focus-visible { outline: none; }
  .tile:has(.zoom:focus-visible) { outline: 2px solid #93c5fd; outline-offset: 1px; }
  .tile.zoomed { padding: 12px 14px; }
  [data-zoom-region]:focus { outline: none; }
  [data-zoom-region]:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; border-radius: 8px; }
  @container map (max-width: 720px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @container map (max-width: 440px) {
    .grid { grid-template-columns: minmax(0, 1fr); }
  }
</style>
