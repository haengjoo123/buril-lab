/**
 * useAuth Hook
 * Manages Supabase Auth session state, sign in, sign up, and sign out.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../services/supabaseClient';
import type { Session, User } from '@supabase/supabase-js';
import { postJson } from '../services/internalApi';
import { useInventoryHazardStore } from '../store/useInventoryHazardStore';
import {
    toAuthActionResult,
    toSignUpResult,
    type AuthActionResult,
    type SignUpResult,
} from '../utils/authOutcome';

interface AuthState {
    session: Session | null;
    user: User | null;
    isLoading: boolean;
}

interface UseAuthReturn extends AuthState {
    signIn: (email: string, password: string) => Promise<AuthActionResult>;
    signUp: (email: string, password: string) => Promise<SignUpResult>;
    resendSignupEmail: (email: string) => Promise<AuthActionResult>;
    requestPasswordReset: (email: string) => Promise<AuthActionResult>;
    updatePassword: (password: string) => Promise<AuthActionResult>;
    signOut: () => Promise<void>;
    deleteAccount: () => Promise<{ error: string | null; jobId?: string }>;
}

function getPasswordResetRedirectUrl(): string {
    const configuredUrl = import.meta.env.VITE_AUTH_REDIRECT_URL as string | undefined;
    const baseUrl = configuredUrl?.trim() || window.location.origin;
    return new URL('/reset-password', baseUrl).toString();
}

/** Sends the sign-up confirmation email again. Usable outside the hook. */
export async function resendSignupConfirmation(email: string): Promise<AuthActionResult> {
    const { error } = await supabase.auth.resend({ type: 'signup', email });
    return toAuthActionResult(error);
}

export function useAuth(): UseAuthReturn {
    const [state, setState] = useState<AuthState>({
        session: null,
        user: null,
        isLoading: true,
    });

    useEffect(() => {
        // An auth event (including sign-out in another tab) supersedes an
        // in-flight session read, even if that read completes afterwards.
        let pendingInitialSession = true;
        const applySession = (session: Session | null) => {
            setState({
                session,
                user: session?.user ?? null,
                isLoading: false,
            });
        };
        supabase.auth.getSession().then(({ data: { session } }) => {
            if (pendingInitialSession) applySession(session);
        }).catch(() => {
            if (pendingInitialSession) applySession(null);
        });

        const { data: { subscription } } = supabase.auth.onAuthStateChange(
            (_event, session) => {
                pendingInitialSession = false;
                applySession(session);
            }
        );

        return () => {
            pendingInitialSession = false;
            subscription.unsubscribe();
        };
    }, []);

    const signIn = useCallback(async (email: string, password: string) => {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        return toAuthActionResult(error);
    }, []);

    const signUp = useCallback(async (email: string, password: string) => {
        return toSignUpResult(await supabase.auth.signUp({ email, password }));
    }, []);

    const resendSignupEmail = useCallback((email: string) => resendSignupConfirmation(email), []);

    const requestPasswordReset = useCallback(async (email: string) => {
        const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: getPasswordResetRedirectUrl(),
        });
        return toAuthActionResult(error);
    }, []);

    const updatePassword = useCallback(async (password: string) => {
        const { error } = await supabase.auth.updateUser({ password });
        return toAuthActionResult(error);
    }, []);

    const currentUserId = state.user?.id;
    const previousToolOwner = useRef<string | undefined>(undefined);
    useEffect(() => {
        const previous=previousToolOwner.current;
        previousToolOwner.current=currentUserId;
        if(previous&&previous!==currentUserId){
            void Promise.all([import('../features/tools/repository'),import('../features/tools/notifications')])
                .then(async ([{closeToolRepository},{cancelToolNotifications}])=>{
                    await Promise.allSettled([closeToolRepository(previous),cancelToolNotifications(previous)]);
                }).catch(()=>{/* Account isolation still prevents reads while cleanup is retried on sign-out. */});
        }
    },[currentUserId]);

    const signOut = useCallback(async () => {
        if (currentUserId) {
            // Signing out clears this account's tool cache on the device. Send what
            // the server lacks first, and ask before deleting what cannot be sent.
            try {
                const [{ prepareToolSignOut }, { pendingWorkMessage }, { default: i18n }] = await Promise.all([
                    import('../features/tools/repository'), import('../features/tools/status'), import('../locales/i18n'),
                ]);
                const question = pendingWorkMessage(await prepareToolSignOut(currentUserId), i18n.language.startsWith('ko'));
                if (question && !window.confirm(question)) return;
            } catch { /* A failed check must not keep the user signed in. */ }
            try { useInventoryHazardStore.getState().clearUser(currentUserId); }
            catch { /* A storage write failure must not prevent sign-out. */ }
            try {
                const [{ closeToolRepository }, { cancelToolNotifications }] = await Promise.all([
                    import('../features/tools/repository'), import('../features/tools/notifications'),
                ]);
                await Promise.allSettled([closeToolRepository(currentUserId), cancelToolNotifications(currentUserId)]);
            } catch { /* Cleanup is retried on the session change. */ }
        }
        const { error } = await supabase.auth.signOut();
        if (error) throw error;
    }, [currentUserId]);

    const deleteAccount = useCallback(async () => {
        try {
            const queued = await postJson<{ success: boolean; jobId: string; status: string }>(
                '/api/account/delete',
                { requestId: crypto.randomUUID() },
            );
            if (!queued || typeof queued !== 'object'
                || queued.success !== true
                || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(queued.jobId)
                || !['pending', 'running', 'retry_wait'].includes(queued.status)) {
                return { error: 'The deletion request could not be verified.' };
            }
            return { error: null, jobId: queued.jobId };
        } catch (error) {
            return { error: error instanceof Error ? error.message : 'Failed to delete account.' };
        }
    }, []);

    return {
        ...state,
        signIn,
        signUp,
        resendSignupEmail,
        requestPasswordReset,
        updatePassword,
        signOut,
        deleteAccount,
    };
}
