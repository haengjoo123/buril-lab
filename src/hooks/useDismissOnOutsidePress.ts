import { useEffect, type RefObject } from 'react';

/** Closes an open menu on a press outside `ref` or on Escape. */
export function useDismissOnOutsidePress(ref: RefObject<HTMLElement | null>, isOpen: boolean, setOpen: (open: boolean) => void) {
    useEffect(() => {
        if (!isOpen) return;
        const handlePointerDown = (event: PointerEvent) => {
            if (event.target instanceof Node && ref.current?.contains(event.target)) return;
            setOpen(false);
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('pointerdown', handlePointerDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('pointerdown', handlePointerDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [ref, isOpen, setOpen]);
}
