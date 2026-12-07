/**
 * Starts downloading the visitor's language while the main bundle is still
 * downloading, instead of after it has run. The built page loads this file as
 * a small script of its own, so it must not import anything from the app.
 *
 * scripts/vite-lazy-locales.ts adds the script tag and writes each language's
 * chunk URL on it. A wrong guess only costs an unused download: ./i18n.ts
 * still loads and shows the language i18next detects.
 */
import { guessStartupLanguage } from './bundledLanguages';

const chunkUrl = document
  .querySelector<HTMLScriptElement>('script[data-language-preload]')
  ?.dataset[guessStartupLanguage()];

// A failed download is not an error here; i18n requests the chunk again.
if (chunkUrl) void import(/* @vite-ignore */ chunkUrl).catch(() => {});
