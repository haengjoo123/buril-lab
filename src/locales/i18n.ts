import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
// The web app's build swaps this for ./languageSource.lazy.ts (scripts/vite-lazy-locales.ts).
import languageSource from './languageSource';

i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: languageSource.initialResources,
    supportedLngs: ['en', 'ko'],
    load: 'languageOnly',
    fallbackLng: 'en',
    interpolation: {
      escapeValue: false, // React already safeguards from XSS
    },
    detection: {
      order: ['querystring', 'localStorage', 'navigator'],
      lookupQuerystring: 'lng',
      caches: ['localStorage'],
    },
  });

/**
 * Resolves once the detected language can be translated.
 *
 * In the web app the texts arrive as a separate chunk: until this resolves
 * `i18n.t` returns raw keys, so render (and translate) only after it.
 * Everywhere else both languages are bundled and it is already resolved.
 */
export const i18nReady: Promise<void> = languageSource.start(i18n);

export default i18n;
