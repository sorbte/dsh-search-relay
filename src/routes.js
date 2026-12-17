/**
 * Host classification: which egress route a URL should prefer.
 *
 * The decision is static and cheap (no DNS, no sockets). It combines:
 * private/loopback detection, per-host overrides, the built-in China-egress
 * host lists, a `NO_PROXY` bypass list, and the configured strategy for hosts
 * that match nothing.
 *
 * @module dsh-search-relay/routes
 */

import net from 'node:net'
import { DEFAULT_DIRECT_FIRST_HOSTS, DEFAULT_PROXY_FIRST_HOSTS } from './config.js'

/** Strip brackets and trailing root dots, and lowercase a hostname. */
export function bareHostname(hostname) {
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/u, '')
}

/** Normalize a user-supplied host pattern: lower case, no leading or trailing dot, no port. */
export function normalizePattern(pattern) {
  return String(pattern).trim().toLowerCase().replace(/^(\*?\.)/, '').replace(/\.+$/u, '').replace(/:\d+$/, '')
}

/**
 * Whether a hostname matches a pattern at a dot boundary.
 *
 * @param hostname - a bare lower-cased hostname.
 * @param pattern - a bare lower-cased domain suffix.
 * @returns true for the host itself and any subdomain.
 */
export function matchesHost(hostname, pattern) {
  return hostname === pattern || hostname.endsWith(`.${pattern}`)
}

/**
 * Longest matching host from a list, so `api.github.com` can override `github.com`.
 *
 * @param hostname - a bare lower-cased hostname.
 * @param entries - host patterns.
 * @returns the matching pattern, or undefined.
 */
export function matchLongest(hostname, entries) {
  let best
  for (const pattern of entries) {
    if (matchesHost(hostname, pattern) && (best === undefined || pattern.length > best.length)) best = pattern
  }
  return best
}

/**
 * Find the user rule with the longest matching domain suffix.
 *
 * @param hostname - a hostname from a parsed URL.
 * @param config - a normalized relay config carrying unified `rules`.
 * @returns the matching rule, or undefined.
 */
export function findRule(hostname, config) {
  const host = bareHostname(hostname)
  let best
  for (const rule of config.rules ?? []) {
    if (matchesHost(host, rule.domain) && (best === undefined || rule.domain.length > best.domain.length)) {
      best = rule
    }
  }
  return best
}

/** Parse a dotted-quad IPv4 literal, or return undefined. */
function ipv4Parts(hostname) {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname)
  if (match === null) return undefined
  const parts = match.slice(1).map(Number)
  return parts.every(part => part <= 255) ? parts : undefined
}

/** Whether a parsed IPv4 address belongs to a private, loopback, or reserved range. */
function isPrivateIpv4(parts) {
  const [a, b] = parts
  return a === 0
    || a === 10
    || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127)
}

/** Extract the embedded IPv4 address from an IPv4-mapped IPv6 literal. */
function mappedIpv4(host) {
  if (!host.startsWith('::ffff:')) return undefined
  const tail = host.slice('::ffff:'.length)
  if (tail.includes('.')) return ipv4Parts(tail)
  const parts = host.split(':')
  const high = Number.parseInt(parts[parts.length - 2] ?? '', 16)
  const low = Number.parseInt(parts[parts.length - 1] ?? '', 16)
  if (!Number.isInteger(high) || !Number.isInteger(low)) return undefined
  return [high >>> 8, high & 0xff, low >>> 8, low & 0xff]
}

/** Whether an IPv6 literal is loopback, unspecified, ULA, link-local, or mapped to a private IPv4. */
function isPrivateIpv6(host) {
  if (host === '::' || host === '::1') return true
  const mapped = mappedIpv4(host)
  if (mapped !== undefined) return isPrivateIpv4(mapped)
  const firstHextet = Number.parseInt(host.split(':')[0] ?? '', 16)
  if (!Number.isInteger(firstHextet)) return false
  if (firstHextet >= 0xfc00 && firstHextet <= 0xfdff) return true
  if (firstHextet >= 0xfe80 && firstHextet <= 0xfebf) return true
  return false
}

/**
 * Whether a host is local or private. Such a destination is always fetched
 * directly: a proxy cannot usefully reach the machine or the intranet.
 *
 * @param hostname - a hostname from a parsed URL.
 * @returns true for loopback, private, link-local, and `.local` names.
 */
