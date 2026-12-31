import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

async function resolve(items: unknown[]) {
  const { onRequestPost } = await import('./cas-resolve')
  const response = await onRequestPost({
    request: new Request('https://example.test/api/reagents/cas-resolve', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
    env: {},
  })
  return { status: response.status, body: await response.json() as { items: Array<Record<string, unknown>> } }
}

const pubchem = vi.fn(async (input: RequestInfo | URL) => {
  const url = decodeURIComponent(String(input))
  if (/\/compound\/name\/sulfuric acid\/property/i.test(url)) {
    return Response.json({ PropertyTable: { Properties: [{ CID: 1118, Title: 'Sulfuric Acid' }] } })
  }
  if (url.includes('/compound/cid/1118/synonyms/')) {
    return Response.json({ InformationList: { Information: [{ Synonym: ['Sulfuric Acid', '7664-93-9'] }] } })
  }
  return new Response('', { status: 404 })
})

describe('POST /api/reagents/cas-resolve', () => {
  beforeEach(() => {
    vi.resetModules()
    pubchem.mockClear()
    vi.stubGlobal('fetch', pubchem)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('does not reuse the answer to a similar spelling from another caller', async () => {
    // A comma marks a mixture, so this one is skipped; it must not hide the real name afterwards.
    expect((await resolve([{ id: 'a', inputName: 'sulfuric, acid' }])).body.items[0]).toMatchObject({ status: 'skipped' })
    expect((await resolve([{ id: 'b', inputName: 'sulfuric  acid' }])).body.items[0]).toMatchObject({ status: 'no_match' })
    expect((await resolve([{ id: 'c', inputName: ' sulfuric acid ' }])).body.items[0]).toMatchObject({
      id: 'c', status: 'match', casNumber: '7664-93-9', matchedInput: 'sulfuric acid',
    })
  })

  it('answers the same text from memory and keeps that memory bounded', async () => {
    await resolve([{ id: 'a', inputName: 'sulfuric acid' }])
    pubchem.mockClear()
    await resolve([{ id: 'a', inputName: 'sulfuric acid' }])
    expect(pubchem).not.toHaveBeenCalled()

    for (let batch = 0; batch < 20; batch += 1) {
      await resolve(Array.from({ length: 25 }, (_, index) => ({ id: String(index), inputName: `unknown compound ${batch}-${index}` })))
    }
    pubchem.mockClear()
    await resolve([{ id: 'a', inputName: 'sulfuric acid' }])
    expect(pubchem).toHaveBeenCalled()
  })

  it('treats malformed items as missing names instead of failing the batch', async () => {
    const { status, body } = await resolve([null, { id: 'x', inputName: 42 }, { id: 'y', inputName: 'sulfuric acid' }])
    expect(status).toBe(200)
    expect(body.items.map((item) => item.status)).toEqual(['skipped', 'skipped', 'match'])
  })
})

describe('cas-resolve request body', () => {
  it.each(['{broken', 'null', ''])('answers 400 to %j', async (body) => {
    const { onRequestPost } = await import('./cas-resolve')
    const response = await onRequestPost({
      request: new Request('https://example.test/api/reagents/cas-resolve', { method: 'POST', body }),
      env: {},
    })
    expect(response.status).toBe(400)
  })
})
