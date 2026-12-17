/**
 * Loopback HTTP proxy for the model's own commands and scripts.
 *
 * `web_fetch` uses the provider directly, but code the model writes (`git clone`,
 * `pip install`, `curl`, Python `requests`, …) reaches the network through the
 * shell, which the provider cannot intercept. This module listens on loopback as
 * an ordinary HTTP proxy and routes every request through the same
 * {@link SmartEgress} decision logic, so the model can simply set
 * `HTTPS_PROXY`/`HTTP_PROXY` to this URL.
 *
 * It holds any upstream proxy credentials itself: the model never needs them,
 * and the listener binds loopback only.
 *
 * @module dsh-search-relay/local-proxy
 */

import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import { openTunnelViaProxy } from './transport.js'
import { bareHostname } from './routes.js'

/** Headers that only describe one connection and must not be forwarded. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** Parse a CONNECT authority (`host:port` or `[v6]:port`). */
function parseAuthority(authority) {
  const bracket = /^\[([^\]]+)\]:(\d+)$/u.exec(authority)
  if (bracket !== null) return { host: bracket[1], port: Number(bracket[2]) }
  const plain = /^([^:]+):(\d+)$/u.exec(authority)
  if (plain !== null) return { host: plain[1], port: Number(plain[2]) }
  return undefined
}

/** Build a URL for decision-making from a tunnel target. */
function tunnelUrl(host, port) {
  const hostname = host.includes(':') ? `[${host}]` : host
  return new URL(`https://${hostname}:${port}/`)
}

/** Forward the request headers that still make sense to the next hop. */
function forwardRequestHeaders(headers, target) {
  const result = {}
  for (const [name, value] of Object.entries(headers)) {
    if (HOP_BY_HOP.has(name) || name === 'host') continue
    result[name] = value
  }
  result.host = target.host
  return result
}

/** Forward response headers without the ones Node re-generates. */
function forwardResponseHeaders(headers) {
  const result = {}
  for (const [name, value] of Object.entries(headers)) {
    if (HOP_BY_HOP.has(name)) continue
    result[name] = value
  }
  return result
}

/** The explicit port of a URL, or its scheme default. */
function portOf(url) {
  return url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
}

/**
 * TLS options for an `https://` upstream proxy. Node checks the CONNECT target
 * against the proxy certificate unless the proxy is named explicitly; an IP
 * endpoint omits SNI and pins verification through `checkServerIdentity`.
 */
function proxyTlsOptions(proxy) {
  if (proxy.protocol !== 'https:') return {}
  const isIp = net.isIP(proxy.hostname) !== 0
  return {
    ...isIp ? {} : { servername: proxy.hostname },
    checkServerIdentity: (_hostname, certificate) => tls.checkServerIdentity(proxy.hostname, certificate),
  }
}

/**
 * A loopback HTTP proxy that applies the relay's routing policy.
 */
export class LocalProxy {
  #server
  #egress
  #config
  #logger
  #url
  #sockets = new Set()
  #stopping = false

  /** Counters exposed for diagnostics. */
  stats = { http: 0, connect: 0, failed: 0 }

  /**
   * @param options - the egress engine, normalized config, and an optional logger.
   */
  constructor({ egress, config, logger }) {
    this.#egress = egress
    this.#config = config
    this.#logger = logger
  }

  /** The listen URL once bound, or undefined. */
  url() {
    return this.#url
  }

  /** Bind the listener. Resolves with the URL. */
  start() {
    return new Promise((resolve, reject) => {
      if (this.#server !== undefined) return resolve(this.#url)
      const server = http.createServer((request, response) => {
        this.#handleRequest(request, response)
      })
      this.#server = server
      server.on('connect', (request, socket, head) => {
        this.#track(socket)
        this.#handleConnect(request, socket, head)
      })
      server.on('connection', socket => this.#track(socket))
      server.on('clientError', (error, socket) => {
        if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
        else socket.destroy()
        this.#logger?.debug?.(`dsh-search-relay: local proxy client error: ${error.message}`)
      })
      server.once('error', reject)
      server.listen(this.#config.localProxyPort, this.#config.localProxyHost, () => {
        const address = server.address()
        const host = this.#config.localProxyHost === 'localhost' ? '127.0.0.1' : this.#config.localProxyHost
        const bracketed = host.includes(':') ? `[${host}]` : host
        this.#url = `http://${bracketed}:${address.port}`
        this.#logger?.info?.(`dsh-search-relay: local proxy listening on ${this.#url}`)
        resolve(this.#url)
      })
    })
  }

  /** Stop the listener and drop open tunnels. */
  async stop() {
    if (this.#stopping) return
    this.#stopping = true
    for (const socket of this.#sockets) socket.destroy()
    this.#sockets.clear()
    const server = this.#server
    this.#server = undefined
    this.#url = undefined
    if (server === undefined) return
    await new Promise(resolve => server.close(() => resolve()))
  }

  /** Remember a socket so stop() can drop it. */
  #track(socket) {
    this.#sockets.add(socket)
    socket.once('close', () => this.#sockets.delete(socket))
    socket.on('error', () => {})
  }

  /** Answer a plain request with an HTTP error. */
  #fail(response, status, message) {
    this.stats.failed += 1
    if (response.headersSent) {
      response.destroy()
      return
    }
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' })
    response.end(message)
  }

  /** Handle an absolute-form `http://` request. */
  #handleRequest(request, response) {
    let target
    try {
      target = new URL(request.url)
    } catch {
      this.#fail(response, 400, 'absolute-form request-target required')
      return
    }
    if (target.protocol !== 'http:') {
      this.#fail(response, 501, 'HTTPS requests must use the CONNECT method')
      return
    }
    this.stats.http += 1
    this.#serveHttp(target, request, response).catch((error) => {
      this.#logger?.warn?.(`dsh-search-relay: local proxy request to ${target.host} failed: ${error.message}`)
      this.#fail(response, 502, `relay proxy failed: ${error.message}`)
    })
  }

