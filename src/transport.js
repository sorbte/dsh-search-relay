/**
 * Zero-dependency HTTP(S) transport for the relay.
 *
 * Two routes are supported:
 *
 * - **direct** — a plain `http`/`https` request.
 * - **proxy** — an HTTP proxy endpoint: `CONNECT` + TLS for `https:` targets,
 *   absolute-form request-target for `http:` targets. Proxy credentials become
 *   a `Proxy-Authorization` header and never reach the target origin.
 *
 * The transport returns a live `IncomingMessage` as soon as headers arrive, so
 * the caller can race two routes and read the body from the winner only.
 *
 * @module dsh-search-relay/transport
 */

import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import zlib from 'node:zlib'
import { ERROR_CODES, RelayError } from './errors.js'
import { bareHostname } from './routes.js'

/** Maximum accepted URL length, mirroring the shipped HTTP fetch provider. */
export const MAX_URL_LENGTH = 2_048

/** Statuses that carry a redirect target. */
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])

/** Compression encodings this transport can decode. */
const DECODERS = Object.freeze({
  gzip: () => zlib.createGunzip(),
  'x-gzip': () => zlib.createGunzip(),
  deflate: () => zlib.createInflate(),
  br: () => zlib.createBrotliDecompress(),
})

/**
 * Validate a target URL against the relay's pre-network policy.
 *
 * @param input - the raw URL string.
 * @returns the parsed URL.
 */
export function validateTargetUrl(input) {
  if (typeof input !== 'string' || input.trim().length === 0) {
    throw new RelayError(ERROR_CODES.invalidUrl, 'url must be a non-empty string')
  }
  if (input.length > MAX_URL_LENGTH) {
    throw new RelayError(ERROR_CODES.invalidUrl, `URL exceeds the maximum length of ${MAX_URL_LENGTH}`)
  }
  let url
  try {
    url = new URL(input)
  } catch (error) {
    throw new RelayError(ERROR_CODES.invalidUrl, `invalid URL: ${input}`, { cause: error })
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new RelayError(ERROR_CODES.invalidUrl, `unsupported URL scheme "${url.protocol}" (only http and https are allowed)`)
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new RelayError(ERROR_CODES.blockedUrl, 'credentials in URLs are not allowed')
  }
  return url
}

/** Whether a status code is a redirect this transport follows. */
export function isRedirectStatus(statusCode) {
  return REDIRECT_STATUS.has(statusCode)
}

/**
 * Resolve a redirect `Location` against the current URL.
 *
 * @param location - the header value.
 * @param base - the current URL.
 * @returns the next URL.
 */
export function resolveRedirect(location, base) {
  try {
    return new URL(location, base)
  } catch (error) {
    throw new RelayError(ERROR_CODES.redirectBlocked, `invalid redirect Location "${location}"`, { cause: error })
  }
}

/** Build the request headers for one hop. */
function requestHeaders(userAgent) {
  return {
    'user-agent': userAgent,
    'accept': 'text/html,application/xhtml+xml,text/*;q=0.9,application/json;q=0.8',
    'accept-language': 'en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7',
    'accept-encoding': 'gzip, deflate, br',
    'connection': 'close',
  }
}

/**
 * TLS options for an `https://` proxy endpoint.
 *
 * Node derives the certificate verification name from the CONNECT path unless a
 * servername is supplied, which would check the proxy certificate against the
 * target host. Name the proxy explicitly; for an IP endpoint the servername is
 * left out (SNI with an IP is deprecated) and verification is pinned through
 * `checkServerIdentity` instead.
 */
function proxyTlsOptions(proxy) {
  if (proxy.protocol !== 'https:') return {}
  const isIp = net.isIP(proxy.hostname) !== 0
  return {
    ...isIp ? {} : { servername: proxy.hostname },
    checkServerIdentity: (_hostname, certificate) => tls.checkServerIdentity(proxy.hostname, certificate),
  }
}

/** The explicit port of a URL, or its scheme default. */
function portOf(url) {
  return url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
}

/** Path plus query of a URL. */
function requestPath(url) {
  return `${url.pathname}${url.search}`
}

/**
 * Send one direct GET and resolve when response headers arrive.
 *
 * @param url - the target URL.
 * @param options - `userAgent` and the caller's `signal`.
 * @returns the response.
 */
