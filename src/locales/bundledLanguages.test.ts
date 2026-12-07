// @vitest-environment jsdom
import { createInstance } from 'i18next'
import LanguageDetector from 'i18next-browser-languagedetector'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bundledLanguageFor, guessStartupLanguage } from './bundledLanguages'

/** The language i18next itself starts in, with the detection settings of src/locales/i18n.ts. */
async function detectedByI18next(): Promise<string> {
  const instance = createInstance()
  await instance.use(LanguageDetector).init({
    resources: {},
    supportedLngs: ['en', 'ko'],
    load: 'languageOnly',
    fallbackLng: 'en',
    detection: { order: ['querystring', 'localStorage', 'navigator'], lookupQuerystring: 'lng', caches: [] },
  })
  return instance.languages[0]
}

function visit({ query = '', saved, browser }: { query?: string; saved?: string; browser: string[] }) {
  window.history.replaceState(null, '', `/${query}`)
  window.localStorage.clear()
  if (saved) window.localStorage.setItem('i18nextLng', saved)
  vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(browser)
  vi.spyOn(window.navigator, 'language', 'get').mockReturnValue(browser[0] ?? '')
}

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
  window.history.replaceState(null, '', '/')
})

describe('bundledLanguageFor', () => {
  it('maps regional codes to the shipped language and everything else to English', () => {
    expect(bundledLanguageFor('ko')).toBe('ko')
    expect(bundledLanguageFor('ko-KR')).toBe('ko')
    expect(bundledLanguageFor('KO_kr')).toBe('ko')
    expect(bundledLanguageFor('en-US')).toBe('en')
    expect(bundledLanguageFor('ja')).toBe('en')
    expect(bundledLanguageFor('kok')).toBe('en')
  })
})

describe('guessStartupLanguage', () => {
  // The guess decides which chunk is requested early. If it disagrees with
  // i18next, the visitor downloads a language they do not need.
  it.each([
    { name: 'Korean browser', browser: ['ko-KR', 'ko', 'en-US'] },
    { name: 'English browser', browser: ['en-US', 'en'] },
    { name: 'unsupported browser language', browser: ['ja-JP', 'ja'] },
    { name: 'unsupported first, Korean second', browser: ['ja-JP', 'ko-KR'] },
    { name: 'saved choice over the browser', saved: 'en', browser: ['ko-KR'] },
    { name: 'saved regional code', saved: 'ko-KR', browser: ['en-US'] },
    { name: 'query string over the saved choice', query: '?lng=en', saved: 'ko', browser: ['ko-KR'] },
    { name: 'unsupported query string falls through', query: '?lng=ja', saved: 'ko', browser: ['en-US'] },
    { name: 'no browser languages', browser: [] },
  ])('agrees with i18next: $name', async (scenario) => {
    visit(scenario)

    expect(guessStartupLanguage()).toBe(await detectedByI18next())
  })
})
