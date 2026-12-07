import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const cache = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }))
vi.mock('./_cache', async (importOriginal) => ({
  ...await importOriginal<typeof import('./_cache')>(),
  readAICache: cache.read,
  writeAICache: cache.write,
}))

import { onRequestPost as classify } from './classify'
import { onRequestPost as disposalGuide } from './disposal-guide'

const env = {
  OPENAI_API_KEY: 'test-key',
  OPENAI_SAFETY_HMAC_SECRET: 'test-safety-secret-at-least-32-bytes',
}
const data = { userId: 'user-123' }

function stubOpenAI(payload: unknown) {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => new Response(JSON.stringify({
    id: 'resp_test',
    object: 'response',
    status: 'completed',
    model: 'gpt-6-luna',
    output: [{
      id: 'msg_test',
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text: JSON.stringify(payload), annotations: [] }],
    }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })))
}

/** A cache write that stays unfinished until the test releases it. */
function holdCacheWrite() {
  let release!: () => void
  let finished = false
  cache.write.mockImplementation(() => new Promise<void>((resolve) => {
    release = () => { finished = true; resolve() }
  }))
  return { release: () => release(), isFinished: () => finished }
}

const classifyRequest = () => new Request('https://example.com/api/ai/classify', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ chemical: { name: 'Acetone', molecularFormula: 'C3H6O', casNumber: '67-64-1' } }),
})

const guideRequest = () => new Request('https://example.com/api/ai/disposal-guide', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    chemicals: [{ name: 'Acetone', casNumber: '67-64-1', category: 'ORGANIC_NON_HALOGEN' }],
    decision: {
      decisionStatus: 'ready',
      streamCode: 'ORGANIC_NON_HALOGENATED',
      allowedActions: ['container_deposit'],
      policyVersion: 'policy-2026-01',
      ruleVersion: 'rules-2.0.0',
    },
  }),
})

describe('AI cache writes do not delay the response', () => {
  beforeEach(() => {
    cache.read.mockReset().mockResolvedValue(null)
    cache.write.mockReset().mockResolvedValue(undefined)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('classify answers while the cache write is still running and returns the same body', async () => {
    stubOpenAI({ category: 'ORGANIC_NON_HALOGEN', confidence: 0.92, reason: '비할로겐 유기용매' })
    const awaited = await (await classify({ request: classifyRequest(), env, data })).json()
    expect(cache.write).toHaveBeenCalledTimes(1)

    cache.write.mockClear()
    const held = holdCacheWrite()
    const background: Promise<unknown>[] = []
    const response = await classify({
      request: classifyRequest(), env, data, waitUntil: (task) => { background.push(task) },
    })

    expect(await response.json()).toEqual(awaited)
    expect(awaited).toEqual({
      category: 'ORGANIC_NON_HALOGEN', confidence: 0.92, reason: '비할로겐 유기용매', responseSource: 'ai',
    })
    expect(cache.write).toHaveBeenCalledTimes(1)
    expect(cache.write.mock.calls[0].slice(1)).toEqual(['classify', expect.stringMatching(/^classify:v3:/), { category: 'ORGANIC_NON_HALOGEN' }])
    expect(background).toHaveLength(1)
    expect(held.isFinished()).toBe(false)

    held.release()
    await Promise.all(background)
    expect(held.isFinished()).toBe(true)
  })

  it('disposal guide answers while the cache write is still running and returns the same body', async () => {
    stubOpenAI({
      summary: '비할로겐 유기 폐액통에 모으세요.',
      destination: { streamCode: 'ORGANIC_NON_HALOGENATED', name: '비할로겐 유기 폐액통', location: null },
      steps: ['용기를 밀폐하세요.'],
      prohibitions: [],
      missingInputs: [],
      evidence: [],
    })
    const awaited = await (await disposalGuide({ request: guideRequest(), env, data })).json() as Record<string, unknown>
    expect(awaited.responseSource).toBe('ai')
    expect(cache.write).toHaveBeenCalledTimes(1)

    cache.write.mockClear()
    const held = holdCacheWrite()
    const background: Promise<unknown>[] = []
    const response = await disposalGuide({
      request: guideRequest(), env, data, waitUntil: (task) => { background.push(task) },
    })

    expect(await response.json()).toEqual(awaited)
    expect(cache.write).toHaveBeenCalledTimes(1)
    expect(cache.write.mock.calls[0][1]).toBe('disposal_guide')
    expect(cache.write.mock.calls[0][3]).toMatchObject({ schemaVersion: 4 })
    expect(background).toHaveLength(1)
    expect(held.isFinished()).toBe(false)

    held.release()
    await Promise.all(background)
  })
})