export function openDirect(url, { userAgent, signal }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http
    let settled = false
    const req = lib.request(
      {
        protocol: url.protocol,
        hostname: bareHostname(url.hostname),
        port: portOf(url),
        path: requestPath(url),
        method: 'GET',
        headers: requestHeaders(userAgent),
        agent: false,
        signal,
      },
      (response) => {
        if (settled) {
          response.destroy()
          return
        }
        settled = true
        resolve(response)
      },
    )
    req.once('error', (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
    req.end()
  })
}

/**
 * Send one GET through an HTTP(S) proxy and resolve when response headers arrive.
 *
 * @param url - the target URL.
 * @param proxy - a parsed proxy endpoint from `parseProxyEndpoint()`.
 * @param options - `userAgent` and the caller's `signal`.
 * @returns the response.
 */
export function openViaProxy(url, proxy, { userAgent, signal }) {
  return url.protocol === 'https:'
    ? connectThroughProxy(url, proxy, { userAgent, signal })
    : requestThroughProxy(url, proxy, { userAgent, signal })
}

/** Build the transport's cancellation error. */
function abortError() {
  return Object.assign(new Error('aborted'), { name: 'AbortError', code: 'ABORT_ERR' })
}

/** Error codes that mean the proxy endpoint itself could not be reached. */
const PROXY_CONNECT_FAILURE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
])

/** Whether a failure is a proxy-connect failure rather than a target/TLS problem. */
function isProxyConnectFailure(error) {
  return error !== null
    && typeof error === 'object'
    && PROXY_CONNECT_FAILURE_CODES.has(error.code)
}

/**
 * Open a plain or TLS socket to the proxy endpoint itself.
 *
 * Every failure path settles exactly once. Cancelling during a TCP or TLS
 * handshake rejects with an AbortError: `socket.destroy()` alone emits `close`
 * and not `error`, so a promise waiting only on `error` would hang forever.
 *
 * @param proxy - parsed proxy endpoint.
 * @param signal - cancellation signal.
 * @returns the connected socket.
 */
function connectProxySocket(proxy, signal) {
  return new Promise((resolve, reject) => {
    let socket
    let settled = false

    const finish = (error) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      socket?.off('error', onError)
      socket?.off('close', onClose)
      if (error !== undefined) {
        if (socket !== undefined && !socket.destroyed) socket.destroy()
        reject(error)
        return
      }
      resolve(socket)
    }
    const onAbort = () => finish(abortError())
    const onError = (error) => finish(error)
    const onClose = () => finish(new RelayError(ERROR_CODES.providerError, 'proxy socket closed before connecting'))
    const onReady = () => finish()

    if (proxy.protocol === 'https:') {
      const isIp = net.isIP(proxy.hostname) !== 0
      socket = tls.connect({
        host: proxy.hostname,
        port: proxy.port,
        ...isIp ? {} : { servername: proxy.hostname },
        checkServerIdentity: (_hostname, certificate) => tls.checkServerIdentity(proxy.hostname, certificate),
      })
      socket.once('secureConnect', onReady)
    } else {
      socket = net.connect({ host: proxy.hostname, port: proxy.port })
      socket.once('connect', onReady)
    }
    socket.once('error', onError)
    socket.once('close', onClose)
    if (signal?.aborted === true) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Read the proxy's CONNECT response head from a raw socket.
 *
 * @param socket - the connected proxy socket.
 * @param signal - cancellation signal.
 * @returns the status code and any bytes already read past the header.
 */
function readConnectResponse(socket, signal) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0)
    let settled = false
    let timer
    let cleaned = false
    const cleanup = () => {
      if (cleaned) return
      cleaned = true
      clearTimeout(timer)
      socket.off('data', onData)
      socket.off('error', onError)
      socket.off('close', onClose)
      socket.off('end', onClose)
      signal?.removeEventListener('abort', onAbort)
      socket.pause()
    }
    const finish = (error, value) => {
      if (settled) return
      settled = true
      cleanup()
      if (error) reject(error)
      else resolve(value)
    }
    const proxyFailure = (message) => {
      const error = new RelayError(ERROR_CODES.providerError, message)
      error.proxyUnreachable = true
      return error
    }
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      if (buffer.length > 64 * 1024) {
        socket.destroy()
        finish(proxyFailure('proxy CONNECT response headers are too large'))
        return
      }
      const end = buffer.indexOf('\r\n\r\n')
      if (end === -1) return
      const text = buffer.subarray(0, end).toString('latin1')
      const statusLine = text.split('\r\n')[0] ?? ''
      const statusCode = Number(/^HTTP\/\d\.\d\s+(\d{3})/u.exec(statusLine)?.[1])
      if (!Number.isInteger(statusCode)) {
        socket.destroy()
        finish(proxyFailure(`proxy spoke an invalid CONNECT response: ${statusLine}`))
        return
      }
      finish(undefined, { statusCode, head: buffer.subarray(end + 4) })
    }
    const onError = (error) => finish(error)
    const onClose = () => finish(proxyFailure('proxy closed before responding to CONNECT'))
    const onAbort = () => {
      socket.destroy()
      finish(abortError())
    }

    if (signal?.aborted === true) {
      onAbort()
      return
    }

    timer = setTimeout(() => {
      socket.destroy()
      finish(proxyFailure('proxy CONNECT timed out'))
    }, 30_000)
    socket.on('data', onData)
    socket.once('error', onError)
    socket.once('close', onClose)
    socket.once('end', onClose)
    signal?.addEventListener('abort', onAbort, { once: true })
    socket.resume()
  })
}

