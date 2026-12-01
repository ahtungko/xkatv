// Cloudflare Pages Function
// 部署到 Cloudflare Pages 时，此文件会自动处理 /proxy 路由
// 注意：Cloudflare Workers 环境不支持直接导入 src 模块，需要内联核心逻辑

interface Context {
  request: Request
  env: unknown
  params: unknown
}

const DEFAULT_PROXY_TIMEOUT_MS = 15000
const MIN_PROXY_TIMEOUT_MS = 1000
const MAX_PROXY_TIMEOUT_MS = 120000

function getProxyTimeoutMs(env: unknown): number {
  const envObj = env && typeof env === 'object' ? (env as Record<string, unknown>) : {}
  const rawTimeout = envObj.PROXY_TIMEOUT_MS
  const parsed = Number(rawTimeout)

  if (!Number.isFinite(parsed)) {
    return DEFAULT_PROXY_TIMEOUT_MS
  }
  return Math.min(MAX_PROXY_TIMEOUT_MS, Math.max(MIN_PROXY_TIMEOUT_MS, Math.floor(parsed)))
}

function parseProxyError(error: unknown): {
  message: string
  cause?: { name?: string; code?: string; message?: string }
} {
  const typedError = error as Error & { cause?: unknown }
  const payload: {
    message: string
    cause?: { name?: string; code?: string; message?: string }
  } = {
    message: typedError instanceof Error ? typedError.message : 'Unknown error',
  }

  if (!(typedError instanceof Error) || !typedError.cause || typeof typedError.cause !== 'object') {
    return payload
  }

  const cause = typedError.cause as { name?: unknown; code?: unknown; message?: unknown }
  const parsedCause: { name?: string; code?: string; message?: string } = {}

  if (typeof cause.name === 'string') {
    parsedCause.name = cause.name
  }
  if (typeof cause.code === 'string' || typeof cause.code === 'number') {
    parsedCause.code = String(cause.code)
  }
  if (typeof cause.message === 'string') {
    parsedCause.message = cause.message
  }

  if (Object.keys(parsedCause).length > 0) {
    payload.cause = parsedCause
  }
  return payload
}

// 内联核心代理逻辑（Cloudflare Workers 环境限制）
async function handleProxyRequest(targetUrl: string, timeoutMs: number): Promise<Response> {
  try {
    new URL(targetUrl)
  } catch {
    throw new Error('Invalid URL format')
  }

  const response = await fetch(targetUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept: 'application/json, text/plain, */*',
    },
    signal: AbortSignal.timeout(timeoutMs),
  })

  return response
}

