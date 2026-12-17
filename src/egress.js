/**
 * Smart egress: the routing engine behind the `relay` fetch provider.
 *
 * For every hop it decides whether to use a direct connection, a local HTTP
 * proxy, or both (hedged), then:
 *
 * - starts the preferred route and, if it is slow or fails, the other one too;
 * - reads the body from whichever route delivered headers first;
 * - falls back automatically when the proxy client is off, and when a direct
 *   connection is blocked or reset;
 * - remembers which route last worked for a host, so a blocked host stops
 *   paying the probe cost on every fetch;
 * - marks the proxy unhealthy after consecutive connection failures so later
 *   fetches stop waiting on a client that is not running.
 *
 * @module dsh-search-relay/egress
 */

import { ERROR_CODES, RelayError } from './errors.js'
import { proxyFromAccount } from './accounts.js'
import { ProxyDetector, environmentBypass } from './proxy-detect.js'
import { bareHostname, classifyHost, findRule, isPrivateHost, planForRoute } from './routes.js'
import {
  errorMessage,
  isAbortLike,
  isRedirectStatus,
  openDirect,
  openViaProxy,
  readBody,
  readResponse,
  resolveRedirect,
  validateTargetUrl,
} from './transport.js'

/** Consecutive proxy connection failures before the endpoint is treated as down. */
const PROXY_UNHEALTHY_THRESHOLD = 2
/** How long a failed proxy endpoint is skipped before it is probed again. */
const PROXY_UNHEALTHY_MS = 30_000

/** One fetch's cancellation deadline, distinguishing its own timeout from the caller's abort. */
class Deadline {
  #controller = new AbortController()
  #timer
  #external
  #onAbort
  timedOut = false

  /**
   * @param timeoutMs - whole-fetch budget.
   * @param external - the caller's optional signal.
   */
  constructor(timeoutMs, external) {
    this.#external = external
    this.#timer = setTimeout(() => {
      this.timedOut = true
      this.#controller.abort()
    }, timeoutMs)
    this.#onAbort = () => { this.#controller.abort() }
    if (external !== undefined) {
      if (external.aborted) this.#controller.abort()
      else external.addEventListener('abort', this.#onAbort, { once: true })
    }
  }

  /** The signal shared by every route attempt. */
  get signal() {
    return this.#controller.signal
  }

  /** Release the timer and the caller-signal listener. */
  dispose() {
    clearTimeout(this.#timer)
    this.#external?.removeEventListener('abort', this.#onAbort)
  }
}

/** Combine the fetch signal with one attempt's own controller. */
function combineSignals(fetchSignal, attemptSignal) {
  return AbortSignal.any([fetchSignal, attemptSignal])
}

/** Refuse a public-to-private redirect before the next hop is opened. */
function assertRedirectAllowed(current, next) {
  // A public page must not be able to steer the relay into the local
  // machine or the intranet. Private-to-private hops stay allowed.
  if (isPrivateHost(next.hostname) && !isPrivateHost(current.hostname)) {
    throw new RelayError(ERROR_CODES.redirectBlocked, 'redirect to a private address is not allowed')
  }
}

/**
 * Routing engine used by the plugin's provider.
 */
export class SmartEgress {
  config
  logger
  detector
  /** Per-host learned route overrides. */
  hosts = new Map()
  /** Observable counters used by `relayctl` and diagnostics. */
  stats = {
    requests: 0,
    succeeded: 0,
    failed: 0,
    routes: { direct: 0, proxy: 0 },
    fallbacks: 0,
    retries: 0,
    proxyDetections: 0,
  }

  #proxyKey
  #proxyLabel
  /** Consecutive failures and cooldown per proxy endpoint label. */
  #proxyHealth = new Map()
  #bypass

  /**
   * @param options - the normalized config, an optional logger, and an optional detector.
   */
  constructor({ config, logger, detector }) {
    this.config = config
    this.logger = logger
    this.detector = detector ?? new ProxyDetector({ config, logger })
    this.#bypass = config.useEnvNoProxy ? environmentBypass() : { hosts: [], all: false }
    const defaultAccount = config.accounts.find(account => account.id === config.defaultAccountId) ?? config.accounts[0]
    if (defaultAccount !== undefined) {
      const proxy = proxyFromAccount(defaultAccount)
      this.#proxyKey = proxy.label
      this.#proxyLabel = proxy.label
    }
  }

