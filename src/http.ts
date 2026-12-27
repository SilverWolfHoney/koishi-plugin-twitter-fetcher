import type { Context } from 'koishi'
import { ProxyAgent, fetch as undiciFetch } from 'undici'

export function parseProxy(enabled: boolean, value: string): URL | undefined {
  if (!enabled) return
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search || url.hash) throw new Error()
    // 检查凭据编码，错误信息不能包含原地址。
    decodeURIComponent(url.username)
    decodeURIComponent(url.password)
    return url
  } catch {
    throw new Error('请配置有效的 HTTP(S) 代理地址，或关闭插件代理。')
  }
}

// 旧版 Koishi 未加载 proxy-agent 插件时会忽略 proxyAgent 选项。
// 显式代理使用当前插件实例独享的 dispatcher，失败时绝不改用宿主直连。
export function createKoishiFetch(ctx: Context, proxy?: URL, allowInsecureProxy = false): typeof fetch {
  const dispatcher = proxy && new ProxyAgent({
    uri: proxy.href,
    proxyTls: { rejectUnauthorized: !allowInsecureProxy },
  })
  if (dispatcher) ctx.on('dispose', () => dispatcher.destroy())

  return async (input, init) => {
    const request = typeof input === 'object' && 'url' in input ? input : undefined
    const url = request?.url || input.toString()
    const headers = new Headers(request?.headers)
    new Headers(init?.headers).forEach((value, key) => headers.set(key, value))
    const method = init?.method || request?.method || 'GET'
    const body = init?.body ?? (request?.body ? await request.arrayBuffer() : undefined)
    const redirect = init?.redirect || request?.redirect
    const signal = init?.signal || request?.signal
    const fields = Object.fromEntries(headers.entries())
    if (dispatcher || !ctx.http) {
      // 保留搜索的 CSRF 头。只对代理本身应用可选的证书例外。
      return await undiciFetch(url, {
        method, headers: fields, body: body as Parameters<typeof undiciFetch>[1]['body'],
        redirect, signal, dispatcher,
      }) as unknown as Response
    }

    const response = await ctx.http(url, {
      method: method as any, headers: fields, data: body, redirect, signal,
      responseType: 'arraybuffer', validateStatus: () => true,
    })
    // HTTP 1.x 返回原生 Response，0.x 返回已解码的 data。
    if ('arrayBuffer' in response) return response as unknown as Response
    const data = [204, 205, 304].includes(response.status) ? null : response.data
    return new Response(data, {
      status: response.status, statusText: response.statusText, headers: response.headers,
    })
  }
}

export async function requestText(ctx: Context, url: string, proxyFetch?: typeof fetch, form?: URLSearchParams, signal?: AbortSignal): Promise<string> {
  const headers = {
    'User-Agent': 'Koishi-Twitter-Fetcher',
    ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' } : {}),
  }
  if (!proxyFetch && ctx.http) {
    const http = ctx.http.extend({ headers, timeout: 15000 })
    return form ? http.post(url, form, { responseType: 'text', signal }) : http.get(url, { responseType: 'text', signal })
  }
  const response = await (proxyFetch || fetch)(url, {
    method: form ? 'POST' : 'GET', headers, body: form?.toString(),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw Object.assign(new Error('HTTP ' + response.status), { response: { status: response.status, headers: response.headers } })
  }
  return response.text()
}
