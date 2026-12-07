import type { i18n as I18n, Resource } from 'i18next';
import { translations } from './translations';

/** Where the i18n instance gets its texts from. */
export type LanguageSource = {
  /** Texts the instance has from the moment it is created. */
  initialResources: Resource;
  /**
   * Called once, right after init.
   * Resolves when the detected language can be translated.
   */
  start: (instance: I18n) => Promise<void>;
};

/**
 * Every language, bundled: `i18n.t` works right after import.
 * Tests, the inventory import worker and server functions use this module.
 *
 * The web app does not. Its build swaps this file for ./languageSource.lazy.ts
 * (see scripts/vite-lazy-locales.ts), so a visitor downloads one language only.
 */
const languageSource: LanguageSource = {
  initialResources: {
    en: { translation: translations.en },
    ko: { translation: translations.ko },
  },
  start: () => Promise.resolve(),
};

export default languageSource;
