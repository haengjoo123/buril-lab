/** The languages the app ships. src/locales has one file of texts per entry. */
export const BUNDLED_LANGUAGES = ['ko', 'en'] as const;

export type BundledLanguage = (typeof BUNDLED_LANGUAGES)[number];

export const FALLBACK_LANGUAGE: BundledLanguage = 'en';

function bundledLanguage(lng: string): BundledLanguage | null {
  const code = lng.split(/[-_]/)[0].toLowerCase();
  return BUNDLED_LANGUAGES.find((language) => language === code) ?? null;
}

/** The language i18next resolves `lng` to: 'ko-KR' -> 'ko', anything unsupported -> 'en'. */
export function bundledLanguageFor(lng: string): BundledLanguage {
  return bundledLanguage(lng) ?? FALLBACK_LANGUAGE;
}

/**
 * The language the app is about to start in, before i18next has run.
 * Follows the detection order configured in ./i18n.ts: `?lng=`, the saved
 * choice, then the browser's languages; the first supported one wins.
 */
export function guessStartupLanguage(): BundledLanguage {
  const candidates: Array<string | null | undefined> = [];
  try {
    candidates.push(new URLSearchParams(window.location.search).get('lng'));
    candidates.push(window.localStorage.getItem('i18nextLng'));
  } catch {
    // Storage can be blocked; the browser's languages still apply.
  }
  candidates.push(...(navigator.languages ?? []), navigator.language);

  for (const candidate of candidates) {
    const language = candidate ? bundledLanguage(candidate) : null;
    if (language) return language;
  }
  return FALLBACK_LANGUAGE;
}
