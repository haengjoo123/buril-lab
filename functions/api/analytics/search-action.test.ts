import { expect, it } from 'vitest'
import { onRequestPost } from './search-action'

it.each(['null', '3', '{broken'])('answers 400 to the body %s', async (body) => {
  const response = await onRequestPost({
    request: new Request('https://example.test/api/analytics/search-action', { method: 'POST', body }),
    env: {},
  } as unknown as Parameters<typeof onRequestPost>[0])
  expect(response.status).toBe(400)
})
