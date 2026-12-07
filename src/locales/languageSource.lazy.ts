import type { LanguageSource } from './languageSource';
import { bundledLanguageFor, type BundledLanguage } from './bundledLanguages';

/** One chunk per language. */
const languageChunks: Record<BundledLanguage, () => Promise<{ default: Record<string, string> }>> = {
  ko: () => import('./ko'),
  en: () => import('./en'),
};

/**
 * The web app's language source: texts arrive one language at a time, each
 * from its own chunk. scripts/vite-lazy-locales.ts puts this module in place
 * of ./languageSource.ts when it builds or serves the app.
 *
 * ko.ts and en.ts define exactly the same keys (translations.test.ts checks),
 * so the active language never needs the other one as a fallback.
 */
const languageSource: LanguageSource = {
  // Empty, but set: with `resources` given, init runs synchronously, so the
  // language is already detected when start() is called.
  initialResources: {},

  start(instance) {
    const loads: Partial<Record<BundledLanguage, Promise<void>>> = {};

    const load = (lng: string): Promise<void> => {
      const language = bundledLanguageFor(lng);
      loads[language] ??= languageChunks[language]().then(
        (module) => {
          instance.addResourceBundle(language, 'translation', module.default);
        },
        (error: unknown) => {
          // Forget the failed attempt so a later switch can try again.
          delete loads[language];
          throw error;
        },
      );
      return loads[language];
    };

    // i18next would switch at once and show raw keys until the texts arrive.
    // Every caller of changeLanguage therefore waits for the language's chunk first.
    const switchLanguage = instance.changeLanguage.bind(instance);
    let latestSwitch = 0;

    instance.changeLanguage = async (lng, callback) => {
      const request = ++latestSwitch;
      await load(lng ?? instance.language);
      if (request !== latestSwitch) {
        // A newer request started while this chunk was loading; that one decides the language.
        callback?.(null, instance.t);
        return instance.t;
      }
      return switchLanguage(lng, callback);
    };

    // Switching to the detected language again, now that its texts are there,
    // also lets i18next record it as the resolved language.
    return instance.changeLanguage(instance.language).then(() => undefined);
  },
};

export default languageSource;
