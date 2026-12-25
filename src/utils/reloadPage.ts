/**
 * Loads the page again. In a module of its own so that tests can replace it,
 * which jsdom does not allow for `location.reload`.
 */
export function reloadPage(): void {
    window.location.reload();
}
