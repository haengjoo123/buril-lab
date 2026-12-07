import path from 'node:path'
import { normalizePath, type Plugin } from 'vite'

const LOCALES_DIR = 'src/locales'
const EAGER_SOURCE = `${LOCALES_DIR}/languageSource.ts`
const LAZY_SOURCE = `${LOCALES_DIR}/languageSource.lazy.ts`
const PRELOAD_ENTRY = `${LOCALES_DIR}/preloadLanguage.ts`

/** Windows paths may differ in letter case between the resolver and path.resolve. */
const pathKey = (file: string) => normalizePath(file).toLowerCase()

/**
 * Makes the web app download one language instead of both.
 *
 * src/locales/i18n.ts imports ./languageSource, which bundles every language so
 * that tests, the inventory import worker and server functions can translate
 * synchronously. For the app itself this plugin resolves that import to
 * ./languageSource.lazy.ts, which loads each language from its own chunk.
 *
 * It also adds src/locales/preloadLanguage.ts to the built page as a small
 * script of its own, with each language's chunk URL on the tag. That script
 * requests the visitor's language while the main bundle is still downloading,
 * so the separate chunk does not delay the first render.
 *
 * The plugin does not run under Vitest, and Vite does not apply `plugins` to
 * worker builds, so those keep the bundled languages. (The worker's production
 * build is an IIFE bundle, which cannot contain dynamic imports.)
 */
export function lazyLocales(): Plugin {
  const localesDir = pathKey(path.resolve(LOCALES_DIR))
  const eagerSource = pathKey(path.resolve(EAGER_SOURCE))
  const lazySource = normalizePath(path.resolve(LAZY_SOURCE))
  const preloadEntry = normalizePath(path.resolve(PRELOAD_ENTRY))
  let isBuild = false
  let base = '/'
  let swapped = false

  return {
    name: 'buril-lazy-locales',
    enforce: 'pre',
    apply: () => !process.env.VITEST,
    configResolved(config) {
      isBuild = config.command === 'build'
      base = config.base
    },
    buildStart() {
      if (isBuild) this.emitFile({ type: 'chunk', id: preloadEntry, name: 'language-preload' })
    },
    async resolveId(source, importer, options) {
      if (!importer || !/(?:^|\/)languageSource(?:\.ts)?$/.test(source)) return null
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
      if (!resolved || pathKey(resolved.id) !== eagerSource) return null
      swapped = true
      return lazySource
    },
    buildEnd(error) {
      // Without the swap the build still works, but ships both languages up front again.
      if (isBuild && !error && !swapped) {
        this.error(`${EAGER_SOURCE} was not swapped for ${LAZY_SOURCE}; did the import in src/locales/i18n.ts change?`)
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, context) {
        // The dev server has no chunks to point at, and no need for the head start.
        if (!context.bundle) return

        let preloadScript: string | undefined
        const languageChunks: Record<string, string> = {}
        for (const file of Object.values(context.bundle)) {
          if (file.type !== 'chunk' || !file.facadeModuleId) continue
          const source = pathKey(file.facadeModuleId)
          if (source === pathKey(preloadEntry)) preloadScript = file.fileName
          // A language is a file of texts that languageSource.lazy.ts imports on demand: ko.ts, en.ts.
          else if (file.isDynamicEntry && path.posix.dirname(source) === localesDir) {
            languageChunks[`data-${path.posix.basename(source, '.ts')}`] = `${base}${file.fileName}`
          }
        }
        if (!preloadScript || Object.keys(languageChunks).length === 0) {
          throw new Error(`The build has no chunk for ${PRELOAD_ENTRY} or for the languages in ${LOCALES_DIR}.`)
        }

        return [{
          tag: 'script',
          attrs: {
            type: 'module',
            // It must not wait for, or hold back, the main bundle.
            async: true,
            crossorigin: true,
            src: `${base}${preloadScript}`,
            'data-language-preload': true,
            ...languageChunks,
          },
          injectTo: 'head',
        }]
      },
    },
  }
}
