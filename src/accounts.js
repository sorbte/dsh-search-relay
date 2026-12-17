/**
 * Named upstream proxy accounts.
 *
 * Accounts are plain data stored in the plugin row configuration. This module
 * turns one account into the proxy descriptor the transport expects and offers
 * the same connectivity probe the settings page and the Agent use.
 *
 * @module dsh-search-relay/accounts
 */

import { openTunnelViaProxy } from './transport.js'

/** Default CONNECT authority for the settings-page test: a neutral public IP-info site. */
export const PROBE_TARGET = 'ipinfo.io:443'

/** Default probe budget, matching the settings page copy. */
export const PROBE_TIMEOUT_MS = 5_000

/**
 * Build the parsed-proxy descriptor used by the transport layer.
 *
 * @param account - a normalized account from config.
 * @returns a proxy endpoint with a Basic authorization header when needed.
 */
export function proxyFromAccount(account) {
  const authenticated = account.username.length > 0 || account.password.length > 0
  const auth = authenticated
    ? `Basic ${Buffer.from(`${account.username}:${account.password}`).toString('base64')}`
    : undefined
  const protocol = account.protocol === 'https' ? 'https:' : 'http:'
  const host = account.host.includes(':') ? `[${account.host}]` : account.host
  return {
    protocol,
    hostname: account.host,
    port: account.port,
    auth,
    label: `${protocol}//${host}:${account.port}`,
    accountId: account.id,
    accountName: account.name,
  }
}

/** Turn a raw transport failure into a short user-facing reason. */
function testFailure(error, timedOut, protocol) {
  if (timedOut) return { code: 'timeout', message: '连接超时' }
  const text = errorMessage(error)
  const status = /refused with HTTP (\d{3})/u.exec(text)?.[1]
  if (status === '407') return { code: 'auth', message: '鉴权失败' }
  if (status === '403') return { code: 'denied', message: '代理拒绝连接' }
  if (status !== undefined) return { code: 'refused', message: `代理返回 HTTP ${status}` }
  if (/proxy closed before responding to CONNECT|proxy socket closed before connecting/u.test(text)) {
    return protocol === 'http'
      ? { code: 'protocol', message: '代理提前断开连接；若它是 HTTPS 代理，请把协议改为 HTTPS' }
      : { code: 'closed', message: '代理提前断开连接，请检查端口和协议' }
  }
  const errorCode = error !== null && typeof error === 'object' && typeof error.code === 'string' ? error.code : ''
  if (protocol === 'https' && (/^ERR_SSL_/u.test(errorCode) || /certificate|self-signed|SSL|TLS/iu.test(text))) {
    return { code: 'tls', message: 'HTTPS 连接失败，请检查协议、端口和证书' }
  }
  if (error !== null && typeof error === 'object' && error.proxyUnreachable === true) {
    return { code: 'unreachable', message: '无法连接代理' }
  }
  return { code: 'failed', message: '连接失败' }
}

/** Read a thrown value without importing the whole error stack into the UI. */
function errorMessage(error) {
  return error !== null && typeof error === 'object' && typeof error.message === 'string'
    ? error.message
    : String(error)
}

/**
 * Ask the proxy to open a CONNECT tunnel to a stable HTTPS authority.
 *
 * Only the proxy handshake is measured; no application data is fetched. The
 * socket is always destroyed before returning.
 *
 * @param account - a normalized account.
 * @param options - optional timeout, target, clock, and custom tunnel opener (tests).
 * @returns `{ ok, durationMs, testedAt, code?, message? }`.
 */
export async function testAccountConnectivity(account, {
  timeoutMs = PROBE_TIMEOUT_MS,
  target = PROBE_TARGET,
  now = () => new Date(),
  openTunnel = openTunnelViaProxy,
} = {}) {
  const startedAt = Date.now()
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    const tunnel = await openTunnel(proxyFromAccount(account), target, { signal: controller.signal })
    try { tunnel.socket.destroy() } catch { /* the probe already succeeded */ }
    return { ok: true, durationMs: Date.now() - startedAt, testedAt: now().toISOString() }
  } catch (error) {
    return {
      ok: false,
      durationMs: Date.now() - startedAt,
      testedAt: now().toISOString(),
      ...testFailure(error, timedOut || controller.signal.aborted, account.protocol),
    }
  } finally {
    clearTimeout(timer)
  }
}
