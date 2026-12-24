import type { BlockId, GcChoice, ItemTypes, LaneId, Params, RamGb } from '../engine/types';
import type { Lang } from '../i18n/types';
import type { Recording } from '../engine/jfr';
import { STORY_TOTAL_MS } from '../engine/timescale';
import { ALL_LANES, DEFAULT_LANES } from '../engine/lanes';
export { startHeightReporter } from './resize';

export type Mode = 'map' | 'compare' | 'timeline';
/** Seconds of run the timeline's window shows. */
export type WindowSec = 2 | 10 | 30;
export type Speed = 0.25 | 0.5 | 1 | 2 | 4;
export interface ViewConfig {
  scenario: string; mode: Mode; lanes: LaneId[]; lane: LaneId; zoom: BlockId | null;
  win: WindowSec; rec: Recording;
  /** Timeline event the reader chose: its index in the lane's JFR events. It counts only at the instant it starts (see `chosenEvent`). */
  ev: number | null;
  t: number; autoplay: boolean; speed: Speed; lang: Lang | null; params: Params;
}

export const DEFAULT_PARAMS: Params = {
  cores: 4, containerCpuLimit: null, beans: 50, load: 1000, tieredCompilation: true, tieredStopAtLevel: 4, itemTypes: 2, inlining: true, gc: 'default', ramGb: 2, aotCache: 'accepted', threads: 'platform', ioMs: 0,
};

const BLOCKS: BlockId[] = ['source', 'javac', 'classloading', 'memory', 'engine', 'cpu', 'augmentation', 'native-image', 'aot-cache'];
/** Friendlier zoom names accepted in URLs (spec §8 uses `zoom=jit`). */
const ZOOM_ALIASES = new Map<string, BlockId>([['jit', 'engine']]);
const GCS: GcChoice[] = ['default', 'serial', 'parallel', 'g1', 'zgc'];
const RAMS: RamGb[] = [1, 2, 4, 8, 16];
const ITEM_TYPES: ItemTypes[] = [1, 2, 3];
const SPEEDS: Speed[] = [0.25, 0.5, 1, 2, 4];
const MODES: Mode[] = ['map', 'compare', 'timeline'];
const WINDOWS: WindowSec[] = [2, 10, 30];
const RECORDINGS: Recording[] = ['all', 'default', 'profile'];
const DEFAULT_SCENARIO = 'orders';