  /**
   * Fetch one URL through the smart route.
   *
   * @param request - `{ url }` as supplied by the web seam.
   * @param signal - the caller's cancellation signal.
   * @returns `{ finalUrl, statusCode, body, truncated, route, proxyLabel, elapsedMs }`.
   */
  async fetch(request, signal) {
    if (signal?.aborted === true) throw new RelayError(ERROR_CODES.aborted, 'web fetch aborted')

    const startedAt = Date.now()
    const url = validateTargetUrl(request.url)
    const deadline = new Deadline(this.config.requestTimeoutMs, signal)
    this.stats.requests += 1

    let current = url
    let redirects = 0
    let retried = false

    try {
      for (;;) {
        const decision = await this.decide(current)
        let outcome
        try {
          outcome = await this.#openBest(current, decision, deadline.signal)
        } catch (error) {
          throw this.#classify(error, deadline, signal)
        }

        const response = outcome.response
        if (isRedirectStatus(response.statusCode)) {
          const location = response.headers.location
          response.destroy()
          if (redirects >= this.config.maxRedirects) {
            throw new RelayError(
              ERROR_CODES.redirectBlocked,
              `exceeded the maximum of ${this.config.maxRedirects} redirects`,
            )
          }
          if (location === undefined) {
            throw new RelayError(
              ERROR_CODES.providerError,
              `redirect response (HTTP ${response.statusCode}) without a Location header`,
            )
          }
          const next = validateTargetUrl(resolveRedirect(location, current).toString())
          assertRedirectAllowed(current, next)
          current = next
          redirects += 1
          continue
        }

        let decoded
        try {
          decoded = await readResponse(response, this.config)
        } catch (error) {
          if (this.#canRetry(error, retried, deadline, signal, decision, outcome)) {
            retried = true
            try {
              outcome = await this.#retryOnce(current, decision, deadline.signal, outcome.route)
              decoded = await readResponse(outcome.response, this.config)
            } catch (retryError) {
              throw this.#classify(retryError, deadline, signal)
            }
          } else {
            throw this.#classify(error, deadline, signal)
          }
        }

        const elapsedMs = Date.now() - startedAt
        this.#recordSuccess(decision.host, outcome, elapsedMs, decision.proxy?.label)
        return {
          finalUrl: current.toString(),
          statusCode: decoded.statusCode,
          body: decoded.body,
          truncated: decoded.truncated,
          route: outcome.route,
          proxyLabel: decision.proxy?.label,
          elapsedMs,
        }
      }
    } catch (error) {
      this.stats.failed += 1
      throw error
    } finally {
      deadline.dispose()
    }
  }

  /**
   * Download a URL as raw bytes through the same routing, without text
   * decoding or media-type checks. Used by `relayctl download` for binaries
   * such as release archives.
   *
   * @param urlString - the URL to download.
   * @param options - `signal`, `maxBytes` cap, and an optional progress callback.
   * @returns `{ finalUrl, statusCode, bytes, truncated, route, proxyLabel, elapsedMs }`.
   */
  async download(urlString, { signal, maxBytes, onProgress } = {}) {
    if (signal?.aborted === true) throw new RelayError(ERROR_CODES.aborted, 'download aborted')

    const startedAt = Date.now()
    const url = validateTargetUrl(urlString)
    const limit = maxBytes === undefined ? 50_000_000 : maxBytes
    const deadline = new Deadline(this.config.requestTimeoutMs, signal)
    this.stats.requests += 1

    let current = url
    let redirects = 0

    try {
      for (;;) {
        const decision = await this.decide(current)
        let outcome
        try {
          outcome = await this.#openBest(current, decision, deadline.signal)
        } catch (error) {
          throw this.#classify(error, deadline, signal)
        }

        const response = outcome.response
        if (isRedirectStatus(response.statusCode)) {
          const location = response.headers.location
          response.destroy()
          if (redirects >= this.config.maxRedirects) {
            throw new RelayError(ERROR_CODES.redirectBlocked, `exceeded the maximum of ${this.config.maxRedirects} redirects`)
          }
          if (location === undefined) {
            throw new RelayError(ERROR_CODES.providerError, `redirect response (HTTP ${response.statusCode}) without a Location header`)
          }
          const next = validateTargetUrl(resolveRedirect(location, current).toString())
          assertRedirectAllowed(current, next)
          current = next
          redirects += 1
          continue
        }

        let body
        try {
          body = await readBody(response, { maxResponseBytes: limit })
        } catch (error) {
          throw this.#classify(error, deadline, signal)
        }
        onProgress?.(body.bytes.length)
        const elapsedMs = Date.now() - startedAt
        this.#recordSuccess(decision.host, outcome, elapsedMs, decision.proxy?.label)
        return {
          finalUrl: current.toString(),
          statusCode: response.statusCode,
          bytes: body.bytes,
          truncated: body.truncatedByBytes,
          route: outcome.route,
          proxyLabel: decision.proxy?.label,
          elapsedMs,
        }
      }
    } catch (error) {
      this.stats.failed += 1
      throw error
    } finally {
      deadline.dispose()
    }
  }

