import { describe, it, expect } from 'vitest';
import { CONFIG_STRINGS } from '../../src/config/strings';
import { UI_STRINGS } from '../../src/i18n/strings';
import { t, detectLang } from '../../src/i18n/i18n';

describe('i18n', () => {
  it('every UI string has non-empty pt and en', () => {
    for (const [key, v] of Object.entries(UI_STRINGS)) {
      expect(v.pt.trim(), key).not.toBe('');
      expect(v.en.trim(), key).not.toBe('');
    }
  });

  it('every string of the configuration page has non-empty pt and en, with the same values and code', () => {
    const marks = (s: string) => (s.match(/\{\w+\}|`/g) ?? []).sort();
    for (const [key, v] of Object.entries(CONFIG_STRINGS)) {
      expect(v.pt.trim(), key).not.toBe('');
      expect(v.en.trim(), key).not.toBe('');
      expect(marks(v.en), key).toEqual(marks(v.pt));
    }
  });

  it('detectLang', () => {
    expect(detectLang('pt-BR')).toBe('pt');
    expect(detectLang('pt')).toBe('pt');
    expect(detectLang('en-US')).toBe('en');
    expect(detectLang('fr')).toBe('en');
    expect(detectLang(undefined)).toBe('en');
  });

  it('t resolves lane names', () => {
    expect(t('lane.traditional', 'pt')).toBe('Framework tradicional (reflection em runtime)');
    expect(t('lane.traditional', 'en')).toBe('Traditional framework (runtime reflection)');
  });
});