  /**
   * Route and forward one absolute-form request. GET/HEAD requests race the
   * planned routes using the same delay as fetch; every request has an overall
   * deadline so a silent upstream cannot hold the client open forever.
   */
  async #serveHttp(target, request, response) {
    const decision = await this.#egress.decide(target)
    const plan = decision.plan
    const routes = [decision.plan.primary]
    if (decision.plan.fallback !== null && !(decision.plan.fallback === 'proxy' && decision.proxy === null)) routes.push(decision.plan.fallback)
    const retryable = request.method === 'GET' || request.method === 'HEAD'
    const timeoutMs = Math.max(1, Math.min(this.#config.requestTimeoutMs, 15_000))
    if (!retryable || routes.length === 1) {
      await this.#forwardSingleHttp(target, routes[0], decision.proxy, request, response, timeoutMs)
      return
    }

    const attempts = []
    const errors = []
    let fallbackStarted = false
    let settled = false
    let finished = false
    let winner
    let timer
    let deadline
    let onClientClose

    await new Promise((resolve, reject) => {
      const finish = (error) => {
        if (finished) return
        finished = true
        settled = true
        clearTimeout(timer)
        clearTimeout(deadline)
        response.off('close', onClientClose)
        for (const attempt of attempts) attempt.controller.abort()
        if (error === undefined) resolve()
        else reject(error)
      }
      onClientClose = () => {
        // A disconnected client no longer needs either upstream attempt.
        if (!response.writableEnded) finish()
      }
      response.once('close', onClientClose)
      if (response.destroyed) {
        finish()
        return
      }
      const launch = (route) => {
        const controller = new AbortController()
        const entry = { route, controller, error: undefined }
        attempts.push(entry)
        entry.promise = this.#openHttp(target, route, decision.proxy, request, controller.signal)
        entry.promise.then(({ upstream, upstreamResponse }) => {
          if (settled) {
            upstreamResponse.destroy()
            upstream.destroy()
            return
          }
          settled = true
          winner = { upstream, upstreamResponse }
          clearTimeout(timer)
          for (const other of attempts) if (other !== entry) other.controller.abort()
          this.#pipeHttpResponse(upstreamResponse, response, route).then(
            () => finish(),
            error => finish(error),
          )
        }, (error) => {
          if (settled) return
          entry.error = error
          errors.push(`${route}: ${error.message}`)
          if (entry === attempts[0] && !fallbackStarted) {
            clearTimeout(timer)
            fallbackStarted = true
            launch(plan.fallback)
            return
          }
          if (attempts.length === 2 && attempts.every(attempt => attempt.error !== undefined)) {
            finish(new Error(`both routes failed (${errors.join('; ')})`))
          }
        })
      }

      timer = setTimeout(() => {
        if (settled || fallbackStarted) return
        fallbackStarted = true
        launch(plan.fallback)
      }, Math.max(0, plan.delayMs))
      deadline = setTimeout(() => {
        const error = new Error(`HTTP request to ${target.host} timed out after ${timeoutMs}ms`)
        if (winner !== undefined) {
          winner.upstreamResponse.destroy(error)
          winner.upstream.destroy(error)
        }
        finish(error)
      }, timeoutMs)
      launch(plan.primary)
    })
  }

