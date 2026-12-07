// @vitest-environment node
import { createInstance, type i18n as I18n } from 'i18next'
import { describe, expect, it } from 'vitest'
import lazySource from './languageSource.lazy'
import { translations } from './translations'

/** An instance set up like src/locales/i18n.ts, starting in `lng`. */
async function startApp(lng: string): Promise<{ instance: I18n; ready: Promise<void> }> {
  const instance = createInstance()
  await instance.init({
    lng,
    // i18next keeps and fills the object it is given; each instance here needs its own.
    resources: { ...lazySource.initialResources },
    supportedLngs: ['en', 'ko'],
    load: 'languageOnly',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
  })
  return { instance, ready: lazySource.start(instance) }
}

describe('lazy language source', () => {
  it('loads only the language the app starts in', async () => {
    const { instance, ready } = await startApp('ko-KR')

    // Detection is synchronous; the texts are not there yet.
    expect(instance.language).toBe('ko-KR')
    expect(instance.hasResourceBundle('ko', 'translation')).toBe(false)

    await ready

    expect(instance.language).toBe('ko-KR')
    expect(instance.resolvedLanguage).toBe('ko')
    expect(instance.t('tab_tools')).toBe(translations.ko.tab_tools)
    expect(instance.hasResourceBundle('en', 'translation')).toBe(false)
  })

  it('starts in English for a language the app does not ship', async () => {
    const { instance, ready } = await startApp('ja')
    await ready

    expect(instance.language).toBe('en')
    expect(instance.t('tab_tools')).toBe(translations.en.tab_tools)
    expect(instance.hasResourceBundle('ko', 'translation')).toBe(false)
  })

  it('keeps showing the current language until the next one has loaded', async () => {
    const { instance, ready } = await startApp('ko')
    await ready
    const changes: string[] = []
    instance.on('languageChanged', (lng) => changes.push(lng))

    const switching = instance.changeLanguage('en')

    // Still Korean, with Korean texts: no raw keys while the chunk is on its way.
    expect(instance.language).toBe('ko')
    expect(instance.t('tab_tools')).toBe(translations.ko.tab_tools)
    expect(changes).toEqual([])

    await switching

    expect(instance.language).toBe('en')
    expect(instance.resolvedLanguage).toBe('en')
    expect(instance.t('tab_tools')).toBe(translations.en.tab_tools)
    expect(changes).toEqual(['en'])
  })

  it('ends on the language requested last when switches overlap', async () => {
    const { instance, ready } = await startApp('ko')
    await ready

    // English still has to load; Korean is already there and would otherwise win the race backwards.
    const toEnglish = instance.changeLanguage('en')
    const backToKorean = instance.changeLanguage('ko')
    await Promise.all([toEnglish, backToKorean])

    expect(instance.language).toBe('ko')
    expect(instance.t('tab_tools')).toBe(translations.ko.tab_tools)
  })

  it('translates every key of the loaded language', async () => {
    const { instance, ready } = await startApp('en')
    await ready

    expect(instance.getResourceBundle('en', 'translation')).toEqual(translations.en)
  })
})