  /**
   * Explain the route this egress would pick for a URL, without fetching it.
   *
   * @param urlString - the URL to explain.
   * @returns the decision, including the detected proxy source and the plan.
   */
  async explain(urlString) {
    const url = validateTargetUrl(urlString)
    const decision = await this.decide(url, { forceDetect: true })
    return {
      url: url.toString(),
      host: decision.host,
      staticRoute: decision.staticRoute,
      reason: decision.reason,
      mode: this.config.mode,
      plan: decision.plan,
      proxy: decision.proxy === null ? null : decision.proxy.label,
      proxySource: decision.proxySource,
      learned: decision.learned ?? null,
      proxyHealthy: this.#proxyHealthy(decision.proxy?.label),
    }
  }

  /** Live counters plus learned host routes. */
  status() {
    return {
      stats: { ...this.stats, routes: { ...this.stats.routes } },
      hosts: [...this.hosts.entries()].map(([host, entry]) => ({
        host,
        route: entry.route,
        expiresInMs: entry.expiresAt - Date.now(),
      })),
      proxy: this.#proxyKey === undefined ? null : this.#proxyKey,
      proxyHealthy: this.#proxyHealthy(),
    }
  }

  /** Whether the detected proxy is currently considered usable. */
  #proxyHealthy(label = this.#proxyKey) {
    return (this.#proxyHealth.get(label)?.unhealthyUntil ?? 0) <= Date.now()
  }

