import { useLayoutEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { remindersSupported, replaceReminders } from '../features/reminders/reminderScheduler';
import { resetCabinetSession } from '../store/fridgeStore';
import { useAgentStore } from '../store/useAgentStore';
import { invalidateLabAdminAttention } from '../store/useLabAdminAttentionStore';
import { useLabStore } from '../store/useLabStore';
import { useVoiceAgentStore } from '../store/useVoiceAgentStore';
import { useWasteStore } from '../store/useWasteStore';
import { isLabAppPath, isOpsPath, isSafetyCenterPath } from '../utils/appRoutes';

/** Unmount account-specific screens before another account can render them. */
export function AccountBoundary({ userId, children }: { userId: string | null; children: ReactNode }) {
    const previous = useLabStore((state) => state.sessionUserId);
    const location = useLocation();
    // An old search URL would submit the query again under the new account.
    // Preserve initial deep links, guest sign-in and password recovery.
    const clearRoute = Boolean(previous && previous !== userId
        && (location.search || location.state)
        && (isLabAppPath(location.pathname) || isOpsPath(location.pathname) || isSafetyCenterPath(location.pathname)));

    useLayoutEffect(() => {
        if (previous === userId || clearRoute) return;
        if (previous !== undefined) {
            useAgentStore.getState().reset();
            useVoiceAgentStore.getState().closeSheet();
            resetCabinetSession();
            invalidateLabAdminAttention();
        }
        useLabStore.getState().bindSessionUser(userId);
        useWasteStore.getState().setScope(userId, useLabStore.getState().currentLabId);
        if ((previous || !userId) && remindersSupported()) {
            void replaceReminders([], null).catch(() => console.warn('Could not clear scheduled reminders.'));
        }
    }, [clearRoute, previous, userId]);

    if (clearRoute) return <Navigate to={location.pathname} replace />;
    return previous === userId ? children : null;
}
