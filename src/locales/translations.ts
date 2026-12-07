import ko from './ko';
import en from './en';

export type Language = 'ko' | 'en';

/**
 * Both languages in one object, for tests and scripts.
 *
 * App code must not import this module (or ko.ts / en.ts directly): that would
 * put both languages back into the first-load bundle. The app gets its texts
 * through ./i18n, which downloads only the language in use.
 */
export const translations = { ko, en };
