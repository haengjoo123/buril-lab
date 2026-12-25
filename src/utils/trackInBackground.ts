/** Analytics must never delay or fail a save. */
export function trackInBackground(task: Promise<unknown>): void {
    void task.catch((trackingError: unknown) => {
        console.warn('[Inventory] Background tracking failed:', trackingError);
    });
}
