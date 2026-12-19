<script lang="ts">
  import type { MemoryState } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import { HEAP_COLORS } from './heapColors';
  import { fmtMb } from './format';
  import { gridCells, regionRoles, ZGC_PAGE_MB, type Role } from './regions';

  /**
   * G1 regions or ZGC pages as a grid of squares (spec 2026-12-18-gc-phase §5.4). G1 colors each by role; ZGC only by
   * generation (young or old). Cells keep their place between frames (regionRoles with the previous roles).
   */
  let { heap, kind, fast, animate }: { heap: MemoryState['heap']; kind: 'g1' | 'zgc'; fast: boolean; animate: boolean } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const unitMb = $derived(kind === 'g1' ? heap.layout.regionMb : ZGC_PAGE_MB);
  const grid = $derived(gridCells(heap.layout.heapMb, unitMb));
  /** Last roles drawn: plain (not reactive) memory between frames, so a frame never reshuffles the grid. */
  let prev: Role[] | undefined;
  const roles = $derived.by(() => {
    const shown = fast ? { ...heap, edenMb: heap.layout.edenMb } : heap;
    const r = regionRoles(shown, grid.cells, prev);
    prev = r;
    return r;
  });
  const gen = (r: Role) => (r === 'free' ? 'free' : r === 'old' ? 'old' : 'young');
  const color = (r: Role) => (kind === 'zgc' ? HEAP_COLORS[gen(r)] : HEAP_COLORS[r]);
  const note = $derived.by(() => {
    const key = kind === 'g1' ? 'mem.heap.gridNote' : 'mem.heap.pagesNote';
    const text = t(grid.perCell === 1 ? `${key}.one` : key, lang);
    return text.replace('{n}', String(grid.perCell)).replace('{mb}', fmtMb(unitMb, lang));
  });
  const legend = $derived(kind === 'g1'
    ? (['eden', 'survivor', 'old', 'free'] as const).map((r) => ({ id: r, color: HEAP_COLORS[r], label: t(`mem.heap.${r}`, lang) }))
    : (['young', 'old', 'free'] as const).map((g) => ({ id: g, color: HEAP_COLORS[g], label: t(`mem.heap.${g}`, lang) })));
</script>

<div class="wrap">
  <div class="grid" data-testid={kind === 'g1' ? 'g1-grid' : 'zgc-pages'} data-cells={grid.cells} aria-hidden="true">
    {#each roles as r, i (i)}
      <span class="cell" class:animate class:held={fast && r === 'eden'} data-testid="cell" data-role={r} data-gen={gen(r)}
        style:background={color(r)}></span>
    {/each}
  </div>
  <div class="foot">
    <span class="legend">
      {#each legend as l (l.id)}<span><i style:background={l.color}></i>{l.label}</span>{/each}
    </span>
    <span class="note" data-testid="grid-note">{note}</span>
  </div>
</div>

<style>
  .grid { display: grid; grid-template-columns: repeat(32, minmax(0, 1fr)); gap: 1px; }
  .cell { aspect-ratio: 1; border-radius: 1px; min-width: 0; }
  .cell[data-role='free'] { box-shadow: inset 0 0 0 1px #374151; }
  .cell.animate { transition: background-color .3s linear; }
  .cell.held { opacity: .45; }
  .foot { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 10px; margin-top: 4px; font-size: 10px; color: #9ca3af; }
  .legend { display: flex; flex-wrap: wrap; gap: 2px 8px; }
  .legend i { display: inline-block; width: 8px; height: 8px; border-radius: 1px; margin-right: 3px; vertical-align: -1px; box-shadow: inset 0 0 0 1px #374151; }
  .note { font-family: ui-monospace, Menlo, monospace; }
</style>
