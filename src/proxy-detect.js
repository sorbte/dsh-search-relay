/**
 * Local proxy discovery.
 *
 * The relay never installs a process-wide proxy: it looks up an HTTP proxy
 * endpoint for its own outbound fetches only, in a documented order:
 *
 *   1. the plugin's `proxies` config,
 *   2. standard proxy environment variables,
 *   3. the Windows "system proxy" setting (while the client has it enabled),
 *   4. well-known loopback ports of common proxy clients.
 *
 * A result is cached; detection never throws, and never delays `available()`.
 *
 * @module dsh-search-relay/proxy-detect
 */

import { execFile } from 'node:child_process'
import net from 'node:net'
import { parseBypassList } from './routes.js'

/** Environment variables read for proxy endpoints, in order. */
const PROXY_ENV_NAMES = Object.freeze([
  'https_proxy',
  'HTTPS_PROXY',
  'http_proxy',
  'HTTP_PROXY',
  'all_proxy',
  'ALL_PROXY',
])

/** Windows registry key holding the system proxy setting. */
const WINDOWS_PROXY_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings'

/** Strip credentials from a proxy URL before it reaches an error or a log line. */
function displayProxyInput(input) {
  return String(input)
    .replace(/(\/\/)[^/@]*@/u, '$1***@')
    .replace(/^[^/@\s]+@/u, '***@')
}

/**
 * Parse a proxy endpoint.
 *
 * Accepts `http://host:port`, `https://host:port`, and a bare `host:port`
 * (treated as HTTP). Credentials in the URL become a Basic proxy authorization
 * header and are never included in the returned label.
 *
 * @param input - a proxy URL or `host:port`.
 * @returns `{ proxy }` or `{ error }`.
 */
export function parseProxyEndpoint(input) {
  if (typeof input !== 'string' || input.trim().length === 0) return { error: 'empty proxy entry' }
  const trimmed = input.trim()
  // Check a bare host:port first so an out-of-range port reports the port
  // rather than a generic URL parse failure.
  const bare = /^[^:/\s]+:(\d+)$/u.exec(trimmed)
  if (bare !== null) {
    const port = Number(bare[1])
    if (!Number.isInteger(port) || port <= 0 || port > 65_535) return { error: `invalid proxy port in "${displayProxyInput(input)}"` }
  }
  const value = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed) ? trimmed : `http://${trimmed}`
  let url
  try {
    url = new URL(value)
  } catch {
    return { error: `invalid proxy URL "${displayProxyInput(input)}"` }
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { error: `unsupported proxy scheme "${url.protocol}" (only http:// and https:// are supported)` }
  }
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) return { error: `invalid proxy port in "${displayProxyInput(input)}"` }
  let auth
  if (url.username.length > 0) {
    try {
      auth = `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString('base64')}`
    } catch {
      return { error: 'invalid percent-encoding in proxy credentials' }
    }
  }
  return {
    proxy: {
      protocol: url.protocol,
      hostname: url.hostname.replace(/^\[|\]$/g, ''),
      port,
      auth,
      label: `${url.protocol}//${url.hostname}${url.port === '' ? '' : `:${url.port}`}`,
    },
  }
}

/**
 * Whether a value is a usable proxy endpoint.
 * @param value - a parse result.
 * @returns true for `{ proxy }`.
 */
function isUsable(value) {
  return value.proxy !== undefined
}

