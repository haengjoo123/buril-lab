import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

export interface Lab {
    id: string;
    name: string;
    created_by: string;
    created_at: string;
    institution_name?: string;
    institution_type?: string;
    research_field?: string;
    join_password_needs_change?: boolean;
}

export interface LabMember {
    id: string;
    lab_id: string;
    user_id: string;
    role: 'admin' | 'pi' | 'postdoc' | 'graduate' | 'undergrad' | 'researcher' | 'student';
    joined_at: string;
    nickname?: string | null;
    lab?: Lab;
}

interface LabState {
    /** Memory-only. Undefined until the signed-in account has been resolved. */
    sessionUserId: string | null | undefined;
    bindSessionUser: (userId: string | null) => void;
    currentLabId: string | null;
    /** Most recently selected lab, so switching back from personal space returns to it. */
    lastLabId: string | null;
    myLabs: LabMember[];
    /** True once this session has asked the server for the user's memberships (success or failure). */
    labsLoaded: boolean;
    setCurrentLabId: (labId: string | null) => void;
    setMyLabs: (labs: LabMember[]) => void;
    markLabsLoaded: () => void;
    clearLabState: () => void;
}

const emptyLabState = { currentLabId: null, lastLabId: null, myLabs: [], labsLoaded: false };

export const useLabStore = create<LabState>()(
    persist(
        (set) => ({
            ...emptyLabState,
            sessionUserId: undefined,
            bindSessionUser: (userId) => set((state) => {
                if (state.sessionUserId === userId) return state;
                // Only reuse a startup cache for its original account. A direct
                // account change (e.g. in another tab) always starts fresh.
                const canRestore = state.sessionUserId === undefined && userId !== null
                    && Array.isArray(state.myLabs) && state.myLabs.length > 0
                    && state.myLabs.every((m) => m?.user_id === userId);
                return canRestore
                    ? { sessionUserId: userId }
                    : { sessionUserId: userId, ...emptyLabState };
            }),
            // Leaving a lab also records it, which covers users persisted before lastLabId existed.
            setCurrentLabId: (labId) => set((state) => {
                if (state.sessionUserId !== undefined && labId && !state.myLabs.some((m) => m.lab_id === labId)) return state;
                return {
                    currentLabId: labId,
                    lastLabId: labId ?? state.currentLabId ?? state.lastLabId,
                };
            }),
            setMyLabs: (labs) => set((state) => {
                if (state.sessionUserId !== undefined && labs.some((m) => m.user_id !== state.sessionUserId)) return state;
                return {
                    myLabs: labs,
                    labsLoaded: true,
                    currentLabId: labs.some((m) => m.lab_id === state.currentLabId) ? state.currentLabId : null,
                    lastLabId: labs.some((m) => m.lab_id === state.lastLabId) ? state.lastLabId : null,
                };
            }),
            markLabsLoaded: () => set({ labsLoaded: true }),
            clearLabState: () => set(emptyLabState)
        }),
        {
            name: 'lab-storage',
            // A storage quota or privacy setting must never block an account change.
            storage: createJSONStorage(() => ({
                getItem: (key) => localStorage.getItem(key),
                setItem: (key, value) => {
                    try { localStorage.setItem(key, value); } catch { /* Use the in-memory state. */ }
                },
                removeItem: (key) => localStorage.removeItem(key),
            })),
            // Memberships (with roles) are persisted so the first render already knows the lab name
            // and whether the admin tab exists; the server copy replaces them once loaded.
            partialize: (state) => ({ currentLabId: state.currentLabId, lastLabId: state.lastLabId, myLabs: state.myLabs }),
        }
    )
);
