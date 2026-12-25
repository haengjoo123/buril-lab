/** How each browser, and Vite for style sheets, words a screen file that did not arrive. */
const LOAD_FAILURE = /dynamically imported module|importing a module script failed|unable to preload css|not a valid javascript mime type/i;

/**
 * Whether a screen is missing because its file could not be fetched, rather than
 * because drawing it failed: the connection dropped, or a newer version of the
 * app has replaced the file.
 */
export function isScreenLoadError(error: unknown): boolean {
    return error instanceof Error && LOAD_FAILURE.test(error.message);
}
