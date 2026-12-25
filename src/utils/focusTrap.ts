/** Keep Tab and Shift+Tab inside a dialog. The caller decides when the trap is active. */
export function wrapTabFocus(event: KeyboardEvent, container: HTMLElement, selector: string): void {
    const focusable = Array.from(container.querySelectorAll<HTMLElement>(selector));
    if (focusable.length === 0) {
        event.preventDefault();
        container.focus();
        return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}
