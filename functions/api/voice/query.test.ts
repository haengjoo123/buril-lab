import { beforeEach, describe, expect, it, vi } from 'vitest'

const createClientMock = vi.hoisted(() => vi.fn())

vi.mock('@supabase/supabase-js', () => ({
  createClient: createClientMock,
}))

import { filterVoiceMatchesToLab, isDisposalSafetyQuery, onRequestPost } from './query'
import type { VoiceMatch } from '../../../src/utils/voiceAgent'

const LAB_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_LAB_ID = '22222222-2222-4222-8222-222222222222'
const openAIEnv = {
  OPENAI_API_KEY: 'openai-key',
  OPENAI_SAFETY_HMAC_SECRET: 'test-safety-secret-at-least-32-bytes',
}

function openAIResponse(data: Record<string, unknown>) {
  return new Response(JSON.stringify({
    id: 'resp_voice',
    object: 'response',
    status: 'completed',
    model: 'gpt-6-luna',
    output: [{
      id: 'msg_voice',
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [{ type: 'output_text', text: JSON.stringify(data), annotations: [] }],
    }],
  }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}

class QueryBuilder {
  readonly eqCalls: Array<[string, string]> = []
  selectValue = ''

  constructor(
    private readonly result: { data: unknown; error: { message: string } | null },
  ) {}

  select(value: string) {
    this.selectValue = value
    return this
  }

  eq(column: string, value: string) {
    this.eqCalls.push([column, value])
    return this
  }

  limit(count: number) {
    return this.range(0, count - 1)
  }

  order() {
    return this
  }

  range(from: number, to: number) {
    const { data, error } = this.result
    return Promise.resolve({ data: Array.isArray(data) ? data.slice(from, to + 1) : data, error })
  }

  maybeSingle() {
    return Promise.resolve(this.result)
  }

  insert() {
    return Promise.resolve(this.result)
  }
}

function createRequest(body: unknown) {
  return new Request('https://example.com/api/voice/query', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer valid-token',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  })
}

describe('voice query lab scope', () => {
  beforeEach(() => {
    createClientMock.mockReset()
    vi.restoreAllMocks()
  })

  it('removes matches outside the selected lab as a server-side safeguard', () => {
    const matches = [
      { source: 'inventory', id: 'a', name: 'Acetone', labId: LAB_ID, matchedBy: 'name_exact' },
      { source: 'inventory', id: 'b', name: 'Acetone', labId: OTHER_LAB_ID, matchedBy: 'name_exact' },
    ] satisfies VoiceMatch[]

    expect(filterVoiceMatchesToLab(matches, LAB_ID)).toEqual([matches[0]])
  })

  it.each([
    '아세톤 폐기 방법 알려줘',
    '이거 버리려면 어떻게 해',
    '산과 염기를 혼합해도 돼?',
    '물을 넣어서 희석할까?',
    '중화한 뒤 처리해도 되나요',
    '배수구로 흘려보내도 돼?',
    '싱크대에 버려 줘',
    '폐액통에 부어도 될까',
    '이 용기에 넣어 줘',
    'How should I dispose of acetone?',
    'Can I throw this away?',
    'Mix these two reagents',
    'Should I dilute this with water?',
    'Can I neutralize the acid?',
    'Pour it down the drain',
    'Put this into the waste bottle',
    '아세톤 어떻게 버려?',
    '이거 그냥 버릴까',
    '다 쓴 건 버렸어',
    '그냥 부어도 돼?',
    '바닥에 쏟아졌어',
    '폐수로 흘려도 돼?',
    '폐유 어디에 모아?',
    'Was it discarded?',
    'I am disposing of the acid',
    'Can it be poured out?',
    'throw it out',
  ])('recognizes unsafe disposal wording without AI: %s', (text) => {
    expect(isDisposalSafetyQuery(text)).toBe(true)
  })

  it.each([
    '아세톤 어디 있어?',
    '에탄올 얼마나 남았어',
    '유효기한 지난 시약 알려줘',
    'where is acetone',
  ])('lets ordinary inventory wording through: %s', (text) => {
    expect(isDisposalSafetyQuery(text)).toBe(false)
  })

  it('redirects disposal wording before AI, Supabase, or inventory calls', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const response = await onRequestPost({
      request: createRequest({
        text: '폐액통에 부어서 처리해도 돼?',
        source: 'typed',
        context: { labId: LAB_ID, language: 'ko' },
      }),
      env: {},
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      intent: 'disposal',
      match: null,
      uiAction: { type: 'open_waste_batch_review' },
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(createClientMock).not.toHaveBeenCalled()
  })

  // AI and Supabase are configured here, so only the wording rule can stop the calls.
  it('redirects an inflected disposal verb before AI or Supabase calls', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    const response = await onRequestPost({
      request: createRequest({
        text: '아세톤 어떻게 버려?',
        source: 'typed',
        context: { labId: LAB_ID, language: 'ko' },
      }),
      env: {
        ...openAIEnv,
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_ANON_KEY: 'anon-key',
      },
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      intent: 'disposal',
      match: null,
      uiAction: { type: 'open_waste_batch_review' },
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(createClientMock).not.toHaveBeenCalled()
  })

  it('requires a current lab before querying any inventory', async () => {
    const response = await onRequestPost({
      request: createRequest({ text: 'Where is acetone?', source: 'typed' }),
      env: openAIEnv,
    })

    expect(response.status).toBe(400)
    expect(createClientMock).not.toHaveBeenCalled()
  })

  it.each([
    null, [], 1, { text: 1 }, { text: 'test', context: null },
    { text: 'test', context: { labId: 1 } },
    { text: 'test', context: { labId: LAB_ID, language: {} } },
    { text: 'test', context: { labId: LAB_ID, cabinetId: [] } },
  ])('rejects malformed query fields before AI or database access: %#', async (body) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    const response = await onRequestPost({ request: createRequest(body), env: openAIEnv })
    expect(response.status).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(createClientMock).not.toHaveBeenCalled()
  })

  it('checks membership and filters every candidate source to the current lab', async () => {
    const builders = new Map<string, QueryBuilder>()
    const from = vi.fn((table: string) => {
      const result = table === 'lab_members'
        ? { data: { lab_id: LAB_ID }, error: null }
        : { data: [], error: null }
      const builder = new QueryBuilder(result)
      builders.set(table, builder)
      return builder
    })

    createClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { id: 'user-1' } },
          error: null,
        }),
      },
      from,
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(openAIResponse({
      intent: 'location',
      reagentQuery: 'acetone',
      queryAliases: [],
      casNumber: '',
      language: 'en',
      confidence: 0.95,
    })))

    const response = await onRequestPost({
      request: createRequest({
        text: 'Where is acetone?',
        source: 'typed',
        context: { labId: LAB_ID, language: 'en' },
      }),
      env: {
        ...openAIEnv,
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_ANON_KEY: 'anon-key',
      },
    })

    expect(response.status).toBe(200)
    expect(builders.get('lab_members')?.eqCalls).toEqual([
      ['lab_id', LAB_ID],
      ['user_id', 'user-1'],
    ])
    expect(builders.get('cabinet_items')?.selectValue).toContain('cabinets!inner')
    expect(builders.get('cabinet_items')?.eqCalls).toContainEqual(['cabinets.lab_id', LAB_ID])
    expect(builders.get('inventory')?.eqCalls).toContainEqual(['lab_id', LAB_ID])
    expect(builders.get('reagent_aliases')?.eqCalls).toContainEqual(['lab_id', LAB_ID])
  })

  it('redirects an AI-classified indirect disposal request before inventory queries', async () => {
    const from = vi.fn((table: string) => {
      const result = table === 'lab_members'
        ? { data: { lab_id: LAB_ID }, error: null }
        : { data: [], error: null }
      return new QueryBuilder(result)
    })
    createClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null }),
      },
      from,
    })
    const fetchMock = vi.fn().mockResolvedValue(openAIResponse({
      intent: 'disposal',
      reagentQuery: 'acetone',
      queryAliases: [],
      casNumber: '',
      language: 'en',
      confidence: 0.9,
    }))
    vi.stubGlobal('fetch', fetchMock)

    const response = await onRequestPost({
      request: createRequest({
        text: 'What should happen to acetone when I am finished?',
        source: 'typed',
        context: { labId: LAB_ID, language: 'en' },
      }),
      env: {
        ...openAIEnv,
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_ANON_KEY: 'anon-key',
      },
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({
      intent: 'disposal',
      uiAction: { type: 'open_waste_batch_review' },
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(from).toHaveBeenCalledTimes(1)
    expect(from).toHaveBeenCalledWith('lab_members')
  })
})

