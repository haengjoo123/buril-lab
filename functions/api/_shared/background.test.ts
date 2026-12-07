import { afterEach, describe, expect, it, vi } from 'vitest'
import { runAfterResponse } from './background'

describe('runAfterResponse', () => {
  afterEach(() => vi.restoreAllMocks())

  it('hands the task to waitUntil and returns before it settles', async () => {
    const background: Promise<unknown>[] = []
    let finish!: () => void
    let finished = false
    const task = new Promise<void>((resolve) => { finish = resolve }).then(() => { finished = true })

    await runAfterResponse({ waitUntil: (promise) => background.push(promise) }, 'test', task)

    expect(background).toHaveLength(1)
    expect(finished).toBe(false)
    finish()
    await Promise.all(background)
    expect(finished).toBe(true)
  })

  it('awaits the task when the runtime has no waitUntil', async () => {
    let finished = false
    await runAfterResponse({}, 'test', Promise.resolve().then(() => { finished = true }))
    expect(finished).toBe(true)
  })

  it('keeps a background failure away from the response and logs the scope only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const background: Promise<unknown>[] = []

    await runAfterResponse(
      { waitUntil: (promise) => background.push(promise) },
      'test.scope',
      Promise.reject(new Error('secret detail')),
    )

    await expect(Promise.all(background)).resolves.toBeDefined()
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('test.scope')
    expect(warn.mock.calls[0][0]).not.toContain('secret detail')
  })

  it('still surfaces a failure when it has to await the task', async () => {
    await expect(runAfterResponse({}, 'test', Promise.reject(new Error('failed')))).rejects.toThrow('failed')
  })
})
