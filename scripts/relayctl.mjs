#!/usr/bin/env node
/**
 * relayctl — inspect and exercise the search relay outside DeepSeek Harness.
 *
 * Usage:
 *   node scripts/relayctl.mjs status
 *   node scripts/relayctl.mjs probe
 *   node scripts/relayctl.mjs route https://github.com/owner/repo
 *   node scripts/relayctl.mjs fetch https://raw.githubusercontent.com/... [--json]
 *   node scripts/relayctl.mjs download https://github.com/.../gost.tar.gz ./gost.tar.gz [--max-bytes N] [--json]
 *   node scripts/relayctl.mjs proxy [--port 0]     # run the loopback smart proxy (stays in foreground)
 *
 * Options:
 *   --config <file>   JSON file merged over the default config
 *   --proxy <url>     add an explicit proxy endpoint (repeatable)
 *   --mode <mode>     auto | direct | proxy | proxy-preferred | direct-preferred
 *   --timeout <ms>    override requestTimeoutMs
 *   --max-bytes <n>   download cap in bytes (default 50 MB)
 *   --verbose         print routing decisions while fetching
 */

import { readFile, writeFile } from 'node:fs/promises'
import net from 'node:net'
import {
  DEFAULT_CONFIG,
  DEFAULT_DIRECT_FIRST_HOSTS,
  DEFAULT_PROXY_FIRST_HOSTS,
  VERSION,
  normalizeConfig,
} from '../src/config.js'
import { SmartEgress } from '../src/egress.js'
import { LocalProxy } from '../src/local-proxy.js'
import { parseProxyEndpoint } from '../src/proxy-detect.js'
import { proxyFromAccount } from '../src/accounts.js'

