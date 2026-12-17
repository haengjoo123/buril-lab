import { afterEach, describe, expect, it, vi } from 'vitest'
import { KOSHA_FETCH_TIMEOUT_MS } from '../_shared/koshaUpstream'
import { onRequestGet } from './[endpoint]'

function runtimeConfig(koshaContentMode: 'full' | 'link_only') {
  return {
    get: vi.fn().mockResolvedValue({
      voice_disposal_mode: 'redirect',
      kosha_content_mode: koshaContentMode,
      account_deletion_enabled: false,
      maintenance_worker_enabled: false,
      storage_backup_enabled: false,
    }),
  }
}

describe('KOSHA endpoint content mode', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('blocks link-only content before an upstream call', async () => {
    const upstreamFetch = vi.fn()
    vi.stubGlobal('fetch', upstreamFetch)

    const response = await onRequestGet({
      request: new Request('https://example.test/api/kosha/chemdetail01?chemId=000123'),
      env: {
        KOSHA_API_KEY: 'fixture',
        BURILLAB_RUNTIME_CONFIG: runtimeConfig('link_only'),
      },
      params: { endpoint: 'chemdetail01' },
    })

    expect(response.status).toBe(403)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(upstreamFetch).not.toHaveBeenCalled()
  })

  it('does not allow browser caching in full mode', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<response />', { status: 200 })))
    const response = await onRequestGet({
      request: new Request('https://example.test/api/kosha/chemlist?searchWrd=acetone'),
      env: { KOSHA_API_KEY: 'fixture', BURILLAB_RUNTIME_CONFIG: runtimeConfig('full') },
      params: { endpoint: 'chemlist' },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('passes the upstream status and body through unchanged', async () => {
    const upstream = vi.fn().mockResolvedValue(new Response('<error>quota</error>', { status: 429 }))
    vi.stubGlobal('fetch', upstream)
    const response = await onRequestGet({
      request: new Request('https://example.test/api/kosha/chemlist?searchWrd=acetone&serviceKey=from-client'),
      env: { KOSHA_API_KEY: 'fixture', BURILLAB_RUNTIME_CONFIG: runtimeConfig('full') },
      params: { endpoint: 'chemlist' },
    })

    expect(response.status).toBe(429)
    expect(response.headers.get('Content-Type')).toBe('application/xml; charset=utf-8')
    await expect(response.text()).resolves.toBe('<error>quota</error>')
    const upstreamUrl = new URL(upstream.mock.calls[0][0] as string)
    expect(upstreamUrl.searchParams.getAll('serviceKey')).toEqual(['fixture'])
    expect(upstream.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal)
  })

  it('forwards only the parameters the app uses and bounds the page size', async () => {
    const upstream = vi.fn().mockResolvedValue(new Response('<response />', { status: 200 }))
    vi.stubGlobal('fetch', upstream)
    const search = new URLSearchParams({
      searchWrd: '아세톤', searchCnd: '0', pageNo: '2', numOfRows: '100000',
      ServiceKey: 'from-client', _type: 'json', callback: 'x',
    })
    await onRequestGet({
      request: new Request(`https://example.test/api/kosha/chemlist?${search}&searchWrd=second`),
      env: { KOSHA_API_KEY: 'fixture', BURILLAB_RUNTIME_CONFIG: runtimeConfig('full') },
      params: { endpoint: 'chemlist' },
    })

    const upstreamUrl = new URL(upstream.mock.calls[0][0] as string)
    expect(Array.from(upstreamUrl.searchParams.entries()).sort()).toEqual([
      ['numOfRows', '100'], ['pageNo', '2'], ['searchCnd', '0'], ['searchWrd', '아세톤'], ['serviceKey', 'fixture'],
    ])
  })

  it('aborts a hung upstream call at the timeout and fails like a network error', async () => {
    vi.useFakeTimers()
    let aborted = false
    vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted = true
        reject(new DOMException('The operation was aborted.', 'AbortError'))
      })
    })))

    const outcome = onRequestGet({
      request: new Request('https://example.test/api/kosha/chemlist?searchWrd=acetone'),
      env: { KOSHA_API_KEY: 'fixture', BURILLAB_RUNTIME_CONFIG: runtimeConfig('full') },
      params: { endpoint: 'chemlist' },
    }).then(() => 'answered', (error: unknown) => error)

    await vi.advanceTimersByTimeAsync(KOSHA_FETCH_TIMEOUT_MS - 1)
    expect(aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)

    // The handler still rejects, so the API middleware answers with its usual 500.
    const error = await outcome
    expect(aborted).toBe(true)
    expect(error).toBeInstanceOf(DOMException)
    expect((error as DOMException).name).toBe('AbortError')
  })
})