/**
 * Open a CONNECT tunnel to an origin through the proxy, writing the CONNECT
 * request directly on the socket. Node's `https.request` CONNECT lifecycle is
 * rejected by some proxies (gost resets it); a hand-written request matches
 * what curl sends and is accepted.
 *
 * @param proxy - parsed proxy endpoint.
 * @param authority - `host:port` target.
 * @param options - optional cancellation signal.
 * @returns `{ socket, head }`; `head` must be unshifted before the next layer.
 */
export async function openTunnelViaProxy(proxy, authority, { signal } = {}) {
  let socket
  try {
    socket = await connectProxySocket(proxy, signal)
    const headerLines = [
      `CONNECT ${authority} HTTP/1.1`,
      `Host: ${authority}`,
      'Proxy-Connection: Keep-Alive',
      ...proxy.auth === undefined ? [] : [`Proxy-Authorization: ${proxy.auth}`],
      '',
      '',
    ]
    socket.write(headerLines.join('\r\n'))
    const response = await readConnectResponse(socket, signal)
    if (response.statusCode !== 200) {
      socket.destroy()
      const error = new RelayError(ERROR_CODES.providerError, `proxy CONNECT ${authority} refused with HTTP ${response.statusCode}`)
      // 407/403 mean credentials or ACL, not a dead endpoint; only a server-side
      // refusal is evidence that the proxy itself is unhealthy.
      error.proxyUnreachable = response.statusCode >= 500
      throw error
    }
    return { socket, head: response.head }
  } catch (error) {
    if (socket !== undefined && !socket.destroyed) socket.destroy()
    // Abort/cancel and target-side failures must not mark the proxy unhealthy.
    // Only a genuine connection failure (or an explicit proxy failure already
    // flagged above) does.
    if (
      error !== null
      && typeof error === 'object'
      && error.proxyUnreachable === undefined
      && isProxyConnectFailure(error)
    ) {
      error.proxyUnreachable = true
    }
    throw error
  }
}

/** Tunnel to an HTTPS origin through the proxy's CONNECT method, then issue the request. */
async function connectThroughProxy(url, proxy, { userAgent, signal }) {
  const targetHost = bareHostname(url.hostname)
  const authority = targetHost.includes(':') ? `[${targetHost}]:${portOf(url)}` : `${targetHost}:${portOf(url)}`
  const tunnel = await openTunnelViaProxy(proxy, authority, { signal })
  if (tunnel.head.length > 0) tunnel.socket.unshift(tunnel.head)
  tunnel.socket.resume()

  const secureSocket = await new Promise((resolve, reject) => {
    const secure = tls.connect({ socket: tunnel.socket, servername: targetHost, ALPNProtocols: ['http/1.1'] })
    let settled = false
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort)
      secure.off('error', onError)
      secure.off('close', onClose)
      secure.off('secureConnect', onReady)
    }
    const finish = (error) => {
      if (settled) return
      settled = true
      cleanup()
      if (error !== undefined) {
        if (!secure.destroyed) secure.destroy()
        tunnel.socket.destroy()
        reject(error)
        return
      }
      resolve(secure)
    }
    const onAbort = () => finish(abortError())
    const onClose = () => finish(new RelayError(ERROR_CODES.providerError, `TLS socket to ${targetHost} closed during the handshake`))
    const onError = (error) => finish(new RelayError(ERROR_CODES.providerError, `TLS handshake with ${targetHost} through the proxy failed: ${error.message}`, { cause: error }))
    const onReady = () => finish()
    secure.once('secureConnect', onReady)
    secure.once('error', onError)
    secure.once('close', onClose)
    if (signal?.aborted === true) {
      onAbort()
      return
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })

  return await new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: targetHost,
        port: portOf(url),
        path: requestPath(url),
        method: 'GET',
        headers: requestHeaders(userAgent),
        createConnection: () => secureSocket,
        signal,
      },
      resolve,
    )
    req.once('error', (error) => {
      secureSocket.destroy()
      reject(error)
    })
    req.end()
  })
}

