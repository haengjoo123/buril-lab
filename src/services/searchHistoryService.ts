import { supabase } from './supabaseClient';
import { postJson } from './internalApi';
import { getSessionUserId } from './sessionUser';

export interface SearchHistoryEntry {
    id: string;
    user_id: string;
    query: string;
    searched_at: string;
}

export const searchHistoryService = {
    async getRecentSearches(limit: number = 5): Promise<string[]> {
        const userId = await getSessionUserId();
        if (!userId) return [];

        const { data, error } = await supabase
            .from('user_search_history')
            .select('query')
            .eq('user_id', userId)
            .order('searched_at', { ascending: false })
            .limit(limit * 2); // Fetch more in case of duplicates

        if (error) {
            console.error('Error fetching search history:', error);
            return [];
        }

        // Deduplicate queries while maintaining order
        const uniqueQueries: string[] = [];
        for (const row of data || []) {
            if (!uniqueQueries.includes(row.query)) {
                uniqueQueries.push(row.query);
                if (uniqueQueries.length === limit) break;
            }
        }
        return uniqueQueries;
    },

    async addSearch(query: string) {
        const normalized = query.trim();
        if (!normalized) return;

        const userId = await getSessionUserId();
        if (!userId) return;

        // Use RPC or simply insert. We'll rely on fetching order (time) to resolve sorting.
        const { error } = await supabase
            .from('user_search_history')
            .insert({
                user_id: userId,
                query: normalized,
            });

        if (error) {
            console.error('Error adding search history:', error);
        }
    },

    async removeSearch(query: string) {
        const userId = await getSessionUserId();
        if (!userId) return;

        const { error } = await supabase
            .from('user_search_history')
            .delete()
            .eq('user_id', userId)
            .eq('query', query);

        if (error) {
            console.error('Error removing search history:', error);
        }
        try {
            await postJson<{ success: boolean }>('/api/analytics/user-delete', { query });
        } catch (analyticsError) {
            console.warn('Error removing submitted-search analytics:', analyticsError);
        }
    },

    async clearHistory() {
        const userId = await getSessionUserId();
        if (!userId) return;

        const { error } = await supabase
            .from('user_search_history')
            .delete()
            .eq('user_id', userId);

        if (error) {
            console.error('Error clearing search history:', error);
        }
        try {
            await postJson<{ success: boolean }>('/api/analytics/user-delete', { all: true });
        } catch (analyticsError) {
            console.warn('Error clearing submitted-search analytics:', analyticsError);
        }
    }
};