/** Whether a proxy endpoint accepts a TCP connection. */
function probeTcp(host, port, timeoutMs = 800) {
  return new Promise((resolve) => {
    let settled = false
    const socket = net.connect({ host, port })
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

/** Show a configured proxy without its credentials. */
function maskProxy(entry) {
  const parsed = parseProxyEndpoint(entry)
  return parsed.proxy === undefined ? '(invalid)' : parsed.proxy.label
}

/** Parse CLI flags into a plain map plus repeatable proxy values. */
function parseFlags(tokens) {
  const flags = { proxies: [] }
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (!token.startsWith('--')) continue
    const name = token.slice(2)
    if (name === 'json' || name === 'verbose') {
      flags[name] = true
      continue
    }
    const value = tokens[index + 1]
    if (value === undefined) throw new Error(`option --${name} needs a value`)
    index += 1
    if (name === 'proxy') flags.proxies.push(value)
    else flags[name] = value
  }
  return flags
}

/** Parse a positive integer flag, rejecting NaN/negative/fractional values. */
function integerFlag(value, name, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < min || number > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `an integer >= ${min}` : `an integer between ${min} and ${max}`
    throw new Error(`--${name} must be ${range}`)
  }
  return number
}

/** Build a normalized config from defaults, an optional JSON file, and flags. */
async function buildConfig(flags) {
  let fileConfig = {}
  if (flags.config !== undefined) {
    fileConfig = JSON.parse(await readFile(flags.config, 'utf8'))
  }
  const merged = {
    ...DEFAULT_CONFIG,
    ...fileConfig,
    ...flags.proxies.length > 0 ? { proxies: flags.proxies } : {},
    ...flags.mode === undefined ? {} : { mode: flags.mode },
    ...flags.timeout === undefined ? {} : { requestTimeoutMs: integerFlag(flags.timeout, 'timeout') },
  }
  return normalizeConfig(merged)
}

/** Console-backed logger. */
function makeLogger(verbose) {
  return {
    debug: message => { if (verbose) console.log(message) },
    info: message => console.log(message),
    warn: message => console.warn(message),
  }
}

/** Print a human-readable route explanation. */
function printRoute(explanation) {
  console.log(`url        ${explanation.url}`)
  console.log(`host       ${explanation.host}`)
  console.log(`mode       ${explanation.mode}`)
  console.log(`static     ${explanation.staticRoute} (${explanation.reason})`)
  console.log(`plan       primary=${explanation.plan.primary} fallback=${explanation.plan.fallback ?? 'none'} delay=${explanation.plan.delayMs}ms`)
  console.log(`proxy      ${explanation.proxy ?? 'none detected'}${explanation.proxySource === 'none' ? '' : ` (${explanation.proxySource})`}`)
  console.log(`learned    ${explanation.learned ?? 'none'}`)
  console.log(`healthy    ${explanation.proxyHealthy}`)
}

/** Run one CLI command. */
async function main() {
  const argv = process.argv.slice(2)
  const command = argv[0] ?? 'status'
  const flags = parseFlags(argv.slice(1))
  const { config, warnings } = await buildConfig(flags)
  for (const warning of warnings) console.warn(`config: ${warning}`)

  const relay = new SmartEgress({ config, logger: makeLogger(flags.verbose === true) })

  if (command === 'status' || command === 'probe') {
    const defaultAccount = config.accounts.find(account => account.id === config.defaultAccountId) ?? config.accounts[0]
    const detection = defaultAccount === undefined
      ? await relay.detector.detect({ force: true })
      : { proxy: proxyFromAccount(defaultAccount), source: `default account ${defaultAccount.name}` }
    const reachable = detection.proxy === null
      ? null
      : await probeTcp(detection.proxy.hostname, detection.proxy.port)
    const report = {
      version: VERSION,
      mode: config.mode,
      explicitProxies: config.proxies.map(maskProxy),
      detectedProxy: detection.proxy === null ? null : detection.proxy.label,
      detectedSource: detection.source,
      proxyReachable: reachable,
      proxyCredentials: config.proxyUsername.length > 0
        ? 'config'
        : detection.proxy?.auth === undefined ? 'none' : 'url',
      proxyFirstHosts: config.rules.filter(rule => rule.exit === 'proxy' && rule.mode === 'priority').length + DEFAULT_PROXY_FIRST_HOSTS.length,
      directFirstHosts: config.rules.filter(rule => rule.exit === 'direct' && rule.mode === 'priority').length + DEFAULT_DIRECT_FIRST_HOSTS.length,
      rules: config.rules.length,
      learning: config.learnMs > 0,
    }
    if (flags.json === true) console.log(JSON.stringify(report, null, 2))
    else {
      console.log(`dsh-search-relay ${report.version}`)
      console.log(`mode              ${report.mode}`)
      console.log(`explicit proxies  ${report.explicitProxies.length === 0 ? 'none' : report.explicitProxies.join(', ')}`)
      console.log(`detected proxy    ${report.detectedProxy ?? 'none (direct only)'}`)
      console.log(`detection source  ${report.detectedSource}`)
      console.log(`proxy reachable   ${reachable === null ? '-' : reachable ? 'yes' : 'no (would fall back to direct)'}`)
      console.log(`proxy auth        ${report.proxyCredentials}`)
      console.log(`host lists        ${report.proxyFirstHosts} proxy-first, ${report.directFirstHosts} direct-first`)
      console.log(`host memory       ${report.learning ? 'on' : 'off'}`)
    }
    return
  }

  if (command === 'route') {
    const url = argv[1]
    if (url === undefined) throw new Error('route needs a URL')
    const explanation = await relay.explain(url)
    if (flags.json === true) console.log(JSON.stringify(explanation, null, 2))
    else printRoute(explanation)
    return
  }

  if (command === 'fetch') {
    const url = argv[1]
    if (url === undefined) throw new Error('fetch needs a URL')
    const startedAt = Date.now()
    const result = await relay.fetch({ url })
    const elapsed = Date.now() - startedAt
    if (flags.json === true) {
      console.log(JSON.stringify({
        url: result.finalUrl,
        statusCode: result.statusCode,
        route: result.route,
        proxy: result.proxyLabel ?? null,
        bytes: Buffer.byteLength(result.body.content, 'utf8'),
        truncated: result.truncated,
        elapsedMs: elapsed,
        kind: result.body.kind,
      }, null, 2))
    } else {
      console.log(`Fetched ${result.finalUrl} (HTTP ${result.statusCode})`)
      console.log(`route=${result.route}${result.proxyLabel === undefined ? '' : ` proxy=${result.proxyLabel}`} elapsed=${elapsed}ms truncated=${result.truncated}`)
      const preview = result.body.content.replace(/\s+/gu, ' ').trim().slice(0, 300)
      console.log(`body(${result.body.kind}): ${preview}${result.body.content.length > 300 ? '…' : ''}`)
    }
    return
  }

  if (command === 'download') {
    const url = argv[1]
    const output = argv[2]
    if (url === undefined || output === undefined) throw new Error('download needs a URL and an output file path')
    const maxBytes = flags['max-bytes'] === undefined ? undefined : integerFlag(flags['max-bytes'], 'max-bytes')
    const result = await relay.download(url, { maxBytes })
    if (result.statusCode < 200 || result.statusCode >= 300) {
      throw new Error(`HTTP ${result.statusCode} from ${result.finalUrl}; nothing written`)
    }
    await writeFile(output, result.bytes)
    if (flags.json === true) {
      console.log(JSON.stringify({
        url: result.finalUrl,
        statusCode: result.statusCode,
        route: result.route,
        proxy: result.proxyLabel ?? null,
        bytes: result.bytes.length,
        truncated: result.truncated,
        elapsedMs: result.elapsedMs,
        output,
      }, null, 2))
    } else {
      console.log(`Downloaded ${result.finalUrl} (HTTP ${result.statusCode})`)
      console.log(`route=${result.route}${result.proxyLabel === undefined ? '' : ` proxy=${result.proxyLabel}`} bytes=${result.bytes.length}${result.truncated ? ' (truncated by --max-bytes)' : ''} elapsed=${result.elapsedMs}ms`)
      console.log(`saved to ${output}`)
    }
    return
  }

  if (command === 'proxy') {
    const port = flags.port === undefined
      ? config.localProxyPort
      : integerFlag(flags.port, 'port', { min: 0, max: 65_535 })
    const proxy = new LocalProxy({
      egress: relay,
      config: { ...config, localProxyPort: port, localProxyHost: '127.0.0.1' },
      logger: makeLogger(flags.verbose === true),
    })
    const url = await proxy.start()
    console.log(`loopback proxy listening at ${url}`)
    console.log('use it with: HTTPS_PROXY=<url> HTTP_PROXY=<url> <command>   (Ctrl+C to stop)')
    const shutdown = () => {
      void proxy.stop().then(() => process.exit(0))
    }
    process.once('SIGINT', shutdown)
    process.once('SIGTERM', shutdown)
    await new Promise(() => {})
    return
  }

  throw new Error(`unknown command "${command}" (expected status, probe, route, fetch, download, or proxy)`)
}

main().catch((error) => {
  console.error(`relayctl: ${error.code === undefined ? '' : `${error.code} `}${error.message}`)
  process.exitCode = 1
})
