import type { Lang } from '../../../i18n/types';

/** Megabytes with at most one decimal, in the reader's number format. */
export function fmtMb(mb: number, lang: Lang): string {
  return `${mb.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: 1 })} MB`;
}

/** Share of `size` taken by `used`, as a CSS percentage clamped to 0..100. */
export const pct = (used: number, size: number): string => `${Math.min(100, Math.max(0, size > 0 ? (used / size) * 100 : 0))}%`;

/** A pause in ms: one decimal below 10 ms (ZGC's are 0.5 ms), whole ms above; "—" when there was none. */
export function fmtPause(ms: number | null, lang: Lang): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  return `${ms.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: ms < 10 ? 1 : 0 })} ms`;
}

/** Collector names: proper nouns, the same in both languages. */
export const COLLECTOR_NAME = { serial: 'Serial', parallel: 'Parallel', g1: 'G1', zgc: 'ZGC' } as const;
