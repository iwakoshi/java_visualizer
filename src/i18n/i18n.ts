import { UI_STRINGS, type UiKey } from './strings';
import type { Lang, Localized } from './types';

export function loc(text: Localized, lang: Lang): string {
  return text[lang];
}

export function t(key: UiKey, lang: Lang): string {
  return UI_STRINGS[key][lang];
}

export function detectLang(navigatorLanguage: string | undefined): Lang {
  return navigatorLanguage?.toLowerCase().startsWith('pt') ? 'pt' : 'en';
}