export function isPrivateHost(hostname) {
  const host = bareHostname(hostname)
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  // Include the bare suffixes: a suffix rule such as `local` would otherwise
  // be accepted as a proxy rule and match private `*.local` children.
  if (['local', 'internal', 'lan', 'intranet'].includes(host)) return true
  if (host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.lan')) return true

  const v4 = ipv4Parts(host)
  if (v4 !== undefined) return isPrivateIpv4(v4)

  // Only a real IPv6 literal is inspected: a domain such as `fcc.gov` must not
  // be mistaken for the `fc00::/7` range by a prefix test.
  if (net.isIP(host) === 6) return isPrivateIpv6(host)
  return false
}

/**
 * Parse a `NO_PROXY`-style list into bare host patterns. CIDR entries are
 * ignored (they cannot be matched as suffixes), matching DSH's own bypass rules.
 *
 * @param value - a comma- or whitespace-separated list.
 * @returns host patterns; `*` is reported as a wildcard flag.
 */
export function parseBypassList(value) {
  const hosts = []
  let all = false
  if (typeof value !== 'string') return { hosts, all }
  for (const rawEntry of value.split(/[\s,]+/u)) {
    const entry = rawEntry.trim()
    if (entry.length === 0) continue
    if (entry === '*') {
      all = true
      continue
    }
    if (entry.includes('/')) continue
    hosts.push(normalizePattern(entry))
  }
  return { hosts, all }
}

/**
 * Decide the static route for a host.
 *
 * Precedence: an explicit per-host override, then a `NO_PROXY` bypass, then a
 * private destination, then the proxy-first list, then the direct-first list,
 * then the configured strategy. An override is the user's explicit instruction
 * and therefore wins over every built-in rule.
 *
 * @param hostname - a hostname from a parsed URL.
 * @param config - a normalized relay config.
 * @param options - optional extra proxy-first/direct-first hosts and bypass list.
 * @returns `{ route, reason }` where route is `direct`, `proxy`, or `hedge`.
 */
export function classifyHost(hostname, config, options = {}) {
  const host = bareHostname(hostname)

  const rule = findRule(host, config)
  if (rule?.mode === 'fixed') {
    return { route: rule.exit, reason: `fixed ${rule.exit} ${rule.domain}`, rule }
  }

  const overrideEntries = Object.keys(config.overrides)
  if (overrideEntries.length > 0) {
    const match = matchLongest(host, overrideEntries)
    if (match !== undefined) return { route: config.overrides[match], reason: `override ${match}` }
  }

  if (options.bypassAll === true) return { route: 'direct', reason: 'NO_PROXY=*' }
  const bypass = options.bypass ?? []
  if (bypass.length > 0 && matchLongest(host, bypass) !== undefined) {
    return { route: 'direct', reason: 'NO_PROXY' }
  }

  if (isPrivateHost(host)) return { route: 'direct', reason: 'private destination' }

  // Priority rules and built-in defaults compete by longest suffix. A user
  // rule wins a same-domain tie so either exit direction can override a
  // built-in default; legacy/option lists retain proxy-before-direct order.
  let best
  const consider = (pattern, route, rank, ruleEntry) => {
    if (!matchesHost(host, pattern)) return
    if (best === undefined || pattern.length > best.pattern.length
      || (pattern.length === best.pattern.length && rank > best.rank)) {
      best = { pattern, route, rank, rule: ruleEntry }
    }
  }
  for (const entry of config.rules ?? []) {
    if (entry.mode === 'priority') consider(entry.domain, entry.exit, 3, entry)
  }
  for (const pattern of options.proxyFirstHosts ?? []) consider(pattern, 'proxy', 2)
  for (const pattern of options.directFirstHosts ?? []) consider(pattern, 'direct', 2)
  for (const pattern of options.defaultProxyFirst ?? DEFAULT_PROXY_FIRST_HOSTS) consider(pattern, 'proxy', 1)
  for (const pattern of options.defaultDirectFirst ?? DEFAULT_DIRECT_FIRST_HOSTS) consider(pattern, 'direct', 1)
  if (best !== undefined) {
    return {
      route: best.route,
      reason: `${best.route}-first ${best.pattern}`,
      ...(best.rule === undefined ? {} : { rule: best.rule }),
    }
  }

  const strategy = options.strategy ?? config.strategy
  if (strategy === 'proxy-first') return { route: 'proxy', reason: 'strategy proxy-first' }
  if (strategy === 'direct-first') return { route: 'direct', reason: 'strategy direct-first' }
  return { route: 'hedge', reason: 'unknown host' }
}

/**
 * Sort an ordered route plan into a primary route and an optional fallback.
 *
 * @param route - `direct`, `proxy`, or `hedge`.
 * @param config - a normalized relay config.
 * @returns `{ primary, fallback, delayMs }`; `fallback` is null when routing is forced.
 */
export function planForRoute(route, config) {
  if (config.mode === 'direct') return { primary: 'direct', fallback: null, delayMs: 0 }
  if (config.mode === 'proxy') return { primary: 'proxy', fallback: null, delayMs: 0 }
  if (config.mode === 'proxy-preferred') {
    return { primary: 'proxy', fallback: 'direct', delayMs: config.proxyFallbackDelayMs }
  }
  if (config.mode === 'direct-preferred') {
    return { primary: 'direct', fallback: 'proxy', delayMs: config.hedgeDelayMs }
  }
  if (route === 'direct') {
    return { primary: 'direct', fallback: 'proxy', delayMs: config.directFallbackDelayMs }
  }
  if (route === 'proxy') {
    return { primary: 'proxy', fallback: 'direct', delayMs: config.proxyFallbackDelayMs }
  }
  return { primary: 'direct', fallback: 'proxy', delayMs: config.hedgeDelayMs }
}
