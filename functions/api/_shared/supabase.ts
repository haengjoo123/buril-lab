import { createClient } from '@supabase/supabase-js'
import { supabaseAnonKey, supabaseUrl, type SupabaseEnv } from './supabaseEnv'

/** Service-role client, or null when the server is not configured. */
export function createAdminClient(env: SupabaseEnv) {
  const url = supabaseUrl(env)
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!url || !serviceRoleKey) return null
  return createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
}

/** Client that acts as the caller, or null when the server is not configured. */
export function createUserClient(env: SupabaseEnv, authorization: string) {
  const url = supabaseUrl(env)
  const anonKey = supabaseAnonKey(env)
  if (!url || !anonKey) return null
  return createClient(url, anonKey, {
    global: { headers: { Authorization: authorization } },
    auth: { autoRefreshToken: false, persistSession: false },
  })
}