describe('voice query work that follows the response', () => {
  const env = {
    ...openAIEnv,
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'anon-key',
  }
  const acetoneRow = {
    id: 'inv-1',
    lab_id: LAB_ID,
    name: 'Acetone',
    brand: null,
    product_number: null,
    cas_number: '67-64-1',
    capacity: '500 mL',
    expiry_date: null,
    manufacturer_date_type: 'unlabeled',
    remaining_percent: 40,
    storage_type: 'cabinet',
    cabinet_id: null,
    storage_location_id: null,
    cabinets: null,
    storage_locations: null,
  }
  const request = () => createRequest({
    text: 'Where is acetone?',
    source: 'typed',
    context: { labId: LAB_ID, language: 'en' },
  })

  function stubLab(inventory: unknown[]) {
    const upsert = vi.fn().mockResolvedValue({ error: null })
    const insert = vi.fn().mockResolvedValue({ error: null })
    createClientMock.mockReturnValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null }),
      },
      from: vi.fn((table: string) => Object.assign(new QueryBuilder(table === 'lab_members'
        ? { data: { lab_id: LAB_ID }, error: null }
        : { data: table === 'inventory' ? inventory : [], error: null }), { upsert, insert })),
    })
    return { upsert, insert }
  }

  /** Intent extraction answers at once; the alias reference lookup waits for `referenceGate`. */
  function stubUpstreams(referenceGate: Promise<void> = Promise.resolve()) {
    const referenceCalls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input)
      if (!url.includes('api.openai.com')) {
        referenceCalls.push(url)
        await referenceGate
        return new Response('{}', { status: 404 })
      }
      const body = typeof init?.body === 'string' ? init.body : ''
      return body.includes('Generate reagent search aliases')
        ? openAIResponse({ aliases: ['아세톤'] })
        : openAIResponse({
          intent: 'location',
          reagentQuery: 'acetone',
          queryAliases: [],
          casNumber: '',
          language: 'en',
          confidence: 0.95,
        })
    }))
    return referenceCalls
  }

  beforeEach(() => {
    createClientMock.mockReset()
    vi.restoreAllMocks()
  })

  it('answers a match before alias learning finishes, with the same body as before', async () => {
    const awaitedLab = stubLab([acetoneRow])
    stubUpstreams()
    const awaitedResponse = await onRequestPost({ request: request(), env })
    // Without waitUntil the learning still completes before the response.
    expect(awaitedLab.upsert).toHaveBeenCalledTimes(1)
    const awaited = await awaitedResponse.json()

    const { upsert } = stubLab([acetoneRow])
    let openGate!: () => void
    const referenceCalls = stubUpstreams(new Promise<void>((resolve) => { openGate = resolve }))
    const background: Promise<unknown>[] = []
    const response = await onRequestPost({ request: request(), env, waitUntil: (task) => { background.push(task) } })

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toEqual(awaited)
    expect(body).toMatchObject({
      resolvedText: 'acetone',
      intent: 'location',
      speech: { mode: 'remote_audio' },
      match: { source: 'inventory', id: 'inv-1', name: 'Acetone', labId: LAB_ID },
      clarification: null,
    })
    expect(Object.keys(body as object).sort()).toEqual(
      ['answerText', 'clarification', 'intent', 'match', 'resolvedText', 'speech', 'uiAction'],
    )
    // The response is out while the reference lookup is still waiting.
    expect(background).toHaveLength(1)
    expect(referenceCalls).toHaveLength(1)
    expect(upsert).not.toHaveBeenCalled()

    openGate()
    await Promise.all(background)
    expect(upsert).toHaveBeenCalledTimes(1)
    const rows = upsert.mock.calls[0][0] as Array<{ source_item_id: string; lab_id: string; alias: string }>
    expect(rows.every((row) => row.source_item_id === 'inv-1' && row.lab_id === LAB_ID)).toBe(true)
    expect(rows.map((row) => row.alias)).toEqual(expect.arrayContaining(['Acetone', '아세톤']))
  })

  it('finds a reagent beyond the first page of the inventory', async () => {
    const others = Array.from({ length: 1500 }, (_, index) => ({ ...acetoneRow, id: `other-${index}`, name: `Buffer ${index}`, cas_number: null }))
    stubLab([...others, acetoneRow])
    stubUpstreams()
    const response = await onRequestPost({ request: request(), env })
    expect(await response.json()).toMatchObject({ match: { id: 'inv-1' } })
  })

  it('keeps the answer when alias learning fails after the response', async () => {
    const { upsert } = stubLab([acetoneRow])
    upsert.mockRejectedValue(new Error('database unavailable'))
    stubUpstreams()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const background: Promise<unknown>[] = []

    const response = await onRequestPost({ request: request(), env, waitUntil: (task) => { background.push(task) } })
    await Promise.all(background)

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ match: { id: 'inv-1' }, clarification: null })
    expect(warn.mock.calls.some(([message]) => String(message).includes('voice.query.aliases'))).toBe(true)
  })

  it('answers a no-match clarification before the feedback row is written', async () => {
    const awaitedLab = stubLab([])
    stubUpstreams()
    const awaitedResponse = await onRequestPost({ request: request(), env })
    expect(awaitedLab.insert).toHaveBeenCalledTimes(1)
    const awaited = await awaitedResponse.json()

    const { insert } = stubLab([])
    let finishInsert!: () => void
    let insertFinished = false
    insert.mockImplementation(() => new Promise((resolve) => {
      finishInsert = () => { insertFinished = true; resolve({ error: null }) }
    }))
    stubUpstreams()
    const background: Promise<unknown>[] = []
    const response = await onRequestPost({ request: request(), env, waitUntil: (task) => { background.push(task) } })

    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body).toEqual(awaited)
    expect(body).toMatchObject({ match: null, uiAction: { type: 'clarify' }, speech: { mode: 'none' } })
    expect(background).toHaveLength(1)
    expect(insert).toHaveBeenCalledTimes(1)
    expect(insert.mock.calls[0][0]).toMatchObject({ failure_reason: 'no_match', lab_id: LAB_ID })
    expect(insertFinished).toBe(false)

    finishInsert()
    await Promise.all(background)
    expect(insertFinished).toBe(true)
  })
})
