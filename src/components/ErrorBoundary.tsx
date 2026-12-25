import { Component, Suspense, useId, useRef, type ReactNode } from 'react';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAdaptiveDialog } from '../hooks/useAdaptiveDialog';
import { reloadPage } from '../utils/reloadPage';
import { isScreenLoadError } from '../utils/screenLoadError';

interface ErrorBoundaryProps {
    children: ReactNode;
    /**
     * Where the notice goes: beside the menus in place of the screen, over the
     * whole window, or in a dialog above the screen. `hidden` shows none, for
     * parts that work in the background.
     */
    placement: 'content' | 'page' | 'overlay' | 'hidden';
    /** Tries again by itself when this changes, as when another screen is opened. */
    resetKey?: string;
    /** Closes the window that failed. */
    onClose?: () => void;
    /** Mentions the suggestion form, where the settings are within reach. */
    suggestFeedback?: boolean;
}

interface ErrorBoundaryState {
    /** Wrapped, because anything can be thrown, `undefined` included. */
    caught: { error: unknown } | null;
    /** The `resetKey` for which the button was last pressed. */
    retriedKey: string | null;
}

/** Keeps a part that fails from taking the rest of the app with it. */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = { caught: null, retriedKey: null };

    static getDerivedStateFromError(error: unknown): Partial<ErrorBoundaryState> {
        return { caught: { error } };
    }

    componentDidUpdate(previousProps: ErrorBoundaryProps, previousState: ErrorBoundaryState) {
        // An error that came with the new key belongs to the new screen: keep it.
        if (this.state.caught && previousState.caught && previousProps.resetKey !== this.props.resetKey) {
            this.setState({ caught: null });
        }
    }

    private retry = () => {
        const { resetKey = '' } = this.props;
        // Drawing again cannot bring back a missing file, nor help a second time.
        const needsReload = isScreenLoadError(this.state.caught?.error) || this.state.retriedKey === resetKey;
        // Offline, reloading would lose the rest of the app as well.
        if (needsReload && navigator.onLine) reloadPage();
        else this.setState({ caught: null, retriedKey: resetKey });
    };

    render() {
        const { children, placement, onClose, suggestFeedback = false } = this.props;
        const { caught } = this.state;
        if (!caught) return children;
        if (placement === 'hidden') return null;
        return (
            <ErrorNotice
                placement={placement}
                isLoadError={isScreenLoadError(caught.error)}
                suggestFeedback={suggestFeedback}
                onRetry={this.retry}
                onClose={onClose}
            />
        );
    }
}

/**
 * A part of the app that is fetched when it is first needed. If it fails, a
 * window, which has an `onClose`, gives way to a notice; a part that works in
 * the background is left out.
 */
export function LazyPart({ children, fallback = null, onClose, suggestFeedback }:
    Pick<ErrorBoundaryProps, 'children' | 'onClose' | 'suggestFeedback'> & { fallback?: ReactNode }) {
    return (
        <ErrorBoundary placement={onClose ? 'overlay' : 'hidden'} onClose={onClose} suggestFeedback={suggestFeedback}>
            <Suspense fallback={fallback}>{children}</Suspense>
        </ErrorBoundary>
    );
}

interface ErrorNoticeProps {
    placement: 'content' | 'page' | 'overlay';
    isLoadError: boolean;
    suggestFeedback: boolean;
    onRetry: () => void;
    onClose?: () => void;
}

function ErrorNotice({ placement, isLoadError, suggestFeedback, onRetry, onClose }: ErrorNoticeProps) {
    const { t } = useTranslation();
    const titleId = useId();
    const descriptionId = useId();
    const dialogRef = useRef<HTMLDivElement>(null);
    const isOverlay = placement === 'overlay';
    useAdaptiveDialog(dialogRef, () => onClose?.(), isOverlay);

    const notice = (
        <>
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-900/30 dark:text-amber-400">
                <AlertTriangle className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 id={titleId} className="mt-4 text-lg font-semibold text-slate-800 dark:text-slate-100">
                {t('screen_error_title')}
            </h2>
            <p id={descriptionId} className="mt-2 max-w-sm break-keep text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                {isLoadError ? t('screen_error_load_desc') : t('screen_error_desc')}
                {!isLoadError && suggestFeedback && <span className="block">{t('screen_error_feedback_desc')}</span>}
            </p>
            <div className="mt-6 flex w-full max-w-xs items-center justify-center gap-3">
                {onClose && (
                    <button
                        type="button"
                        onClick={onClose}
                        className="flex min-h-11 flex-1 items-center justify-center rounded-xl border border-slate-200 bg-white px-4 font-medium text-slate-600 transition-colors hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                    >
                        {t('btn_close')}
                    </button>
                )}
                <button
                    type="button"
                    onClick={onRetry}
                    className={`flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 font-medium text-white transition-colors hover:bg-blue-700 ${onClose ? 'flex-1' : ''}`}
                >
                    <RotateCw className="h-4 w-4" aria-hidden="true" />
                    {t('search_retry')}
                </button>
            </div>
        </>
    );

    if (isOverlay) {
        return (
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                aria-describedby={descriptionId}
                tabIndex={-1}
                className="adaptive-overlay fixed inset-0 z-[100] flex items-center justify-center p-4"
            >
                <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm" onClick={onClose} />
                <div className="relative flex w-full max-w-sm flex-col items-center rounded-2xl bg-white p-6 text-center shadow-xl dark:bg-slate-900">
                    {notice}
                </div>
            </div>
        );
    }

    return (
        <div
            role="alert"
            className={`flex flex-col items-center justify-center p-6 text-center ${placement === 'page'
                ? 'min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-100 dark:from-slate-950 dark:via-slate-900 dark:to-indigo-950'
                : 'h-full min-h-[16rem]'}`}
        >
            {notice}
        </div>
    );
}
