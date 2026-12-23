<script lang="ts">
  import { ALL_LANES } from '../../engine/lanes';
  import type { LaneId } from '../../engine/types';
  import { t } from '../../i18n/i18n';
  import { resolveCollector } from '../../flags/rules';
  import { getJv } from '../context';
  import Panel from './Panel.svelte';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const p = $derived(jv.config.params);
  const uid = $props.id();

  const LANES = ALL_LANES;
  const MAX_CORES = 64;
  const TYPES = [1, 2, 3] as const;
  const GCS = ['serial', 'parallel', 'g1', 'zgc'] as const;
  const GC_NAME = { serial: 'Serial', parallel: 'Parallel', g1: 'G1', zgc: 'ZGC' } as const;
  const RAMS = [1, 2, 4, 8, 16] as const;

  /** "Padrão (G1)" or "Padrão (Serial: menos de 2 CPUs)": what `gc=default` resolves to with the current cores and memory. */
  const defaultLabel = $derived.by(() => {
    const r = resolveCollector('traditional', { ...p, gc: 'default' });
    const name = GC_NAME[r.collector];
    const why = r.why === 'few-cpus' || r.why === 'little-ram' ? `: ${t(`settings.gc.why.${r.why}` as const, lang)}` : '';
    return `${t('settings.gc.default', lang)} (${name}${why})`;
  });

  const clampInt = (v: string, min: number, max: number): number | null => {
    const n = Number(v);
    if (v.trim() === '' || !Number.isFinite(n)) return null;
    return Math.min(max, Math.max(min, Math.round(n)));
  };

  function setCores(v: string) {
    const n = clampInt(v, 1, 256);
    if (n === null) return;
    p.cores = n;
    if (p.containerCpuLimit !== null && p.containerCpuLimit > n) p.containerCpuLimit = n;
  }
  function setLimited(on: boolean) {
    p.containerCpuLimit = on ? Math.min(2, p.cores) : null;
  }
  function setLimit(v: string) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) p.containerCpuLimit = Math.min(n, p.cores);
  }
  function setInt(key: 'beans' | 'load' | 'ioMs', v: string, min: number, max: number) {
    const n = clampInt(v, min, max);
    if (n !== null) p[key] = n;
  }

  /**
   * Values of sliders being dragged. Each param change re-simulates (~100 ms), so `input` only updates
   * the displayed value and the param is applied on `change` (release, or each keyboard step). As overridden
   * deriveds they fall back to the param whenever it changes, even if a drag ended without `change`.
   */
  let cores = $derived(String(p.cores));
  let limit = $derived(String(p.containerCpuLimit ?? ''));
  let beans = $derived(String(p.beans));
  let io = $derived(String(p.ioMs));
  /** The wait slider goes to 200 ms in steps of 5; a value from the URL that does not fit widens the range or the steps. */
  const IO_MAX = 200;
  const ioMax = $derived(Math.max(IO_MAX, p.ioMs));
  const ioStep = $derived(p.ioMs > IO_MAX || p.ioMs % 5 !== 0 ? 1 : 5);
</script>

