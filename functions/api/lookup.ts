/**
 * GET /api/lookup?provider=ip-api&ip=1.2.3.4
 * 代理不支持 HTTPS / CORS 的 IP 数据接口。需要 API Key 的供应商也应放在这里，
 * Key 通过 Cloudflare Pages 的环境变量配置，不会暴露给前端。
 */
interface Env {
  IPAPI_PRO_KEY?: string
}

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/
const IPV6 = /^[0-9a-fA-F:.]+$/

const json = (data: unknown, status = 200, maxAge = 0) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
      'access-control-allow-origin': '*',
    },
  })

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const url = new URL(request.url)
  const provider = url.searchParams.get('provider')
  const ip = (url.searchParams.get('ip') ?? '').trim()
  if (!ip || !(IPV4.test(ip) || (ip.includes(':') && IPV6.test(ip)))) {
    return json({ status: 'fail', message: 'invalid ip' }, 400)
  }

  if (provider === 'ip-api') {
    const fields = 'status,message,country,countryCode,regionName,city,lat,lon,isp,org,as,asname,mobile,proxy,hosting,query'
    const upstream = env.IPAPI_PRO_KEY
      ? `https://pro.ip-api.com/json/${encodeURIComponent(ip)}?fields=${fields}&lang=zh-CN&key=${env.IPAPI_PRO_KEY}`
      : `http://ip-api.com/json/${encodeURIComponent(ip)}?fields=${fields}&lang=zh-CN`
    const res = await fetch(upstream, { cf: { cacheTtl: 3600, cacheEverything: true } })
    if (!res.ok) return json({ status: 'fail', message: `upstream HTTP ${res.status}` }, 502)
    return json(await res.json(), 200, 3600)
  }

  if (provider === 'ipapi.is') {
    const res = await fetch(`https://api.ipapi.is/?q=${encodeURIComponent(ip)}`, { cf: { cacheTtl: 3600, cacheEverything: true } })
    if (!res.ok) return json({ error: `upstream HTTP ${res.status}` }, 502)
    return json(await res.json(), 200, 3600)
  }

  return json({ status: 'fail', message: 'unknown provider' }, 400)
}