  /** Detect the proxy, tracking endpoint changes and health. */
  async #detect(force = false) {
    const result = await this.detector.detect({ force })
    const key = result.proxy === null ? 'none' : result.proxy.label
    if (this.#proxyKey !== undefined && this.#proxyKey !== key) {
      this.hosts.clear()
      this.logger?.info?.(`dsh-search-relay: proxy endpoint changed to ${key}; learned routes cleared`)
    }
    if (this.#proxyKey !== key) {
      this.stats.proxyDetections += 1
      if (result.proxy !== null) {
        this.logger?.info?.(`dsh-search-relay: using proxy ${result.proxy.label} (${result.source})`)
      }
    }
    this.#proxyKey = key
    this.#proxyLabel = result.proxy === null ? undefined : key
    return result
  }

  /**
   * Resolve the route plan for one hop.
   *
   * @param url - the hop URL.
   * @param options - `forceDetect` re-runs proxy discovery.
   * @returns the decision.
   */
  async decide(url, { forceDetect = false } = {}) {
    const host = bareHostname(url.hostname)
    const matched = findRule(host, this.config)
    if (matched !== undefined && matched.mode === 'fixed') {
      if (matched.exit === 'direct') {
        return {
          host,
          staticRoute: 'direct',
          reason: `fixed direct ${matched.domain}`,
          plan: { primary: 'direct', fallback: null, delayMs: 0 },
          proxy: null,
          proxySource: 'fixed direct',
          learned: null,
          fixed: true,
          ruleDomain: matched.domain,
        }
      }
      let proxy
      let proxySource
      if (matched.accountId !== null) {
        const account = this.config.accounts.find(candidate => candidate.id === matched.accountId)
        if (account === undefined) {
          throw new RelayError(ERROR_CODES.providerError, `fixed rule ${matched.domain} references a missing account`)
        }
        proxy = proxyFromAccount(account)
        proxySource = `fixed account ${account.name}`
      } else {
        const account = this.config.accounts.find(candidate => candidate.id === this.config.defaultAccountId) ?? this.config.accounts[0]
        if (account !== undefined) {
          proxy = proxyFromAccount(account)
          proxySource = `fixed default account ${account.name}`
        } else {
          const detected = await this.#detect(forceDetect)
          if (detected.proxy === null) {
            throw new RelayError(ERROR_CODES.providerError, `fixed proxy rule ${matched.domain} has no proxy endpoint`)
          }
          proxy = detected.proxy
          proxySource = `fixed proxy ${detected.source}`
        }
      }
      return {
        host,
        staticRoute: 'proxy',
        reason: `fixed proxy ${matched.domain}`,
        plan: { primary: 'proxy', fallback: null, delayMs: 0 },
        proxy,
        proxySource,
        learned: null,
        fixed: true,
        ruleDomain: matched.domain,
      }
    }

    const staticInfo = classifyHost(host, this.config, {
      bypass: this.#bypass.hosts,
      bypassAll: this.#bypass.all,
    })
    const mode = this.config.mode
    const proxyForced = mode === 'proxy' || mode === 'proxy-preferred'

    // A forced direct mode — or a private destination under any automatic mode —
    // never needs the proxy. An explicit proxy mode still honors its proxy.
    if (mode === 'direct' || (staticInfo.reason === 'private destination' && !proxyForced)) {
      return {
        host,
        staticRoute: staticInfo.route,
        reason: mode === 'direct' ? 'mode direct' : staticInfo.reason,
        plan: { primary: 'direct', fallback: null, delayMs: 0 },
        proxy: null,
        proxySource: 'none',
      }
    }

    // NO_PROXY is an explicit "do not proxy this host" instruction. In an
    // automatic mode it must not silently fall back to the proxy when direct is
    // slow; a forced proxy mode still wins because the user asked for it.
    if ((staticInfo.reason === 'NO_PROXY' || staticInfo.reason === 'NO_PROXY=*') && !proxyForced) {
      return {
        host,
        staticRoute: staticInfo.route,
        reason: staticInfo.reason,
        plan: { primary: 'direct', fallback: null, delayMs: 0 },
        proxy: null,
        proxySource: 'none',
      }
    }

    const defaultAccount = this.config.accounts.find(candidate => candidate.id === this.config.defaultAccountId) ?? this.config.accounts[0]
    const defaultDetection = async () => {
      if (defaultAccount !== undefined) return { proxy: proxyFromAccount(defaultAccount), source: `default account ${defaultAccount.name}` }
      return await this.#detect(forceDetect)
    }

    // A priority proxy rule may explicitly select an account. Its proxy
    // endpoint is still the decision's primary route; if fallback is allowed,
    // the plan below falls back to direct exactly like a default-account rule.
    const priorityRule = staticInfo.route === 'proxy' ? staticInfo.rule : undefined
    let detection
    if (priorityRule !== undefined && priorityRule.exit === 'proxy' && priorityRule.accountId !== null) {
      const account = this.config.accounts.find(candidate => candidate.id === priorityRule.accountId)
      detection = account === undefined
        ? { proxy: null, source: `missing account for ${priorityRule.domain}` }
        : { proxy: proxyFromAccount(account), source: `rule account ${account.name}` }
    } else {
      detection = await defaultDetection()
    }
    if (detection.proxy === null) {
      if (mode === 'proxy') {
        throw new RelayError(ERROR_CODES.providerError, 'mode is "proxy" but no proxy endpoint was detected')
      }
      return {
        host,
        staticRoute: staticInfo.route,
        reason: `${staticInfo.reason}; no proxy detected`,
        plan: { primary: 'direct', fallback: null, delayMs: 0 },
        proxy: null,
        proxySource: detection.source,
      }
    }

    let plan = planForRoute(staticInfo.route, this.config)
    let reason = staticInfo.reason

    // A host that failed on its preferred route last time starts on the route
    // that actually worked, until the memory entry expires.
    const learned = this.#learnedRoute(host)
    if (learned !== undefined && learned !== plan.primary) {
      plan = {
        primary: learned,
        fallback: learned === 'direct' ? 'proxy' : 'direct',
        delayMs: learned === 'direct' ? this.config.hedgeDelayMs : this.config.proxyFallbackDelayMs,
      }
      reason = `${reason}; learned ${learned}`
    }

    // While the proxy is marked down, do not make it the primary route. Do not
    // keep a `direct` fallback either: the redirect plan would be two identical
    // direct attempts.
    if (plan.primary === 'proxy' && !this.#proxyHealthy(detection.proxy.label)) {
      plan = { primary: 'direct', fallback: null, delayMs: this.config.directFallbackDelayMs }
      reason = `${reason}; proxy unhealthy`
    }

    if (mode === 'proxy') plan = { primary: 'proxy', fallback: null, delayMs: 0 }
    if (mode === 'proxy-preferred') plan = { primary: 'proxy', fallback: 'direct', delayMs: this.config.proxyFallbackDelayMs }
    if (mode === 'direct-preferred') plan = { primary: 'direct', fallback: 'proxy', delayMs: this.config.hedgeDelayMs }

    return {
      host,
      staticRoute: staticInfo.route,
      reason,
      plan,
      proxy: detection.proxy,
      proxySource: detection.source,
      learned: learned ?? null,
    }
  }

  /** Fresh learned route for a host, or undefined. */
  #learnedRoute(host) {
    if (this.config.learnMs <= 0) return undefined
    const entry = this.hosts.get(host)
    if (entry === undefined) return undefined
    if (entry.expiresAt <= Date.now()) {
      this.hosts.delete(host)
      return undefined
    }
    return entry.route
  }

  /**
   * Start the plan's routes, with the fallback delayed by the plan's delay, and
   * settle on the first response. Losing attempts are aborted.
   */
  async #openBest(url, decision, signal) {
    const { primary, fallback, delayMs } = decision.plan
    const attempt = (route, attemptSignal) => this.#attempt(url, route, decision.proxy, attemptSignal)

    if (fallback === null) {
      const response = await attempt(primary, signal)
      return { response, route: primary, fallbackUsed: false }
    }

    const attempts = []
    let fallbackStarted = false
    let timer
    let settled = false

    return await new Promise((resolve, reject) => {
      const launch = (route) => {
        const controller = new AbortController()
        const entry = { route, controller, error: undefined }
        entry.promise = attempt(route, combineSignals(signal, controller.signal))
        attempts.push(entry)
        entry.promise.then(
          (response) => {
            if (settled) {
              response.destroy()
              return
            }
            settled = true
            clearTimeout(timer)
            for (const other of attempts) if (other !== entry) other.controller.abort()
            resolve({ response, route, fallbackUsed: route !== primary })
          },
          (error) => {
            if (settled) return
            entry.error = error
            if (route === 'proxy' && error?.proxyUnreachable === true) this.#recordProxyFailure(decision.proxy?.label)
            const primaryAttempt = attempts[0]
            const fallbackAttempt = attempts[1]
            if (route === primary && !fallbackStarted) {
              clearTimeout(timer)
              fallbackStarted = true
              launch(fallback)
              return
            }
            if (primaryAttempt?.error !== undefined && fallbackAttempt?.error !== undefined) {
              settled = true
              clearTimeout(timer)
              reject(this.#aggregate(attempts, decision.proxy?.label))
            }
          },
        )
      }

      timer = setTimeout(() => {
        if (settled || fallbackStarted) return
        fallbackStarted = true
        launch(fallback)
      }, Math.max(0, delayMs))

      launch(primary)
    })
  }

  /** Whether a failed body read may be retried on the other route. */
  #canRetry(error, retried, deadline, signal, decision, outcome) {
    if (retried) return false
    if (decision?.fixed === true) return false
    // A single-route plan (forced proxy/direct, fixed rules or NO_PROXY) has
    // no alternate route. Never silently turn an empty proxy response into a
    // direct connection.
    if (decision?.plan?.fallback === null || decision?.plan?.fallback === undefined) return false
    if (outcome?.route !== decision.plan.primary && outcome?.route !== decision.plan.fallback) return false
    const alternate = outcome.route === 'direct' ? 'proxy' : 'direct'
    if (alternate !== decision.plan.primary && alternate !== decision.plan.fallback) return false
    if (alternate === 'proxy' && decision.proxy === null) return false
    if (signal?.aborted === true || deadline.signal.aborted) return false
    if (error?.retryable !== true) return false
    return (error.receivedBytes ?? 0) === 0
  }

  /** Retry a failed body read once through the plan's other route. */
  async #retryOnce(url, decision, signal, failedRoute) {
    const alternate = failedRoute === 'direct' ? 'proxy' : 'direct'
    if ((alternate !== decision.plan.primary && alternate !== decision.plan.fallback) || (alternate === 'proxy' && decision.proxy === null)) {
      throw new RelayError(ERROR_CODES.providerError, 'web fetch failed before any content; no alternate route is available')
    }
    this.stats.retries += 1
    this.logger?.info?.(`dsh-search-relay: retrying ${bareHostname(url.hostname)} via ${alternate} after an empty response`)
    const response = await this.#attempt(url, alternate, decision.proxy, signal)
    if (isRedirectStatus(response.statusCode)) {
      response.destroy()
      throw new RelayError(ERROR_CODES.providerError, 'the retry route answered with a redirect; retry the fetch as a new call')
    }
    return { response, route: alternate, fallbackUsed: alternate !== decision.plan.primary }
  }

  /** One route attempt. */
  async #attempt(url, route, proxy, signal) {
    if (route === 'direct') return await openDirect(url, { userAgent: this.config.userAgent, signal })
    if (proxy === null) throw new RelayError(ERROR_CODES.providerError, 'no proxy endpoint is available')
    return await openViaProxy(url, proxy, { userAgent: this.config.userAgent, signal })
  }

  /** Aggregate two failed attempts into one model-readable error. */
  #aggregate(attempts, proxyLabel) {
    const details = attempts
      .map(entry => `${entry.route}${entry.route === 'proxy' && proxyLabel !== undefined ? `(${proxyLabel})` : ''}: ${errorMessage(entry.error)}`)
      .join('; ')
    const error = new RelayError(ERROR_CODES.providerError, `web fetch failed (${details})`)
    this.logger?.warn?.(`dsh-search-relay: ${error.message}`)
    return error
  }

  /** Track consecutive proxy failures and mark a dead endpoint unhealthy. */
  #recordProxyFailure(label) {
    const key = label ?? this.#proxyLabel ?? this.#proxyKey
    if (key === undefined) return
    const health = this.#proxyHealth.get(key) ?? { failures: 0, unhealthyUntil: 0 }
    health.failures += 1
    if (health.failures < PROXY_UNHEALTHY_THRESHOLD || health.unhealthyUntil > Date.now()) {
      this.#proxyHealth.set(key, health)
      return
    }
    health.unhealthyUntil = Date.now() + PROXY_UNHEALTHY_MS
    this.#proxyHealth.set(key, health)
    this.detector.invalidate()
    this.logger?.warn?.(`dsh-search-relay: proxy ${key} looks down after ${health.failures} failures; skipping it for ${Math.round(PROXY_UNHEALTHY_MS / 1000)}s`)
  }

  /** Record a successful hop: learn from fallbacks, refresh a lesson that still holds. */
  #recordSuccess(host, outcome, elapsedMs, proxyLabel) {
    this.stats.succeeded += 1
    this.stats.routes[outcome.route] += 1
    if (outcome.route === 'proxy') {
      const used = proxyLabel ?? this.#proxyLabel ?? this.#proxyKey
      if (used !== undefined) this.#proxyHealth.delete(used)
    }
    const learned = this.hosts.get(host)
    if (outcome.fallbackUsed) {
      this.stats.fallbacks += 1
      if (this.config.learnMs > 0) {
        this.hosts.set(host, { route: outcome.route, expiresAt: Date.now() + this.config.learnMs })
      }
    } else if (learned !== undefined && learned.route === outcome.route && this.config.learnMs > 0) {
      // The learned route won as the primary route: keep the lesson fresh.
      this.hosts.set(host, { route: outcome.route, expiresAt: Date.now() + this.config.learnMs })
    } else {
      this.hosts.delete(host)
    }
    if (this.config.logDecisions) {
      const where = outcome.route === 'proxy' ? `proxy ${proxyLabel ?? this.#proxyKey ?? ''}` : 'direct'
      this.logger?.debug?.(`dsh-search-relay: ${host} via ${where}${outcome.fallbackUsed ? ' (fallback)' : ''} in ${elapsedMs}ms`)
      if (outcome.fallbackUsed) {
        this.logger?.info?.(`dsh-search-relay: ${host} switched to ${outcome.route} in ${elapsedMs}ms`)
      }
    }
  }

  /** Map a thrown value to the seam's error vocabulary. */
  #classify(error, deadline, externalSignal) {
    if (externalSignal?.aborted === true) return new RelayError(ERROR_CODES.aborted, 'web fetch aborted', { cause: error })
    if (deadline.timedOut) return new RelayError(ERROR_CODES.timeout, 'web fetch timed out', { cause: error })
    if (error instanceof RelayError) return error
    if (isAbortLike(error)) return new RelayError(ERROR_CODES.aborted, 'web fetch aborted', { cause: error })
    return new RelayError(ERROR_CODES.providerError, `web fetch failed: ${errorMessage(error)}`, { cause: error })
  }
}

/**
 * Build the plugin's egress engine.
 *
 * @param options - `{ config, logger }`.
 * @returns a {@link SmartEgress}.
 */
export function createEgress({ config, logger }) {
  return new SmartEgress({ config, logger })
}
