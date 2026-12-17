import { createChemicalCacheAdminClient, type ChemicalCacheEnv } from './_cache'

/**
 * Anyone can look up any text without signing in, and every answer is filed, so the tables all
 * callers share need an upper bound. Normal use fills a few hundred rows and never reaches it.
 */
export const MAX_SHARED_CACHE_ROWS = 20_000
const CHECKED_SHARE_OF_REQUESTS = 1 / 50

/** The status of an answer that found nothing. Made-up names end up here. */
const NOTHING_FOUND = {
  chemical_enrichment_cache: 'not_found',
  chemical_source_cache: 'source_absent',
} as const
type SharedCacheTable = keyof typeof NOTHING_FOUND

async function limitTable(env: ChemicalCacheEnv, table: SharedCacheTable): Promise<void> {
  const supabase = createChemicalCacheAdminClient(env)
  if (!supabase) return
  const expiryOfFirstRowOverTheBound = async (): Promise<string | undefined> => {
    const { data } = await supabase
      .from(table)
      .select('expires_at')
      .order('expires_at', { ascending: false })
      .range(MAX_SHARED_CACHE_ROWS, MAX_SHARED_CACHE_ROWS)
      .throwOnError()
    return data[0]?.expires_at
  }

  if (!await expiryOfFirstRowOverTheBound()) return
  await supabase.from(table).delete().eq('cache_status', NOTHING_FOUND[table]).throwOnError()
  const newestToDrop = await expiryOfFirstRowOverTheBound()
  if (newestToDrop) await supabase.from(table).delete().lte('expires_at', newestToDrop).throwOnError()
}

/** Runs after the answer was sent, in a few requests only. A failure is left to the next check. */
export async function limitSharedCaches(env: ChemicalCacheEnv, random: () => number = Math.random): Promise<void> {
  if (random() >= CHECKED_SHARE_OF_REQUESTS) return
  try {
    await Promise.all([limitTable(env, 'chemical_enrichment_cache'), limitTable(env, 'chemical_source_cache')])
  } catch (error) {
    console.warn(JSON.stringify({
      message: 'shared cache limit check failed',
      error: error instanceof Error ? error.message : String(error),
    }))
  }
}
