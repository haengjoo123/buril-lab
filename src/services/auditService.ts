import { supabase } from './supabaseClient';
import { useLabStore } from '../store/useLabStore';

type JsonObject = Record<string, unknown>;
type AuditDiffRecord = Record<string, { from: unknown; to: unknown }>;

export interface AuditLog {
    id: string;
    created_at: string;
    actor_user_id: string | null;
    actor_name: string | null;
    lab_id: string | null;
    entity_type: string;
    entity_id: string;
    action: string;
    location_context: string | null;
    before_data: JsonObject | null;
    after_data: JsonObject | null;
    diff_data: AuditDiffRecord | null;
    source: string;
    request_id: string | null;
}

export const auditService = {
    /** Generate generic audit logs for an entity or lab */
    async getLogs(filters?: { entity_id?: string; limit?: number }): Promise<AuditLog[]> {
        const { currentLabId } = useLabStore.getState();

        let query = supabase.from('audit_logs').select('*');

        if (currentLabId) {
            query = query.eq('lab_id', currentLabId);
        } else {
            query = query.is('lab_id', null);
        }

        if (filters?.entity_id) query = query.eq('entity_id', filters.entity_id);

        query = query.order('created_at', { ascending: false });

        if (filters?.limit) {
            query = query.limit(filters.limit);
        }

        const { data, error } = await query;
        if (error) {
            console.error('[AuditService] getLogs error:', error);
            throw error;
        }

        return data as AuditLog[];
    },

    /** Fetch audit logs by location_context (used for getting cabinet logs) */
    async getCabinetAuditLogs(cabinetId: string, limit = 50): Promise<AuditLog[]> {
        // The RPC also finds item rows that carry the cabinet id only in their JSON data.
        const { data, error } = await supabase
            .rpc('get_cabinet_audit_logs', { p_cabinet_id: cabinetId, p_limit: limit });

        if (error) {
            // fallback if missing
            if (error.code === '42883' || error.code === 'PGRST202') {
                console.warn('[AuditService] get_cabinet_audit_logs RPC not found');
                return [];
            }
            console.error('[AuditService] getCabinetAuditLogs error:', error);
            throw error;
        }

        return data as AuditLog[];
    }
};
