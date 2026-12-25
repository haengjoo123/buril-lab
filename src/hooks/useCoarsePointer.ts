import { useEffect, useState } from 'react';

/** True on touch-first devices, and on small screens that also support touch. */
export function useCoarsePointer(): boolean {
    const [isCoarsePointer, setIsCoarsePointer] = useState(false);

    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
        const mediaQuery = window.matchMedia('(pointer: coarse)');
        const syncPointerType = () => {
            const hasTouchSupport = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
            const isMobileViewport = window.innerWidth <= 768;
            setIsCoarsePointer(mediaQuery.matches || (hasTouchSupport && isMobileViewport));
        };
        syncPointerType();

        if (typeof mediaQuery.addEventListener === 'function') {
            mediaQuery.addEventListener('change', syncPointerType);
            window.addEventListener('resize', syncPointerType);
            return () => {
                mediaQuery.removeEventListener('change', syncPointerType);
                window.removeEventListener('resize', syncPointerType);
            };
        }

        mediaQuery.addListener(syncPointerType);
        window.addEventListener('resize', syncPointerType);
        return () => {
            mediaQuery.removeListener(syncPointerType);
            window.removeEventListener('resize', syncPointerType);
        };
    }, []);

    return isCoarsePointer;
}