export const onRequest = async (context: Context) => {
  const url = new URL(context.request.url)
  const targetUrl = url.searchParams.get('url')

  // CORS headers
  const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  }

  if (context.request.method === 'OPTIONS') {
    return new Response(null, {
      status: 200,
      headers: corsHeaders,
    })
  }

  if (!targetUrl) {
    return new Response(JSON.stringify({ error: 'URL parameter is required' }), {
      status: 400,
      headers: {
        'Content-Type': 'application/json',
        ...corsHeaders,
      },
    })
  }

  try {
    const timeoutMs = getProxyTimeoutMs(context.env)
    const response = await handleProxyRequest(targetUrl, timeoutMs)

    const contentType = (response.headers.get('content-type') || '').toLowerCase()
    const isLikelyBinaryMedia =
      contentType.startsWith('video/') ||
      contentType.startsWith('audio/') ||
      contentType.startsWith('image/') ||
      contentType.includes('mp2t')
    const isM3u8ByMeta =
      targetUrl.toLowerCase().includes('.m3u8') ||
      contentType.includes('mpegurl') ||
      contentType.includes('x-mpegurl')

    const buildRewrittenM3u8Response = (rawText: string) => {
      const endpoint = new URL(context.request.url)
      endpoint.searchParams.set('native', '1')
      endpoint.searchParams.delete('url')
      const prefix = endpoint.href + '&url='
      const text = rewriteM3u8Urls(
        rawText,
        response.url || targetUrl,
        new URL(context.request.url).searchParams.get('native') === '1' ? prefix : '',
      )
      const newResponse = new Response(text, response)
      newResponse.headers.delete('content-length')
      newResponse.headers.delete('content-encoding')
      newResponse.headers.set('Cache-Control', 'no-store')
      Object.entries(corsHeaders).forEach(([key, value]) => {
        newResponse.headers.set(key, value)
      })
      return newResponse
    }

    if (isM3u8ByMeta && response.status === 200) {
      return buildRewrittenM3u8Response(await response.text())
    }

    // Sniff extensionless M3U8 playlists (e.g. /163189/ch8 served as text/plain or octet-stream)
    if (response.status === 200 && !isLikelyBinaryMedia && response.body) {
      const reader = response.body.getReader()
      const first = await reader.read()
      if (first.done) {
        reader.releaseLock()
        const emptyResponse = new Response(null, response)
        Object.entries(corsHeaders).forEach(([key, value]) => {
          emptyResponse.headers.set(key, value)
        })
        return emptyResponse
      }

      const firstChunk = first.value
      const head = new TextDecoder().decode(firstChunk.subarray(0, 64)).trimStart()
      if (head.startsWith('#EXTM3U')) {
        const chunks: Uint8Array[] = [firstChunk]
        let totalBytes = firstChunk.byteLength
        const maxPlaylistBytes = 2 * 1024 * 1024
        while (totalBytes < maxPlaylistBytes) {
          const next = await reader.read()
          if (next.done) break
          chunks.push(next.value)
          totalBytes += next.value.byteLength
        }
        reader.releaseLock()
        const merged = new Uint8Array(totalBytes)
        let offset = 0
        for (const chunk of chunks) {
          merged.set(chunk, offset)
          offset += chunk.byteLength
        }
        return buildRewrittenM3u8Response(new TextDecoder().decode(merged))
      }

      const passthroughStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(firstChunk)
        },
        async pull(controller) {
          const next = await reader.read()
          if (next.done) {
            controller.close()
          } else {
            controller.enqueue(next.value)
          }
        },
        cancel(reason) {
          return reader.cancel(reason)
        },
      })

      const newResponse = new Response(passthroughStream, response)
      Object.entries(corsHeaders).forEach(([key, value]) => {
        newResponse.headers.set(key, value)
      })
      return newResponse
    }

    // Create a new response with the body from the fetch
    const newResponse = new Response(response.body, response)

    // Add CORS headers
    Object.entries(corsHeaders).forEach(([key, value]) => {
      newResponse.headers.set(key, value)
    })

    return newResponse
  } catch (error) {
    const timeoutMs = getProxyTimeoutMs(context.env)
    const { message, cause } = parseProxyError(error)
    return new Response(
      JSON.stringify({ error: 'Proxy request failed', message, cause, timeoutMs }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json',
          ...corsHeaders,
        },
      },
    )
  }
}

function rewriteM3u8Urls(text: string, baseUrl: string, proxyPrefix = '') {
  if (!text || !text.includes('#EXTM3U')) return text
  const resolve = (uri: string) => {
    try {
      const absolute = new URL(uri, baseUrl)
      return proxyPrefix && /^https?:$/.test(absolute.protocol)
        ? proxyPrefix + encodeURIComponent(absolute.href)
        : absolute.href
    } catch {
      return uri
    }
  }
  return text
    .split('\n')
    .map(line => {
      const trimmed = line.trim()
      if (!trimmed) return line
      if (trimmed.startsWith('#')) {
        return line.replace(/URI="([^"]+)"/g, (_match, uri) => `URI="${resolve(uri)}"`)
      }
      return resolve(trimmed)
    })
    .join('\n')
}
