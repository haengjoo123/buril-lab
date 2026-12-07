export interface BackgroundContext {
  waitUntil?: (task: Promise<unknown>) => void
}

/**
 * Keeps work the response body does not depend on (cache writes, learning
 * writes) from delaying the response. The runtime finishes it after the
 * response is sent; without `waitUntil` it is awaited as before.
 *
 * Pass a promise that is already running. A failure in the background is
 * logged by scope only, because provider messages can carry request data.
 */
export async function runAfterResponse(
  context: BackgroundContext,
  scope: string,
  task: Promise<unknown>,
): Promise<void> {
  if (typeof context.waitUntil !== 'function') {
    await task
    return
  }

  // `Promise.resolve` keeps a non-promise value (a loosely typed caller or mock) from throwing here.
  context.waitUntil(Promise.resolve(task).catch((error: unknown) => {
    console.warn(JSON.stringify({
      event: 'background_task_failed',
      scope,
      errorName: error instanceof Error ? error.name : typeof error,
    }))
  }))
}
