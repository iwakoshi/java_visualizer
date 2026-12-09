<script lang="ts">
  import type { LaneId } from '../../engine/types';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import Panel from './Panel.svelte';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const p = $derived(jv.config.params);
  const uid = $props.id();

  const LANES: LaneId[] = ['traditional', 'quarkus-jvm', 'native'];
  const MAX_CORES = 64;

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
  function setInt(key: 'beans' | 'load', v: string, min: number, max: number) {
    const n = clampInt(v, min, max);
    if (n !== null) p[key] = n;
  }

  /**
   * Values of sliders being dragged. Each param change re-simulates (~100 ms), so `input` only updates
   * the displayed value and the param is applied on `change` (release, or each keyboard step).
   */
  let drag = $state<{ cores?: string; limit?: string; beans?: string }>({});
  function commit(key: 'cores' | 'limit' | 'beans', v: string, apply: (v: string) => void) {
    drag[key] = undefined;
    apply(v);
  }
</script>

<Panel title={t('panel.settings', lang)} color="#93c5fd" icon="sliders" testid="settings-panel">
  <div class="form">
    <label for="{uid}-lane">{t('settings.lane', lang)}</label>
    <select id="{uid}-lane" value={jv.config.lane} onchange={(e) => (jv.config.lane = e.currentTarget.value as LaneId)}>
      {#each LANES as l (l)}<option value={l}>{t(`lane.${l}` as const, lang)}</option>{/each}
    </select>

    <label for="{uid}-cores">{t('settings.cores', lang)}</label>
    <div class="row">
      <input id="{uid}-cores" type="range" min="1" max={Math.max(MAX_CORES, p.cores)} step="1" value={drag.cores ?? p.cores}
        oninput={(e) => (drag.cores = e.currentTarget.value)} onchange={(e) => commit('cores', e.currentTarget.value, setCores)} />
      <output class="num">{drag.cores ?? p.cores}</output>
    </div>

    <label class="check">
      <input type="checkbox" checked={p.containerCpuLimit !== null} onchange={(e) => setLimited(e.currentTarget.checked)} />
      {t('settings.containerLimit', lang)}
    </label>
    {#if p.containerCpuLimit !== null}
      <label for="{uid}-limit">{t('settings.cpuLimit', lang)}</label>
      <div class="row">
        <input id="{uid}-limit" type="range" min="0.5" max={p.cores} step="0.5" value={drag.limit ?? p.containerCpuLimit}
          oninput={(e) => (drag.limit = e.currentTarget.value)} onchange={(e) => commit('limit', e.currentTarget.value, setLimit)} />
        <output class="num">{drag.limit ?? p.containerCpuLimit}</output>
      </div>
    {/if}

    <label for="{uid}-beans">{t('settings.beans', lang)}</label>
    <div class="row">
      <input id="{uid}-beans" type="range" min="1" max="2000" step="1" value={drag.beans ?? p.beans}
        oninput={(e) => (drag.beans = e.currentTarget.value)} onchange={(e) => commit('beans', e.currentTarget.value, (v) => setInt('beans', v, 1, 2000))} />
      <output class="num">{drag.beans ?? p.beans}</output>
    </div>

    <label for="{uid}-load">{t('settings.load', lang)}</label>
    <input id="{uid}-load" class="num-input" type="number" min="1" max="100000" step="100" value={p.load}
      onchange={(e) => setInt('load', e.currentTarget.value, 1, 100000)} />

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
  </div>
</Panel>

<style>
  .form { display: flex; flex-direction: column; gap: 4px; }
  label { color: #9ca3af; font-size: 11px; margin-top: 4px; }
  .check { display: flex; align-items: center; gap: 6px; color: #d1d5db; }
  .row { display: flex; align-items: center; gap: 8px; }
  .row input { flex: 1; min-width: 0; accent-color: #93c5fd; }
  .num { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; min-width: 4ch; text-align: right; color: #e5e7eb; }
  select, .num-input {
    font: inherit; font-size: 12px; color: #e5e7eb; background: #111827;
    border: 1px solid #374151; border-radius: 4px; padding: 3px 4px; max-width: 100%;
  }
  .num-input { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  select:disabled { opacity: .5; }
  input:focus-visible, select:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
