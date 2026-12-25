import { afterEach, describe, expect, it, vi } from 'vitest'
import { KOSHA_FETCH_TIMEOUT_MS } from '../_shared/koshaUpstream'
import { onRequestGet } from './msds'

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

describe('KOSHA MSDS content mode', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it.each([
    ['missing KV', {}],
    ['explicit link-only', { BURILLAB_RUNTIME_CONFIG: runtimeConfig('link_only') }],
    ['partial KV', { BURILLAB_RUNTIME_CONFIG: { get: vi.fn().mockResolvedValue({ kosha_content_mode: 'full' }) } }],
    ['missing backup field', { BURILLAB_RUNTIME_CONFIG: { get: vi.fn().mockResolvedValue({
      voice_disposal_mode: 'redirect', kosha_content_mode: 'full',
      account_deletion_enabled: false, maintenance_worker_enabled: false,
    }) } }],
    ['malformed backup field', { BURILLAB_RUNTIME_CONFIG: { get: vi.fn().mockResolvedValue({
      voice_disposal_mode: 'redirect', kosha_content_mode: 'full',
      account_deletion_enabled: false, maintenance_worker_enabled: false, storage_backup_enabled: 'true',
    }) } }],
  ])('returns an official link with zero upstream calls for %s', async (_label, env) => {
    const upstreamFetch = vi.fn()
    vi.stubGlobal('fetch', upstreamFetch)

    const response = await onRequestGet({
      request: new Request('https://example.test/api/kosha/msds?chemId=000123'),
      env: { KOSHA_API_KEY: 'unused', ...env },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    await expect(response.json()).resolves.toMatchObject({
      mode: 'link_only',
      officialUrl: 'https://msds.kosha.or.kr/MSDSInfo/kcic/msdssearchMsds.do',
      sections: [],
      complete: false,
    })
    expect(upstreamFetch).not.toHaveBeenCalled()
  })

  it('keeps complete full content at the edge while returning no-store', async () => {
    const match = vi.fn().mockResolvedValue(undefined)
    const put = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('caches', { default: { match, put } })
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(
      '<response><body><items><item><msdsItemNameKor>항목</msdsItemNameKor><itemDetail>값</itemDetail></item></items></body></response>',
      { status: 200 },
    )))

    const response = await onRequestGet({
      request: new Request('https://example.test/api/kosha/msds?chemId=000123'),
      env: {
        KOSHA_API_KEY: 'fixture',
        BURILLAB_RUNTIME_CONFIG: runtimeConfig('full'),
      },
    })

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(put).toHaveBeenCalledTimes(1)
    expect((put.mock.calls[0][1] as Response).headers.get('Cache-Control')).toBe('public, s-maxage=86400')
  })

  it('uses one edge cache entry per chemical however the URL is written', async () => {
    const match = vi.fn().mockResolvedValue(new Response('{"mode":"full"}', { status: 200 }))
    vi.stubGlobal('caches', { default: { match, put: vi.fn() } })
    const upstream = vi.fn()
    vi.stubGlobal('fetch', upstream)

    for (const query of ['chemId=000123&policy=20260824.2', 'chemId=123', 'chemId=000123&nocache=1', 'x=1&chemId=0123&policy=other']) {
      const response = await onRequestGet({
        request: new Request(`https://example.test/api/kosha/msds?${query}`),
        env: { KOSHA_API_KEY: 'fixture', BURILLAB_RUNTIME_CONFIG: runtimeConfig('full') },
      })
      expect(response.status).toBe(200)
    }

    // The URL the app itself sends, so documents cached before this change stay usable.
    expect(new Set(match.mock.calls.map(([request]) => (request as Request).url)))
      .toEqual(new Set(['https://example.test/api/kosha/msds?chemId=000123&policy=20260824.2']))
    expect(upstream).not.toHaveBeenCalled()
  })

  it('answers before the edge cache write finishes when the runtime offers waitUntil', async () => {
    const sectionXml = '<response><body><items><item><msdsItemNameKor>항목</msdsItemNameKor><itemDetail>값</itemDetail></item></items></body></response>'
    const match = vi.fn().mockResolvedValue(undefined)
    let finishPut!: () => void
    let putFinished = false
    const put = vi.fn().mockResolvedValueOnce(undefined).mockImplementation(() => new Promise<void>((resolve) => {
      finishPut = () => { putFinished = true; resolve() }
    }))
    vi.stubGlobal('caches', { default: { match, put } })
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(sectionXml, { status: 200 })))
    const env = { KOSHA_API_KEY: 'fixture', BURILLAB_RUNTIME_CONFIG: runtimeConfig('full') }
    const request = () => new Request('https://example.test/api/kosha/msds?chemId=000123')

    // Without waitUntil the write is still awaited; that body is the reference.
    const awaited = await (await onRequestGet({ request: request(), env })).json()

    const background: Promise<unknown>[] = []
    const response = await onRequestGet({ request: request(), env, waitUntil: (task) => { background.push(task) } })

    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const body = await response.json() as { sections: unknown[]; complete: boolean }
    expect(body).toEqual(awaited)
    expect(body).toMatchObject({ mode: 'full', missingSections: [], complete: true })
    expect(body.sections).toHaveLength(16)
    expect(put).toHaveBeenCalledTimes(2)
    expect(background).toHaveLength(1)
    expect(putFinished).toBe(false)

    finishPut()
    await Promise.all(background)
    expect(putFinished).toBe(true)
  })

  it('gives up on a hung section after one timeout, without retrying, and reports it missing', async () => {
    vi.useFakeTimers()
    const sectionXml = '<response><body><items><item><msdsItemNameKor>항목</msdsItemNameKor><itemDetail>값</itemDetail></item></items></body></response>'
    const put = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('caches', { default: { match: vi.fn().mockResolvedValue(undefined), put } })
    const aborted: string[] = []
    const upstream = vi.fn((url: string, init?: RequestInit) => {
      if (!url.includes('/chemdetail07?')) return Promise.resolve(new Response(sectionXml, { status: 200 }))
      // Section 7 never answers; it only ends when the handler aborts it.
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborted.push(url)
          reject(new DOMException('The operation was aborted.', 'AbortError'))
        })
      })
    })
    vi.stubGlobal('fetch', upstream)

    let settled = false
    const pending = onRequestGet({
      request: new Request('https://example.test/api/kosha/msds?chemId=000123'),
      env: { KOSHA_API_KEY: 'fixture', BURILLAB_RUNTIME_CONFIG: runtimeConfig('full') },
    }).then((response) => { settled = true; return response })

    await vi.advanceTimersByTimeAsync(KOSHA_FETCH_TIMEOUT_MS - 1)
    expect(aborted).toHaveLength(0)
    expect(settled).toBe(false)

    // The timed-out call is not retried, so the answer is ready right at the time limit.
    await vi.advanceTimersByTimeAsync(1)
    expect(settled).toBe(true)
    const response = await pending

    expect(aborted).toHaveLength(1)
    expect(upstream.mock.calls.filter(([url]) => url.includes('/chemdetail07?'))).toHaveLength(1)
    expect(response.status).toBe(200)
    const body = await response.json() as { sections: Array<{ sectionNumber: number; status: number; body: string }> }
    expect(body).toMatchObject({ mode: 'full', missingSections: [7], complete: false })
    expect(body.sections).toHaveLength(16)
    expect(body.sections[6]).toEqual({ sectionNumber: 7, status: 503, body: '' })
    // A partial document is never cached.
    expect(put).not.toHaveBeenCalled()
  })

  it('still retries a section whose call fails right away', async () => {
    vi.useFakeTimers()
    const sectionXml = '<response><body><items><item><msdsItemNameKor>항목</msdsItemNameKor><itemDetail>값</itemDetail></item></items></body></response>'
    vi.stubGlobal('caches', { default: { match: vi.fn().mockResolvedValue(undefined), put: vi.fn().mockResolvedValue(undefined) } })
    let section7Calls = 0
    const upstream = vi.fn(async (url: string) => {
      if (!url.includes('/chemdetail07?')) return new Response(sectionXml, { status: 200 })
      section7Calls += 1
      if (section7Calls < 3) throw new TypeError('network failure')
      return new Response(sectionXml, { status: 200 })
    })
    vi.stubGlobal('fetch', upstream)

    const pending = onRequestGet({
      request: new Request('https://example.test/api/kosha/msds?chemId=000123'),
      env: { KOSHA_API_KEY: 'fixture', BURILLAB_RUNTIME_CONFIG: runtimeConfig('full') },
    })
    // The existing 0.5 s and 1.5 s waits between attempts.
    await vi.advanceTimersByTimeAsync(2_000)
    const response = await pending

    expect(section7Calls).toBe(3)
    await expect(response.json()).resolves.toMatchObject({ mode: 'full', missingSections: [], complete: true })
  })
})