function num(v: string | null): number | null {
  if (v === null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function int(v: string | null, def: number, min: number, max: number): number {
  const n = num(v);
  return n === null ? def : Math.min(max, Math.max(min, Math.round(n)));
}

export function parseConfig(q: URLSearchParams, knownScenarios: string[]): ViewConfig {
  const sc = q.get('scenario');
  const scenario = sc !== null && knownScenarios.includes(sc) ? sc : DEFAULT_SCENARIO;
  const mode = MODES.find(m => m === q.get('mode')) ?? 'compare';
  const requested = (q.get('lanes') ?? '').split(',').map(s => s.trim());
  const picked = ALL_LANES.filter(l => requested.includes(l));
  const lanes = picked.length ? picked : [...DEFAULT_LANES];
  const ln = q.get('lane');
  const lane = ALL_LANES.find(l => l === ln) ?? 'quarkus-jvm';
  const z = q.get('zoom');
  const zoom = BLOCKS.find(b => b === (ZOOM_ALIASES.get(z ?? '') ?? z)) ?? null;
  const win = WINDOWS.find(w => w === num(q.get('win'))) ?? 10;
  const rec = RECORDINGS.find(r => r === q.get('rec')) ?? 'all';
  const evText = q.get('ev') ?? '';
  const ev = /^\d+$/.test(evText) && Number.isSafeInteger(Number(evText)) ? Number(evText) : null;
  const tSec = num(q.get('t'));
  const t = tSec === null ? 0 : Math.min(STORY_TOTAL_MS, Math.max(0, tSec * 1000));
  const sp = num(q.get('speed'));
  const speed = SPEEDS.find(s => s === sp) ?? 1;
  const lg = q.get('lang');
  const lang: Lang | null = lg === 'pt' || lg === 'en' ? lg : null;
  const cpu = num(q.get('cpuLimit'));
  const params: Params = {
    cores: int(q.get('cores'), DEFAULT_PARAMS.cores, 1, 256),
    containerCpuLimit: cpu !== null && cpu > 0 ? cpu : null,
    beans: int(q.get('beans'), DEFAULT_PARAMS.beans, 1, 2000),
    load: int(q.get('load'), DEFAULT_PARAMS.load, 1, 100000),
    tieredCompilation: q.get('tiered') === '0' ? false : true,
    tieredStopAtLevel: q.get('stopAt') === '1' ? 1 : 4,
    itemTypes: ITEM_TYPES.find(n => n === num(q.get('types'))) ?? DEFAULT_PARAMS.itemTypes,
    inlining: q.get('inline') !== '0',
    gc: GCS.find(g => g === q.get('gc')) ?? DEFAULT_PARAMS.gc,
    ramGb: RAMS.find(r => r === num(q.get('ram'))) ?? DEFAULT_PARAMS.ramGb,
    aotCache: q.get('aotCache') === 'rejected' ? 'rejected' : 'accepted',
    threads: q.get('threads') === 'virtual' ? 'virtual' : 'platform',
    ioMs: int(q.get('io'), DEFAULT_PARAMS.ioMs, 0, 1000),
  };
  return { scenario, mode, lanes, lane, zoom, win, rec, ev, t, autoplay: q.get('autoplay') === '1', speed, lang, params };
}

/** Every URL query key, in its canonical case. */
export const CONFIG_KEYS = [
  'scenario', 'mode', 'lanes', 'lane', 'zoom', 'win', 'rec', 'ev', 't', 'autoplay', 'speed', 'lang',
  'cores', 'cpuLimit', 'beans', 'load', 'tiered', 'stopAt', 'types', 'inline', 'gc', 'ram', 'threads', 'io', 'aotCache',
] as const;

/**
 * Element attributes → the URL query parseConfig reads. HTML lowercases attribute names
 * (`cpulimit`, `stopat`), so names match the keys in any case; unknown attributes are dropped.
 */
export function queryFromAttributes(attrs: Iterable<{ name: string; value: string }>): URLSearchParams {
  const byLower = new Map<string, string>(CONFIG_KEYS.map((k) => [k.toLowerCase(), k]));
  const q = new URLSearchParams();
  for (const { name, value } of attrs) {
    const key = byLower.get(name.toLowerCase());
    if (key) q.set(key, value);
  }
  return q;
}

/** Serializes only non-default fields; no leading '?'. */
export function toQuery(c: ViewConfig): string {
  const q = new URLSearchParams();
  const p = c.params, d = DEFAULT_PARAMS;
  if (c.scenario !== DEFAULT_SCENARIO) q.set('scenario', c.scenario);
  if (c.mode !== 'compare') q.set('mode', c.mode);
  const lanes = ALL_LANES.filter(l => c.lanes.includes(l));
  const isDefault = lanes.length === DEFAULT_LANES.length && DEFAULT_LANES.every((l) => lanes.includes(l));
  if (lanes.length && !isDefault) q.set('lanes', lanes.join(','));
  if (c.lane !== 'quarkus-jvm') q.set('lane', c.lane);
  if (c.zoom) q.set('zoom', c.zoom);
  if (c.win !== 10) q.set('win', String(c.win));
  if (c.rec !== 'all') q.set('rec', c.rec);
  if (c.ev !== null && c.mode === 'timeline') q.set('ev', String(c.ev));
  if (c.t !== 0) q.set('t', String(Math.round(c.t) / 1000));
  if (c.autoplay) q.set('autoplay', '1');
  if (c.speed !== 1) q.set('speed', String(c.speed));
  if (c.lang) q.set('lang', c.lang);
  if (p.cores !== d.cores) q.set('cores', String(p.cores));
  if (p.containerCpuLimit !== null) q.set('cpuLimit', String(p.containerCpuLimit));
  if (p.beans !== d.beans) q.set('beans', String(p.beans));
  if (p.load !== d.load) q.set('load', String(p.load));
  if (!p.tieredCompilation) q.set('tiered', '0');
  if (p.tieredStopAtLevel !== d.tieredStopAtLevel) q.set('stopAt', String(p.tieredStopAtLevel));
  if (p.itemTypes !== d.itemTypes) q.set('types', String(p.itemTypes));
  if (!p.inlining) q.set('inline', '0');
  if (p.gc !== d.gc) q.set('gc', p.gc);
  if (p.ramGb !== d.ramGb) q.set('ram', String(p.ramGb));
  if (p.aotCache === 'rejected') q.set('aotCache', 'rejected');
  if (p.threads !== d.threads) q.set('threads', p.threads);
  if (p.ioMs !== d.ioMs) q.set('io', String(p.ioMs));
  return q.toString();
}
