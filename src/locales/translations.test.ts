// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { translations } from './translations'

describe('translation files', () => {
  // The web app loads only the language in use (languageSource.lazy.ts), so a key
  // that exists in one language only would show up as a raw key in the other.
  it('define exactly the same keys in Korean and English', () => {
    const ko = Object.keys(translations.ko).sort()
    const en = Object.keys(translations.en).sort()

    expect(ko.filter((key) => !(key in translations.en)), 'keys missing from en.ts').toEqual([])
    expect(en.filter((key) => !(key in translations.ko)), 'keys missing from ko.ts').toEqual([])
  })

  it('give every key a non-empty text', () => {
    for (const [language, texts] of Object.entries(translations)) {
      const blank = Object.entries(texts as Record<string, unknown>)
        .filter(([, text]) => typeof text !== 'string' || text.trim() === '')
        .map(([key]) => key)
      expect(blank, `${language}.ts keys without a text`).toEqual([])
    }
  })
})

describe('language files in the app bundle', () => {
  const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

  // Importing translations.ts, ko.ts or en.ts statically puts both languages back
  // into the bundle the importer lives in. Only these modules may do so.
  const ALLOWED_IMPORTERS = new Set([
    'locales/translations.ts',
    'locales/languageSource.ts',
    'locales/languageSource.lazy.ts',
  ])
  const LANGUAGE_FILES = new Set(['translations', 'ko', 'en'].map((name) => path.join(srcDir, 'locales', name)))
  const RELATIVE_IMPORT = /(?:from\s*|import\s*\(\s*|import\s+)['"](\.[^'"]+)['"]/g

  function appSourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) return appSourceFiles(file)
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [file] : []
    })
  }

  function importsLanguageFile(file: string): boolean {
    return [...readFileSync(file, 'utf8').matchAll(RELATIVE_IMPORT)].some(([, specifier]) => (
      LANGUAGE_FILES.has(path.resolve(path.dirname(file), specifier.replace(/\.ts$/, '')))
    ))
  }

  it('are imported only by the modules that hand them to i18n', () => {
    const importers = appSourceFiles(srcDir)
      .filter(importsLanguageFile)
      .map((file) => path.relative(srcDir, file).split(path.sep).join('/'))

    expect(importers.filter((file) => !ALLOWED_IMPORTERS.has(file))).toEqual([])
    // The pattern must keep recognising the imports it is there to restrict.
    expect(importers.sort()).toEqual([...ALLOWED_IMPORTERS].sort())
  })
})