/** Send an absolute-form request-target to the proxy for a plain-HTTP origin. */
function requestThroughProxy(url, proxy, { userAgent, signal }) {
  return new Promise((resolve, reject) => {
    const proxyLib = proxy.protocol === 'https:' ? https : http
    let settled = false
    const target = `${url.origin}${requestPath(url)}`
    const req = proxyLib.request(
      {
        hostname: proxy.hostname,
        port: proxy.port,
        path: target,
        method: 'GET',
        headers: {
          ...requestHeaders(userAgent),
          host: url.host,
          ...proxy.auth === undefined ? {} : { 'proxy-authorization': proxy.auth },
        },
        agent: false,
        signal,
        ...proxyTlsOptions(proxy),
      },
      (response) => {
        if (settled) {
          response.destroy()
          return
        }
        settled = true
        if (response.statusCode === 407) {
          response.resume()
          const error = new RelayError(ERROR_CODES.providerError, 'proxy authentication required (HTTP 407)')
          // Credentials/ACL problem, not a dead endpoint.
          reject(error)
          return
        }
        resolve(response)
      },
    )
    req.once('error', (error) => {
      if (settled) return
      settled = true
      if (isProxyConnectFailure(error)) error.proxyUnreachable = true
      reject(error)
    })
    req.end()
  })
}

/** Whether a thrown value looks like an abort. */
export function isAbortLike(error) {
  if (error === null || typeof error !== 'object') return false
  if (error.name === 'AbortError') return true
  return error.code === 'ABORT_ERR'
}

/**
 * Read a response body under the byte cap, decoding its content encoding.
 *
 * @param response - the live response.
 * @param limits - `maxResponseBytes`.
 * @returns `{ bytes, truncatedByBytes }`.
 */
export async function readBody(response, { maxResponseBytes }) {
  const encodingHeader = String(response.headers['content-encoding'] ?? '').trim()
  const encodings = encodingHeader.length === 0
    ? []
    : encodingHeader
      .split(',')
      .map(encoding => encoding.trim().toLowerCase())
      .filter(encoding => encoding.length > 0 && encoding !== 'identity')
      .reverse()

  if (encodings.length === 0) {
    const declared = Number(response.headers['content-length'])
    if (Number.isFinite(declared) && declared > maxResponseBytes) {
      response.destroy()
      throw new RelayError(ERROR_CODES.tooLarge, `response exceeds the maximum of ${maxResponseBytes} bytes`)
    }
  }

  const decoders = []
  let source = response
  for (const encoding of encodings) {
    const factory = DECODERS[encoding]
    if (factory === undefined) {
      response.destroy()
      throw new RelayError(ERROR_CODES.unsupportedContentType, `unsupported content-encoding "${encoding}"`)
    }
    const decoder = factory()
    decoders.push(decoder)
    source = source.pipe(decoder)
  }

  const chunks = []
  let total = 0
  let truncatedByBytes = false
  try {
    for await (const chunk of source) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      const remaining = maxResponseBytes - total
      if (buffer.length > remaining) {
        if (remaining > 0) {
          chunks.push(buffer.subarray(0, remaining))
          total += remaining
        }
        truncatedByBytes = true
        break
      }
      chunks.push(buffer)
      total += buffer.length
    }
  } catch (error) {
    if (isAbortLike(error)) {
      error.receivedBytes = total
      throw error
    }
    const wrapped = new RelayError(ERROR_CODES.providerError, `web fetch failed while reading the body: ${errorMessage(error)}`, { cause: error })
    // Mark the read as retryable so the egress layer can try the other route
    // once when the failure happened before any body byte arrived.
    wrapped.retryable = true
    wrapped.receivedBytes = total
    throw wrapped
  } finally {
    if (truncatedByBytes || chunks.length === 0) {
      response.destroy()
      for (const decoder of decoders) decoder.destroy()
    }
  }

  return { bytes: Buffer.concat(chunks, total), truncatedByBytes }
}

