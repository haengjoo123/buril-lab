/**
 * Media Product Service
 * Handles searching for media products from Supabase
 */

import { supabase } from './supabaseClient';

export interface MediaProduct {
    id: string;
    brand: string | null;
    product_name: string | null;
    product_numbers: string[] | null;
    thumbnail_url: string | null;
    url_slug: string | null;
}

export type SortOption = 'relevance' | 'name_asc' | 'name_desc' | 'brand_asc' | 'brand_desc';

export interface SearchOptions {
    query: string;
    limit?: number;
    brandFilter?: string;
    sortBy?: SortOption;
    exactProductNumber?: boolean;
}

export interface SearchResult {
    products: MediaProduct[];
    brands: string[];  // Unique brands in results for filter UI
    totalCount: number;
}

/**
 * Enhanced search with filtering and sorting
 */
export async function searchMediaProductsAdvanced(options: SearchOptions): Promise<SearchResult> {
    const { query, limit = 20, brandFilter, sortBy = 'relevance', exactProductNumber = false } = options;

    if (!query.trim()) {
        return { products: [], brands: [], totalCount: 0 };
    }

    const searchTerm = query.trim();

    try {
        // A term that could be a product number is looked up as one. Most such
        // terms are ordinary names or CAS numbers that match no product number,
        // so this runs alongside the name search below instead of ahead of it.
        const numberQuery = exactProductNumber || /^[A-Za-z0-9-]+$/.test(searchTerm)
            ? supabase
                .from('products')
                .select('*')
                .contains('product_numbers', [searchTerm.toUpperCase()])
                .limit(limit)
            : null;

        // Quoted, because names such as "1,4-dioxane" and "copper(II)" contain
        // characters that would otherwise end the value inside or=(...).
        const pattern = `"%${searchTerm.replace(/["\\]/g, '\\$&')}%"`;
        const nameOrBrand = `product_name.ilike.${pattern},brand.ilike.${pattern}`;

        // Build product query
        let queryBuilder = supabase.from('products').select('*', { count: 'exact' });

        // Search condition
        queryBuilder = queryBuilder.or(nameOrBrand);

        // Brand filter
        if (brandFilter && brandFilter !== 'all') {
            queryBuilder = queryBuilder.eq('brand', brandFilter);
        }

        // Sorting
        switch (sortBy) {
            case 'name_asc':
                queryBuilder = queryBuilder.order('product_name', { ascending: true });
                break;
            case 'name_desc':
                queryBuilder = queryBuilder.order('product_name', { ascending: false });
                break;
            case 'brand_asc':
                queryBuilder = queryBuilder.order('brand', { ascending: true });
                break;
            case 'brand_desc':
                queryBuilder = queryBuilder.order('brand', { ascending: false });
                break;
            default:
                // relevance - no specific order, Supabase returns by match
                break;
        }

        queryBuilder = queryBuilder.limit(limit);

        // Build separate query to get ALL brands matching the search term
        // This ensures the filter dropdown shows all relevant brands, not just those in the current page
        let brandQuery = supabase.from('products').select('brand');
        brandQuery = brandQuery.or(nameOrBrand);
        brandQuery = brandQuery.not('brand', 'is', null);
        // We do NOT apply the brandFilter or limit to this query

        // Execute all queries in parallel
        const [numberResponse, productResponse, brandResponse] = await Promise.all([
            numberQuery,
            queryBuilder,
            brandQuery
        ]);

        // An exact product number match wins over the name search.
        if (numberResponse && !numberResponse.error && numberResponse.data && numberResponse.data.length > 0) {
            const numberResults = numberResponse.data;
            const brands = [...new Set(numberResults.map(p => p.brand).filter(Boolean) as string[])];
            return { products: numberResults, brands, totalCount: numberResults.length };
        }

        const { data, error, count } = productResponse;

        if (error) {
            console.error('[MediaProduct] Advanced search error:', error);
            return { products: [], brands: [], totalCount: 0 };
        }

        // Extract unique brands from the brand query (unlimited)
        // Fallback to product results if brand query fails (though unlikely)
        const brandSource = brandResponse.data || data || [];
        const brands = [...new Set(brandSource.map(p => p.brand).filter(Boolean) as string[])].sort();

        return {
            products: data || [],
            brands,
            totalCount: count || 0
        };
    } catch (error) {
        console.error('[MediaProduct] Advanced search failed:', error);
        return { products: [], brands: [], totalCount: 0 };
    }
}
