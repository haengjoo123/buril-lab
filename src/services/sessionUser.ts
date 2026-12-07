import { supabase } from './supabaseClient';

/**
 * The signed-in user's id, read from the local session.
 *
 * `auth.getUser()` asks the auth server on every call. Code that only needs
 * the id to scope a query should use this instead: row-level security still
 * decides what the query may read or write, so nothing is gained by the extra
 * round trip.
 */
export async function getSessionUserId(): Promise<string | null> {
    try {
        const { data } = await supabase.auth.getSession();
        return data.session?.user?.id ?? null;
    } catch {
        return null;
    }
}
