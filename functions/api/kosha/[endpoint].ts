import { resolveRuntimeConfig, type RuntimeConfigEnv } from '../_runtimeConfig'
import { fetchKoshaXml } from '../_shared/koshaUpstream'

interface Env extends RuntimeConfigEnv {
  KOSHA_API_KEY?: string
}

const ALLOWED_ENDPOINT_PATTERN = /^(chemlist|chemdetail\d{2})$/
const KOSHA_BASE_URL = 'https://msds.kosha.or.kr/openapi/service/msdschem'

function textResponse(body: string, init?: ResponseInit) {
  return new Response(body, {
    ...init,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'no-store',
      ...(init?.headers || {}),
    },
  })
}

export const onRequestGet = async (context: {
  request: Request
  env: Env
  params: { endpoint?: string }
}) => {
  const endpoint = context.params.endpoint

  if (typeof endpoint !== 'string' || !ALLOWED_ENDPOINT_PATTERN.test(endpoint)) {
    return textResponse('<error>Invalid KOSHA endpoint.</error>', { status: 400 })
  }

  const runtimeConfig = await resolveRuntimeConfig(context.env)
  if (runtimeConfig.koshaContentMode === 'link_only') {
    return textResponse('<error code="KOSHA_LINK_ONLY">Use the official KOSHA reference page.</error>', {
      status: 403,
    })
  }

  if (!context.env.KOSHA_API_KEY) {
    return textResponse('<error>KOSHA API key is not configured.</error>', { status: 500 })
  }

  const requestUrl = new URL(context.request.url)
  const upstreamParams = new URLSearchParams(requestUrl.search)

  // 서비스 키는 서버에서만 주입하고, 클라이언트 입력은 무시합니다.
  upstreamParams.delete('serviceKey')
  upstreamParams.set('serviceKey', context.env.KOSHA_API_KEY)

  const upstreamUrl = `${KOSHA_BASE_URL}/${endpoint}?${upstreamParams.toString()}`

  // A hung upstream call times out and fails like any other upstream network error.
  const upstreamResponse = await fetchKoshaXml(upstreamUrl)

  return textResponse(upstreamResponse.body, {
    status: upstreamResponse.status,
  })
}