<Panel title={t('panel.settings', lang)} color="#93c5fd" icon="sliders" testid="settings-panel">
  <div class="form">
    <label for="{uid}-lane">{t('settings.lane', lang)}</label>
    <select id="{uid}-lane" value={jv.config.lane} onchange={(e) => (jv.config.lane = e.currentTarget.value as LaneId)}>
      {#each LANES as l (l)}<option value={l}>{t(`lane.${l}` as const, lang)}</option>{/each}
    </select>

    <label for="{uid}-cores">{t('settings.cores', lang)}</label>
    <div class="row">
      <input id="{uid}-cores" type="range" min="1" max={Math.max(MAX_CORES, p.cores)} step="1" value={cores}
        oninput={(e) => (cores = e.currentTarget.value)} onchange={(e) => setCores(e.currentTarget.value)} />
      <output class="num">{cores}</output>
    </div>

    <label class="check">
      <input type="checkbox" checked={p.containerCpuLimit !== null} onchange={(e) => setLimited(e.currentTarget.checked)} />
      {t('settings.containerLimit', lang)}
    </label>
    {#if p.containerCpuLimit !== null}
      <label for="{uid}-limit">{t('settings.cpuLimit', lang)}</label>
      <div class="row">
        <input id="{uid}-limit" type="range" min="0.5" max={p.cores} step="0.5" value={limit}
          oninput={(e) => (limit = e.currentTarget.value)} onchange={(e) => setLimit(e.currentTarget.value)} />
        <output class="num">{limit}</output>
      </div>
    {/if}

    {#if jv.config.lane === 'native'}
      <span class="lbl">{t('settings.gc', lang)}</span>
      <p class="hint" data-testid="gc-native-note">{t('settings.gc.native', lang)}</p>
    {:else}
      <label for="{uid}-gc">{t('settings.gc', lang)}</label>
      <select id="{uid}-gc" value={p.gc} onchange={(e) => (p.gc = e.currentTarget.value as typeof p.gc)}>
        <option value="default">{defaultLabel}</option>
        {#each GCS as g (g)}<option value={g}>{GC_NAME[g]}</option>{/each}
      </select>
    {/if}

    <label for="{uid}-ram">{t('settings.ram', lang)}</label>
    <select id="{uid}-ram" value={String(p.ramGb)} onchange={(e) => (p.ramGb = Number(e.currentTarget.value) as typeof p.ramGb)}>
      {#each RAMS as r (r)}<option value={String(r)}>{r} GB</option>{/each}
    </select>

    <label for="{uid}-beans">{t('settings.beans', lang)}</label>
    <div class="row">
      <input id="{uid}-beans" type="range" min="1" max="2000" step="1" value={beans}
        oninput={(e) => (beans = e.currentTarget.value)} onchange={(e) => setInt('beans', e.currentTarget.value, 1, 2000)} />
      <output class="num">{beans}</output>
    </div>

    <label for="{uid}-load">{t('settings.load', lang)}</label>
    <input id="{uid}-load" class="num-input" type="number" min="1" max="100000" step="100" value={p.load}
      onchange={(e) => setInt('load', e.currentTarget.value, 1, 100000)} />

    <label for="{uid}-threads">{t('settings.threads', lang)}</label>
    <select id="{uid}-threads" value={p.threads} onchange={(e) => (p.threads = e.currentTarget.value === 'virtual' ? 'virtual' : 'platform')}>
      <option value="platform">{t('settings.threads.platform', lang)}</option>
      <option value="virtual">{t('settings.threads.virtual', lang)}</option>
    </select>

    <label for="{uid}-io">{t('settings.io', lang)}</label>
    <div class="row">
      <input id="{uid}-io" type="range" min="0" max={ioMax} step={ioStep} value={io}
        oninput={(e) => (io = e.currentTarget.value)} onchange={(e) => setInt('ioMs', e.currentTarget.value, 0, 1000)} />
      <output class="num ms">{io} ms</output>
    </div>
    {#if p.threads === 'virtual' && p.ioMs === 0}
      <p class="hint" data-testid="threads-hint">{t('settings.threads.hint', lang)}</p>
    {/if}

    <label for="{uid}-types">{t('settings.types', lang)}</label>
    <select id="{uid}-types" value={String(p.itemTypes)} onchange={(e) => (p.itemTypes = Number(e.currentTarget.value) as typeof p.itemTypes)}>
      {#each TYPES as n (n)}<option value={String(n)}>{t(`settings.types.${n}` as const, lang)}</option>{/each}
    </select>

    <label class="check">
      <input type="checkbox" checked={p.tieredCompilation} onchange={(e) => (p.tieredCompilation = e.currentTarget.checked)} />
      {t('settings.tiered', lang)}
    </label>

    <label for="{uid}-stop">{t('settings.stopAt', lang)}</label>
    <select id="{uid}-stop" value={String(p.tieredStopAtLevel)} disabled={!p.tieredCompilation}
      onchange={(e) => (p.tieredStopAtLevel = e.currentTarget.value === '1' ? 1 : 4)}>
      <option value="4">{t('settings.stopAt.4', lang)}</option>
      <option value="1">{t('settings.stopAt.1', lang)}</option>
    </select>

    <label class="check">
      <input type="checkbox" checked={p.inlining} onchange={(e) => (p.inlining = e.currentTarget.checked)} />
      {t('settings.inlining', lang)}
    </label>

    <label for="{uid}-aot">{t('settings.aotCache', lang)}</label>
    <select id="{uid}-aot" value={p.aotCache} onchange={(e) => (p.aotCache = e.currentTarget.value === 'rejected' ? 'rejected' : 'accepted')}>
      <option value="accepted">{t('settings.aotCache.accepted', lang)}</option>
      <option value="rejected">{t('settings.aotCache.rejected', lang)}</option>
    </select>
    <p class="hint">{t('settings.aotCache.hint', lang)}</p>
  </div>
</Panel>

<style>
  .form { display: flex; flex-direction: column; gap: 4px; }
  label, .lbl { color: #9ca3af; font-size: 11px; margin-top: 4px; }
  .check { display: flex; align-items: center; gap: 6px; color: #d1d5db; }
  .row { display: flex; align-items: center; gap: 8px; }
  .row input { flex: 1; min-width: 0; accent-color: #93c5fd; }
  .num { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; min-width: 4ch; text-align: right; color: #e5e7eb; }
  /* room for "1000 ms", so the slider keeps its width during a drag */
  .num.ms { min-width: 7ch; white-space: nowrap; }
  select, .num-input {
    font: inherit; font-size: 12px; color: #e5e7eb; background: #111827;
    border: 1px solid #374151; border-radius: 4px; padding: 3px 4px; max-width: 100%;
  }
  .num-input { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .hint { margin: 0; color: #6b7280; font-size: 11px; }
  select:disabled { opacity: .5; }
  input:focus-visible, select:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
