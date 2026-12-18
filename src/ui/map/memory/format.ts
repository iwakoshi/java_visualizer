import type { Lang } from '../../../i18n/types';

/** Megabytes with at most one decimal, in the reader's number format. */
export function fmtMb(mb: number, lang: Lang): string {
  return `${mb.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US', { maximumFractionDigits: 1 })} MB`;
}

/** Share of `size` taken by `used`, as a CSS percentage clamped to 0..100. */
export const pct = (used: number, size: number): string => `${Math.min(100, Math.max(0, size > 0 ? (used / size) * 100 : 0))}%`;
