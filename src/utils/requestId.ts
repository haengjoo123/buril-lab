/** Idempotency key for one user action. Reuse it when the same action is retried. */
export function createRequestId(): string {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
        return globalThis.crypto.randomUUID();
    }

    throw new Error('This environment cannot create an idempotency key.');
}