  /** Forward one non-retryable or single-route request under a deadline. */
  #forwardSingleHttp(target, route, proxy, request, response, timeoutMs) {
    const controller = new AbortController()
    return new Promise((resolve, reject) => {
      let finished = false
      let activeUpstream
      let timer
      const cleanup = () => {
        clearTimeout(timer)
        response.off('close', onClientClose)
      }
      const succeed = () => {
        if (finished) return
        finished = true
        cleanup()
        resolve()
      }
      const fail = (error) => {
        if (finished) return
        finished = true
        cleanup()
        controller.abort()
        reject(error)
      }
      const onClientClose = () => {
        if (response.writableEnded) return
        activeUpstream?.destroy()
        controller.abort()
        succeed()
      }
      response.once('close', onClientClose)
      if (response.destroyed) {
        onClientClose()
        return
      }
      timer = setTimeout(() => {
        const error = new Error(`HTTP request to ${target.host} timed out after ${timeoutMs}ms`)
        activeUpstream?.destroy(error)
        fail(error)
      }, timeoutMs)
      this.#openHttp(target, route, proxy, request, controller.signal).then(({ upstream, upstreamResponse }) => {
        if (finished) {
          upstream.destroy()
          upstreamResponse.destroy()
          return
        }
        activeUpstream = upstream
        this.#pipeHttpResponse(upstreamResponse, response, route).then(
          succeed,
          fail,
        )
      }, (error) => {
        if (!finished) fail(error)
      })
    })
  }

  /** Open one upstream HTTP request and resolve when response headers arrive. */
  #openHttp(target, route, proxy, request, signal) {
    return new Promise((resolve, reject) => {
      const headers = forwardRequestHeaders(request.headers, target)
      let upstream
      let settled = false
      const cleanup = () => signal?.removeEventListener('abort', onAbort)
      const fail = (error) => {
        if (settled) return
        settled = true
        cleanup()
        reject(error)
      }
      const onAbort = () => {
        upstream?.destroy()
        fail(new Error('HTTP forwarding was cancelled or timed out'))
      }
      try {
        if (route === 'direct') {
          upstream = http.request({
            hostname: bareHostname(target.hostname),
            port: portOf(target),
            path: `${target.pathname}${target.search}`,
            method: request.method,
            headers,
          })
        } else {
          const lib = proxy.protocol === 'https:' ? https : http
          upstream = lib.request({
            hostname: proxy.hostname,
            port: proxy.port,
            path: `${target.origin}${target.pathname}${target.search}`,
            method: request.method,
            headers: {
              ...headers,
              ...proxy.auth === undefined ? {} : { 'proxy-authorization': proxy.auth },
            },
            ...proxyTlsOptions(proxy),
          })
        }
      } catch (error) {
        fail(error)
        return
      }
      if (signal?.aborted === true) {
        onAbort()
        return
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      upstream.once('response', (upstreamResponse) => {
        if (route === 'proxy' && upstreamResponse.statusCode === 407) {
          upstreamResponse.resume()
          upstream.destroy()
          fail(new Error('upstream proxy authentication required (HTTP 407)'))
          return
        }
        if (settled) {
          upstreamResponse.destroy()
          return
        }
        settled = true
        cleanup()
        resolve({ upstream, upstreamResponse })
      })
      upstream.once('error', fail)
      request.once('error', () => upstream.destroy())
      if (request.readableEnded) upstream.end()
      else request.pipe(upstream)
    })
  }

  /** Commit the winning response to the local client and await its completion. */
  #pipeHttpResponse(upstreamResponse, response, route) {
    return new Promise((resolve, reject) => {
      if (response.writableEnded || response.destroyed) {
        upstreamResponse.destroy()
        resolve()
        return
      }
      let completed = false
      const succeed = () => {
        if (completed) return
        completed = true
        resolve()
      }
      const fail = (error) => {
        if (completed) return
        completed = true
        reject(error)
      }
      response.writeHead(upstreamResponse.statusCode ?? 502, forwardResponseHeaders(upstreamResponse.headers))
      upstreamResponse.pipe(response)
      upstreamResponse.once('end', succeed)
      upstreamResponse.once('error', fail)
      upstreamResponse.once('aborted', () => fail(new Error('upstream response was aborted')))
      response.once('close', () => {
        if (completed) return
        if (!response.writableEnded) {
          upstreamResponse.destroy()
          succeed()
        } else succeed()
      })
      this.#logger?.debug?.(`dsh-search-relay: local HTTP ${route} response ${upstreamResponse.statusCode ?? 502}`)
    })
  }

  /** Handle a CONNECT tunnel request. */
  #handleConnect(request, clientSocket, head) {
    const target = parseAuthority(request.url ?? '')
    if (target === undefined) {
      clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
      return
    }
    this.stats.connect += 1
    this.#openTunnel(target.host, target.port).then((socket) => {
      if (clientSocket.destroyed) {
        socket.destroy()
        return
      }
      this.#track(socket)
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head !== undefined && head.length > 0) socket.write(head)
      clientSocket.pipe(socket)
      socket.pipe(clientSocket)
      socket.once('error', () => clientSocket.destroy())
      clientSocket.once('error', () => socket.destroy())
    }).catch((error) => {
      this.#logger?.debug?.(`dsh-search-relay: local proxy CONNECT ${target.host}:${target.port} failed: ${error.message}`)
      if (!clientSocket.destroyed) {
        clientSocket.end(`HTTP/1.1 502 Bad Gateway\r\ncontent-type: text/plain\r\ncontent-length: ${Buffer.byteLength(error.message)}\r\n\r\n${error.message}`)
      }
    })
  }

  /** Race the plan's primary and fallback tunnel attempts; first connected wins. */
  async #openTunnel(host, port) {
    const decision = await this.#egress.decide(tunnelUrl(host, port))
    const plan = decision.plan
    const attempts = []
    const errors = []
    let fallbackStarted = false
    let timer
    let overallTimer
    let settled = false

    return await new Promise((resolve, reject) => {
      const launch = (route) => {
        if (route === 'proxy' && decision.proxy === null) return
        const attempt = this.#attemptTunnel(route, host, port, decision.proxy)
        attempts.push(attempt)
        attempt.promise.then((socket) => {
          if (settled) {
            socket.destroy()
            return
          }
          settled = true
          clearTimeout(timer)
          clearTimeout(overallTimer)
          for (const other of attempts) if (other !== attempt) other.cancel()
          resolve(socket)
        }).catch((error) => {
          if (settled) return
          errors.push(`${route}: ${error.message}`)
          if (!fallbackStarted && plan.fallback !== null) {
            fallbackStarted = true
            clearTimeout(timer)
            launch(plan.fallback)
            return
          }
          const pending = attempts.some(entry => !entry.failed)
          if (!pending) {
            settled = true
            clearTimeout(timer)
            clearTimeout(overallTimer)
            reject(new Error(`both routes failed (${errors.join('; ')})`))
          }
        })
      }

      timer = setTimeout(() => {
        if (settled || fallbackStarted) return
        fallbackStarted = true
        launch(plan.fallback)
      }, Math.max(0, plan.delayMs))

      // A route attempt reaches its own timeout, but keep an overall backstop so
      // a transport bug can never leave a client CONNECT without a response.
      const attemptTimeoutMs = Math.min(this.#config.requestTimeoutMs, 15_000)
      overallTimer = setTimeout(() => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        for (const attempt of attempts) attempt.cancel()
        reject(new Error(`tunnel to ${host}:${port} timed out`))
      }, attemptTimeoutMs + 500)

      launch(plan.primary)
      if (plan.fallback === null) {
        clearTimeout(timer)
        fallbackStarted = true
      }
    })
  }

  /** One tunnel attempt through `direct` or the upstream `proxy`. */
  #attemptTunnel(route, host, port, proxy) {
    const timeoutMs = Math.min(this.#config.requestTimeoutMs, 15_000)
    const attempt = { failed: false, cancel: () => {} }
    attempt.promise = new Promise((resolve, reject) => {
      const fail = (error) => {
        attempt.failed = true
        reject(error)
      }
      if (route === 'direct') {
        const socket = net.connect({ host, port })
        const timer = setTimeout(() => {
          socket.destroy()
          fail(new Error(`direct connect to ${host}:${port} timed out`))
        }, timeoutMs)
        attempt.cancel = () => {
          clearTimeout(timer)
          socket.destroy()
        }
        socket.once('connect', () => {
          clearTimeout(timer)
          socket.setNoDelay(true)
          resolve(socket)
        })
        socket.once('error', (error) => {
          clearTimeout(timer)
          fail(error)
        })
        return
      }

      if (proxy === null) {
        fail(new Error('no upstream proxy is detected'))
        return
      }
      const authority = `${host.includes(':') ? `[${host}]` : host}:${port}`
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      attempt.cancel = () => {
        clearTimeout(timer)
        controller.abort()
      }
      openTunnelViaProxy(proxy, authority, { signal: controller.signal }).then(({ socket, head }) => {
        clearTimeout(timer)
        if (head.length > 0) socket.unshift(head)
        socket.resume()
        socket.setNoDelay(true)
        resolve(socket)
      }).catch((error) => {
        clearTimeout(timer)
        fail(error)
      })
    })
    return attempt
  }
}

/**
 * Start the loopback proxy for a plugin.
 *
 * @param options - `{ egress, config, logger }`.
 * @returns a started {@link LocalProxy}.
 */
export async function startLocalProxy({ egress, config, logger }) {
  const proxy = new LocalProxy({ egress, config, logger })
  await proxy.start()
  return proxy
}