/**
 * Classify a response `Content-Type` into a decodable body kind, or undefined
 * for an unsupported (e.g. binary) type.
 *
 * @param contentType - the raw header or null.
 * @returns `html`, `text`, or undefined.
 */
export function classifyContentType(contentType) {
  const mime = String(contentType ?? '').replace(/;.*$/su, '').trim().toLowerCase()
  if (mime === 'text/html' || mime === 'application/xhtml+xml') return 'html'
  if (mime.startsWith('text/')) return 'text'
  if (mime === 'application/json' || mime === 'application/xml' || mime.endsWith('+json') || mime.endsWith('+xml')) return 'text'
  return undefined
}

/**
 * Extract the lower-cased `charset` parameter from a `Content-Type`.
 *
 * @param contentType - the raw header or null.
 * @returns the charset, or undefined.
 */
export function parseCharset(contentType) {
  const match = /;\s*charset\s*=\s*"?([^";]+)"?/iu.exec(String(contentType ?? ''))
  return match?.[1]?.trim().toLowerCase()
}

/** Whether a label names UTF-8. */
function isUtf8Label(label) {
  try {
    return new TextDecoder(label).encoding === 'utf-8'
  } catch {
    return false
  }
}

/**
 * Build a decoder for a declared charset, defaulting to UTF-8. A malformed
 * declaration containing a UTF-8 label falls back to strict UTF-8.
 *
 * @param charset - the declared charset or undefined.
 * @returns a TextDecoder.
 */
export function decoderForCharset(charset) {
  const declared = charset ?? 'utf-8'
  try {
    return new TextDecoder(declared)
  } catch (error) {
    if (declared.split(/[\s,]+/u).some(isUtf8Label)) return new TextDecoder('utf-8', { fatal: true })
    throw new RelayError(ERROR_CODES.unsupportedContentType, `unsupported charset "${declared}"`, { cause: error })
  }
}

/**
 * Decode collected bytes into a `WebFetchBody`, enforcing the character cap.
 *
 * @param bytes - the decoded response bytes.
 * @param headers - the response headers.
 * @param limits - `{ maxBodyChars, truncatedByBytes }`.
 * @returns `{ kind, content, truncated }`.
 */
export function decodeBody(bytes, headers, { maxBodyChars, truncatedByBytes }) {
  const contentType = headers['content-type'] ?? null
  const kind = classifyContentType(contentType)
  if (kind === undefined) {
    throw new RelayError(ERROR_CODES.unsupportedContentType, `unsupported content type "${contentType ?? 'unknown'}"`)
  }

  const decoder = decoderForCharset(parseCharset(contentType))
  let text
  try {
    // A byte-capped body may end mid-character; streaming lets the decoder drop
    // the incomplete suffix instead of failing the whole fetch.
    text = decoder.decode(bytes, { stream: decoder.fatal === true && truncatedByBytes })
  } catch (error) {
    throw new RelayError(
      ERROR_CODES.unsupportedContentType,
      'response body is not valid UTF-8 for the declared charset',
      { cause: error },
    )
  }

  const truncatedByChars = text.length > maxBodyChars
  return {
    kind,
    content: truncatedByChars ? text.slice(0, maxBodyChars) : text,
    truncated: truncatedByBytes || truncatedByChars,
  }
}

/**
 * Read and decode one response under all limits.
 *
 * @param response - the live response.
 * @param limits - `maxResponseBytes`, `maxBodyChars`.
 * @returns `{ statusCode, headers, body, truncated, finalUrl }`.
 */
export async function readResponse(response, limits) {
  const { bytes, truncatedByBytes } = await readBody(response, limits)
  const body = decodeBody(bytes, response.headers, { maxBodyChars: limits.maxBodyChars, truncatedByBytes })
  return {
    statusCode: response.statusCode,
    headers: response.headers,
    body: { kind: body.kind, content: body.content },
    truncated: body.truncated,
  }
}

/** Readable message for a thrown value. */
export function errorMessage(error) {
  if (error instanceof Error) return error.message
  return String(error)
}