/** Run `reg query` and resolve with stdout (or undefined on any failure). */
function regQuery(name, timeoutMs = 2_000) {
  return new Promise((resolve) => {
    execFile(
      'reg',
      ['query', WINDOWS_PROXY_KEY, '/v', name],
      { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => {
        if (error) return resolve(undefined)
        resolve(String(stdout))
      },
    )
  })
}

/**
 * Read the Windows system proxy setting while the client enables it.
 *
 * The setting may hold `host:port` or a per-scheme list
 * (`http=host:port;https=host:port;...`); the HTTPS entry wins, then the HTTP
 * entry, then the plain value.
 *
 * @returns a `host:port` string, or undefined.
 */
export async function readWindowsSystemProxy() {
  if (process.platform !== 'win32') return undefined
  const enableOutput = await regQuery('ProxyEnable')
  if (enableOutput === undefined) return undefined
  const enabled = /ProxyEnable\s+REG_DWORD\s+(0x[0-9a-f]+)/iu.exec(enableOutput)
  if (enabled === null || Number(enabled[1]) === 0) return undefined

  const serverOutput = await regQuery('ProxyServer')
  if (serverOutput === undefined) return undefined
  const server = /ProxyServer\s+REG_SZ\s+(.+)$/imu.exec(serverOutput)
  if (server === null) return undefined

  const raw = server[1].trim()
  if (raw.length === 0) return undefined
  if (!raw.includes('=')) return raw.startsWith('socks') ? undefined : raw

  const schemes = new Map()
  for (const part of raw.split(';')) {
    const separator = part.indexOf('=')
    if (separator > 0) schemes.set(part.slice(0, separator).trim().toLowerCase(), part.slice(separator + 1).trim())
  }
  const chosen = schemes.get('https') ?? schemes.get('http')
  return chosen !== undefined && chosen.length > 0 && !chosen.startsWith('socks') ? chosen : undefined
}

/** Probe one loopback TCP port. */
function probePort(port, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    const socket = net.connect({ host: '127.0.0.1', port })
    const finish = (open) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(open)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

/**
 * Probe the configured loopback ports in parallel and answer the first open one
 * in configured order.
 *
 * @param ports - candidate ports.
 * @param timeoutMs - per-port connect timeout.
 * @returns the first open port, or undefined.
 */
export async function probeProxyPorts(ports, timeoutMs) {
  const results = await Promise.all(ports.map(async (port) => ({ port, open: await probePort(port, timeoutMs) })))
  const first = results.find(result => result.open)
  return first?.port
}

/** Read the proxy bypass list from the environment (`NO_PROXY`). */
export function environmentBypass() {
  return parseBypassList(process.env.no_proxy ?? process.env.NO_PROXY ?? '')
}

/**
 * Discovers the proxy endpoint this process should use, with a short cache.
 */
export class ProxyDetector {
  #config
  #logger
  #cached
  #cachedAt = 0
  #inflight

  /**
   * @param options - the normalized config and an optional logger.
   */
  constructor({ config, logger }) {
    this.#config = config
    this.#logger = logger
  }

  /** Forget the cached detection (for example after the proxy started failing). */
  invalidate() {
    this.#cached = undefined
    this.#cachedAt = 0
  }

  /**
   * Detect the proxy endpoint.
   *
   * @param options - `force` bypasses the cache.
   * @returns `{ proxy, source }`; `proxy` is null when every source is empty.
   */
  async detect({ force = false } = {}) {
    const now = Date.now()
    if (!force && this.#cached !== undefined && now - this.#cachedAt < this.#config.detectCacheMs) {
      return this.#cached
    }
    if (this.#inflight !== undefined && !force) return await this.#inflight

    const detection = this.#detectOnce()
    this.#inflight = detection
    try {
      const result = await detection
      this.#cached = result
      this.#cachedAt = Date.now()
      return result
    } finally {
      this.#inflight = undefined
    }
  }

  /**
   * Attach the separately configured credentials to an explicit endpoint that
   * carries none of its own. Only `config.proxies` entries use this: an
   * auto-detected local endpoint must never receive a remote proxy's password.
   */
  #withConfiguredAuth(proxy) {
    if (proxy.auth !== undefined || this.#config.proxyUsername.length === 0) return proxy
    const token = Buffer.from(`${this.#config.proxyUsername}:${this.#config.proxyPassword}`).toString('base64')
    return { ...proxy, auth: `Basic ${token}` }
  }

  /** Run the source chain once. */
  async #detectOnce() {
    const notes = []

    for (const entry of this.#config.proxies) {
      const parsed = parseProxyEndpoint(entry)
      if (isUsable(parsed)) return { proxy: this.#withConfiguredAuth(parsed.proxy), source: 'config' }
      notes.push(`config.proxies: ${parsed.error}`)
    }

    if (this.#config.proxyEnv) {
      for (const name of PROXY_ENV_NAMES) {
        const value = process.env[name]
        if (value === undefined || value.trim().length === 0) continue
        const parsed = parseProxyEndpoint(value)
        if (isUsable(parsed)) return { proxy: parsed.proxy, source: `env ${name}` }
        notes.push(`env ${name}: ${parsed.error}`)
      }
    }

    if (this.#config.systemProxy) {
      const system = await readWindowsSystemProxy()
      if (system !== undefined) {
        const parsed = parseProxyEndpoint(system)
        if (isUsable(parsed)) return { proxy: parsed.proxy, source: 'windows system proxy' }
        notes.push(`windows system proxy: ${parsed.error}`)
      }
    }

    if (this.#config.probePorts.length > 0) {
      const port = await probeProxyPorts(this.#config.probePorts, this.#config.probeTimeoutMs)
      if (port !== undefined) {
        const parsed = parseProxyEndpoint(`http://127.0.0.1:${port}`)
        if (isUsable(parsed)) return { proxy: parsed.proxy, source: `probe 127.0.0.1:${port}` }
      }
    }

    for (const note of notes) this.#logger?.debug?.(`dsh-search-relay: proxy source skipped — ${note}`)
    return { proxy: null, source: 'none' }
  }
}
