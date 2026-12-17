/**
 * Configuration for the `dsh-search-relay` fetch provider.
 *
 * The plugin's row config is a plain object (the plugin exports no schemastery
 * `Config`), so this module owns defaults and validation. `normalizeConfig()`
 * never throws: a bad value falls back to its default and reports a warning, so
 * a typo can never take the model-facing `web_fetch` tool down with it.
 *
 * @module dsh-search-relay/config
 */

/** Registry id this plugin registers its fetch provider under. */
export const PROVIDER_ID = 'relay'

/** Plugin version, mirrored from package.json for the User-Agent. */
export const VERSION = '0.2.1'

/**
 * Hosts that are slow or unreachable from mainland China without a proxy.
 * These get the proxy as their preferred route and fall back to direct when the
 * proxy is down. Matching is by domain suffix at a dot boundary.
 */
export const DEFAULT_PROXY_FIRST_HOSTS = Object.freeze([
  // Source hosting / developer platforms
  'github.com',
  'githubusercontent.com',
  'githubassets.com',
  'github.io',
  'githubstatus.com',
  'gitlab.com',
  'bitbucket.org',
  'codeberg.org',
  'sourceforge.net',
  // Google
  'google.com',
  'googleapis.com',
  'gstatic.com',
  'googleusercontent.com',
  'googlesource.com',
  'googlevideo.com',
  'google-analytics.com',
  'googletagmanager.com',
  'youtube.com',
  'ytimg.com',
  'ggpht.com',
  'blogspot.com',
  // Social / communities
  'x.com',
  'twitter.com',
  'twimg.com',
  't.co',
  'telegram.org',
  't.me',
  'telegram.me',
  'discord.com',
  'discordapp.com',
  'discord.gg',
  'reddit.com',
  'redd.it',
  'medium.com',
  'substack.com',
  'quora.com',
  'news.ycombinator.com',
  // Reference / Q&A
  'wikipedia.org',
  'wikimedia.org',
  'wiktionary.org',
  'stackoverflow.com',
  'stackexchange.com',
  'serverfault.com',
  'superuser.com',
  'askubuntu.com',
  // Package registries and runtimes
  'npmjs.com',
  'npmjs.org',
  'nodejs.org',
  'yarnpkg.com',
  'pnpm.io',
  'unpkg.com',
  'esm.sh',
  'pypi.org',
  'pythonhosted.org',
  'python.org',
  'huggingface.co',
  'hf.co',
  'kaggle.com',
  'docker.com',
  'docker.io',
  'ghcr.io',
  'quay.io',
  'gcr.io',
  'kubernetes.io',
  'rust-lang.org',
  'crates.io',
  'docs.rs',
  'go.dev',
  'golang.org',
  'deno.land',
  'bun.sh',
  // Web platform / vendors
  'developer.mozilla.org',
  'mozilla.org',
  'w3.org',
  'whatwg.org',
  'tc39.es',
  'web.dev',
  'jetbrains.com',
  'gradle.org',
  'maven.apache.org',
  'repo1.maven.org',
  'spring.io',
  'kotlinlang.org',
  'scala-lang.org',
  'openai.com',
  'anthropic.com',
  'claude.ai',
  'chatgpt.com',
  // Cloud / hosting
  'vercel.com',
  'netlify.com',
  'heroku.com',
  'render.com',
  'fly.io',
  'railway.app',
  'cloudflare.com',
  'workers.dev',
  'aws.amazon.com',
  'cloud.google.com',
  'azure.microsoft.com',
  'learn.microsoft.com',
  // News / publishing
  'techcrunch.com',
  'theverge.com',
  'arstechnica.com',
  'wired.com',
  'bbc.com',
  'reuters.com',
  'nytimes.com',
  'theguardian.com',
  'bloomberg.com',
  'archive.org',
  // Papers
  'arxiv.org',
  'nature.com',
  'science.org',
  'sciencedirect.com',
  'springer.com',
  'ieee.org',
  'acm.org',
  'jstor.org',
  // Learning / playgrounds
  'dev.to',
  'hashnode.com',
  'freecodecamp.org',
  'leetcode.com',
  'codesandbox.io',
  'replit.com',
  'stackblitz.com',
  'figma.com',
  'notion.so',
  'notion.site',
  'slack.com',
  'zoom.us',
])

/**
 * Hosts that are fast and stable from mainland China. They get the direct route
 * first and only fall back to the proxy when a direct attempt fails.
 */
export const DEFAULT_DIRECT_FIRST_HOSTS = Object.freeze([
  'baidu.com',
  'bdstatic.com',
  'bdimg.com',
  'bilibili.com',
  'hdslb.com',
  'biliapi.net',
  'biliapi.com',
  'zhihu.com',
  'zhimg.com',
  'csdn.net',
  'juejin.cn',
  '51cto.com',
  'cnblogs.com',
  'oschina.net',
  'gitee.com',
  'segmentfault.com',
  'v2ex.com',
  'taobao.com',
  'tmall.com',
  'alicdn.com',
  'alipay.com',
  'aliyun.com',
  'aliyuncs.com',
  'tencent.com',
  'qq.com',
  'weixin.qq.com',
  'gtimg.com',
  'qlogo.cn',
  'myqcloud.com',
  'tencentcloud.com',
  '163.com',
  '126.net',
  'netease.com',
  'sina.com.cn',
  'weibo.com',
  'weibo.cn',
  'sinaimg.cn',
  'jd.com',
  '360buyimg.com',
  'xiaohongshu.com',
  'xhscdn.com',
  'douban.com',
  'doubanio.com',
  'toutiao.com',
  'byteimg.com',
  'bytedance.com',
  'volcengine.com',
  'deepseek.com',
  'deepseek.ai',
  'sspai.com',
  'ithome.com',
  'ifanr.com',
  '36kr.com',
  'huxiu.com',
  'geekpark.net',
  'cnbeta.com',
  'runoob.com',
  'liaoxuefeng.com',
  'ruanyifeng.com',
  'yuque.com',
  'feishu.cn',
  'larksuite.com',
  'dingtalk.com',
  'mi.com',
  'xiaomi.com',
  'huawei.com',
  'oppo.com',
  'vivo.com',
  'honor.com',
])

/** Well-known loopback ports of local proxy clients (HTTP/mixed listeners). */
const DEFAULT_PROBE_PORTS = Object.freeze([7890, 7897, 7891, 10809, 8080, 3128, 8888, 8889, 20171, 2080])

/** Hosts the built-in loopback proxy may bind to. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost'])

/** Outcome modes for a fetch. */
const MODES = new Set(['auto', 'direct', 'proxy', 'proxy-preferred', 'direct-preferred'])
/** Strategies for hosts that match neither list. */
const STRATEGIES = new Set(['hedge', 'direct-first', 'proxy-first'])
/** Per-host override values accepted in `overrides`. */
const OVERRIDE_MODES = new Set(['direct', 'proxy', 'hedge'])
/** Account ids are stable references from fixed rules. */
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/u
/** Provenance sources recorded for per-domain rules. */
const RULE_SOURCES = new Set(['legacy', 'user', 'agent', 'import'])
/** The two possible last modifiers. */
const RULE_ACTORS = new Set(['user', 'agent'])

/** Defaults for every accepted field. */
export const DEFAULT_CONFIG = Object.freeze({
  /** `auto` uses the host lists, hedging, and fallback; the others force a policy. */
  mode: 'auto',
  /** Explicit proxy endpoints, tried in order. Empty = detect from the environment. */
  proxies: [],
  /** Username applied to `proxies` entries that carry no credentials of their own. */
  proxyUsername: '',
  /** Password applied to `proxies` entries that carry no credentials of their own. */
  proxyPassword: '',
  /** Read `HTTPS_PROXY` / `HTTP_PROXY` / `ALL_PROXY` (either casing). */
  proxyEnv: true,
  /** Honor the proxy client's bypass list from `NO_PROXY`. */
  useEnvNoProxy: true,
  /** Read the Windows "system proxy" registry setting while it is enabled. */
  systemProxy: true,
  /** Loopback ports probed (TCP connect) when nothing else names a proxy. */
  probePorts: DEFAULT_PROBE_PORTS,
  /** Per-port TCP connect timeout for detection. */
  probeTimeoutMs: 350,
  /** How long a detection result is reused before being re-detected. */
  detectCacheMs: 60_000,
  /** User-managed per-domain rules; one record combines exit, mode and account. */
  rules: [],
  /** Exact-or-suffix host overrides: `{ "example.com": "proxy" }`. */
  overrides: {},
  /** Route for hosts on neither list. */
  strategy: 'hedge',
  /** Delay before the fallback route is started for an unknown host. */
  hedgeDelayMs: 1_500,
  /** Delay before falling back to direct on a proxy-first host. */
  proxyFallbackDelayMs: 5_000,
  /** Delay before falling back to the proxy on a direct-first host. */
  directFallbackDelayMs: 2_500,
  /** Whole-fetch budget covering every redirect and retry. */
  requestTimeoutMs: 25_000,
  /** Redirect hops followed (cross-origin hops are followed too). */
  maxRedirects: 5,
  /** Maximum decoded response body size in bytes. */
  maxResponseBytes: 5_000_000,
  /** Maximum decoded body length in characters. */
  maxBodyChars: 100_000,
  /** `User-Agent` sent on every request. */
  userAgent: `deepseek-harness/dsh-search-relay ${VERSION}`,
  /** How long a host's learned preferred route is remembered. */
  learnMs: 600_000,
  /** Log one line per fetch describing the route taken. */
  logDecisions: true,
  /** Run a loopback HTTP proxy so the model's own commands and scripts can use the same routing. */
  localProxy: true,
  /** Bind address of the loopback proxy; only loopback hosts are accepted. */
  localProxyHost: '127.0.0.1',
  /** Port of the loopback proxy; 0 picks a free port. */
  localProxyPort: 0,
  /** Tell the model, through a system-prompt section, where the loopback proxy is. */
  localProxyPrompt: true,
  /** Named upstream proxy accounts. Empty keeps the legacy detection path intact. */
  accounts: [],
  /** Default account used by proxy rules that choose「默认账号」(or omit accountId); required once accounts exist. */
  defaultAccountId: null,
  /** Switches controlling whether the Agent may add, edit, or remove rules whose main exit is proxy / direct. */
  agentCanEditProxy: true,
  agentCanEditDirect: true,
})

/** Read a number option. */
function numberOption(value, fallback, min, max, warnings, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    warnings.push(`${name} must be a number; using ${fallback}`)
    return fallback
  }
  if (value < min || value > max) {
    const clamped = Math.min(max, Math.max(min, value))
    warnings.push(`${name} must be between ${min} and ${max}; using ${clamped}`)
    return clamped
  }
  return value
}

/** Read an integer option, rejecting fractional values before they reach `listen()`. */
function integerOption(value, fallback, min, max, warnings, name) {
  const number = numberOption(value, fallback, min, max, warnings, name)
  if (!Number.isInteger(number)) {
    warnings.push(`${name} must be an integer; using ${fallback}`)
    return fallback
  }
  return number
}

/** Read a boolean option. */
function booleanOption(value, fallback, warnings, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    warnings.push(`${name} must be true or false; using ${fallback}`)
    return fallback
  }
  return value
}

/** Read an enum option. */
function enumOption(value, fallback, allowed, warnings, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !allowed.has(value)) {
    warnings.push(`${name} must be one of ${[...allowed].join(', ')}; using ${fallback}`)
    return fallback
  }
  return value
}

/** Read a list of host patterns: strings, lower-cased, de-duplicated. */
function hostList(value, warnings, name) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    warnings.push(`${name} must be an array of host names`)
    return []
  }
  const seen = new Set()
  const list = []
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      warnings.push(`${name} ignores a non-string or empty entry`)
      continue
    }
    const host = entry.trim().toLowerCase().replace(/^(\*?\.)/, '').replace(/\.$/, '').replace(/:\d+$/, '')
    if (host.length === 0 || seen.has(host)) continue
    seen.add(host)
    list.push(host)
  }
  return list
}

/** Read an override map: host -> `direct` | `proxy` | `hedge`. */
function overrideMap(value, warnings) {
  if (value === undefined) return {}
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    warnings.push('overrides must be an object mapping host names to direct, proxy, or hedge')
    return {}
  }
  const result = {}
  for (const [rawHost, rawMode] of Object.entries(value)) {
    const host = String(rawHost).trim().toLowerCase().replace(/^(\*?\.)/, '').replace(/\.$/, '').replace(/:\d+$/, '')
    if (host.length === 0) continue
    if (typeof rawMode !== 'string' || !OVERRIDE_MODES.has(rawMode)) {
      warnings.push(`overrides["${rawHost}"] must be direct, proxy, or hedge; ignored`)
      continue
    }
    result[host] = rawMode
  }
  return result
}

/** Read proxy endpoints without validating them (validation happens on use). */
function proxyList(value, warnings) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    warnings.push('proxies must be an array of proxy URLs; using automatic detection')
    return []
  }
  const list = []
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim().length === 0) {
      warnings.push('proxies ignores a non-string or empty entry')
      continue
    }
    list.push(entry.trim())
  }
  return list
}

/** Normalize a stored domain-like pattern the same way hostList does. */
function storedHost(value) {
  return String(value).trim().toLowerCase().replace(/^(\*?\.)/, '').replace(/\.$/, '').replace(/:\d+$/, '')
}

/** Check that a proxy host is a bare hostname or IP literal. */
function validProxyHost(host) {
  if (host.length === 0 || /[\s/?#@]/u.test(host)) return false
  try {
    const bracketed = host.includes(':') ? `[${host}]` : host
    const parsed = new URL(`http://${bracketed}:80/`)
    return parsed.hostname.replace(/^\[|\]$/g, '') === host
  } catch {
    return false
  }
}

/** Read named proxy accounts, dropping malformed entries with a warning. */
function accountList(value, warnings) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    warnings.push('accounts must be an array of proxy accounts')
    return []
  }
  const accounts = []
  const seen = new Set()
  for (const [index, raw] of value.entries()) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      warnings.push(`accounts[${index}] must be an object; ignored`)
      continue
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    if (!ACCOUNT_ID.test(id) || seen.has(id)) {
      warnings.push(`accounts[${index}] has a missing or duplicate id; ignored`)
      continue
    }
    if (id === 'default' || id === 'all') {
      warnings.push(`accounts[${index}] uses reserved id "${id}"; ignored`)
      continue
    }
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (name.length === 0) {
      warnings.push(`accounts[${index}] is missing a name; ignored`)
      continue
    }
    if (raw.protocol !== 'http' && raw.protocol !== 'https') {
      warnings.push(`accounts[${index}] must use http or https; ignored`)
      continue
    }
    let host = typeof raw.host === 'string' ? raw.host.trim().toLowerCase() : ''
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
    if (!validProxyHost(host)) {
      warnings.push(`accounts[${index}] has an invalid host; ignored`)
      continue
    }
    const port = Number(raw.port)
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      warnings.push(`accounts[${index}] has an invalid port; ignored`)
      continue
    }
    if (raw.username !== undefined && typeof raw.username !== 'string') {
      warnings.push(`accounts[${index}].username must be a string; using an empty username`)
    }
    if (raw.password !== undefined && typeof raw.password !== 'string') {
      warnings.push(`accounts[${index}].password must be a string; using an empty password`)
    }
    seen.add(id)
    accounts.push(Object.freeze({
      id,
      name,
      protocol: raw.protocol,
      host,
      port,
      username: typeof raw.username === 'string' ? raw.username.trim() : '',
      password: typeof raw.password === 'string' ? raw.password : '',
    }))
  }
  return accounts
}

/** Read strict per-domain exits, keeping only well-formed entries. */
function fixedRouteList(value, accounts, warnings) {
  if (value === undefined) return []
  if (!Array.isArray(value)) {
    warnings.push('fixedRoutes must be an array')
    return []
  }
  const accountIds = new Set(accounts.map(account => account.id))
  const seen = new Set()
  const routes = []
  for (const [index, raw] of value.entries()) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      warnings.push(`fixedRoutes[${index}] must be an object; ignored`)
      continue
    }
    const domain = typeof raw.domain === 'string' ? storedHost(raw.domain) : ''
    if (domain.length === 0 || seen.has(domain)) continue
    if (raw.exit === 'direct') {
      seen.add(domain)
      routes.push(Object.freeze({ domain, exit: 'direct' }))
      continue
    }
    if (raw.exit === 'account') {
      if (typeof raw.accountId !== 'string' || !accountIds.has(raw.accountId)) {
        warnings.push(`fixedRoutes[${index}] references an unknown account; ignored`)
        continue
      }
      seen.add(domain)
      routes.push(Object.freeze({ domain, exit: 'account', accountId: raw.accountId }))
      continue
    }
    warnings.push(`fixedRoutes[${index}] must use exit "direct" or "account"; ignored`)
  }
  return routes
}

/** Parse an optional ISO timestamp without letting an invalid value escape. */
function metaDate(candidate) {
  return typeof candidate === 'string' && candidate.length > 0 && !Number.isNaN(Date.parse(candidate))
    ? candidate
    : null
}

/**
 * Read the unified per-domain rule array. Each rule combines an orthogonal
 * exit (`direct` or `proxy`), fallback mode (`priority` = may fall back,
 * `fixed` = strict) and, for proxy exits, an optional account reference
 * (`null` means the default account). Legacy split arrays and fixed routes are
 * migrated into this same shape when a canonical `rules` field is absent.
 */
function ruleList(source, accounts, warnings) {
  const accountIds = new Set(accounts.map(account => account.id))
  const rules = []
  const seen = new Set()

  if (source.rules !== undefined && !Array.isArray(source.rules)) {
    warnings.push('rules must be an array of domain rules; reading legacy lists instead')
  }
  if (!Array.isArray(source.rules)) {
    const proxyFirst = hostList(source.proxyFirstHosts, warnings, 'proxyFirstHosts')
    const directFirst = hostList(source.directFirstHosts, warnings, 'directFirstHosts')
    const fixed = fixedRouteList(source.fixedRoutes, accounts, warnings)
    const meta = ruleMetadata(source.ruleMeta, warnings)
    const add = (domain, exit, mode, accountId, origin) => {
      if (seen.has(domain)) {
        warnings.push(`${origin} entry ${domain} conflicts with a fixed rule or earlier list entry; ignored`)
        return
      }
      seen.add(domain)
      const previous = meta[domain]
      rules.push(Object.freeze({
        domain,
        exit,
        mode,
        accountId,
        source: previous?.source ?? 'legacy',
        createdAt: previous?.createdAt ?? null,
        updatedAt: previous?.updatedAt ?? null,
        updatedBy: previous?.updatedBy ?? null,
      }))
    }
    // Strict routes express an explicit pin (exit and optional account), so
    // they win over the older priority lists when both name the same domain.
    for (const route of fixed) {
      if (route.exit === 'account') add(route.domain, 'proxy', 'fixed', route.accountId, 'fixedRoutes')
      else add(route.domain, 'direct', 'fixed', null, 'fixedRoutes')
    }
    for (const domain of proxyFirst) add(domain, 'proxy', 'priority', null, 'proxyFirstHosts')
    for (const domain of directFirst) add(domain, 'direct', 'priority', null, 'directFirstHosts')
    return rules
  }
  for (const [index, raw] of source.rules.entries()) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      warnings.push(`rules[${index}] must be an object; ignored`)
      continue
    }
    const domain = typeof raw.domain === 'string' ? storedHost(raw.domain) : ''
    if (domain.length === 0) {
      warnings.push(`rules[${index}] has an empty domain; ignored`)
      continue
    }
    if (seen.has(domain)) {
      warnings.push(`rules[${index}] duplicates ${domain}; ignored`)
      continue
    }
    if (raw.exit !== 'direct' && raw.exit !== 'proxy') {
      warnings.push(`rules[${index}] must use exit "direct" or "proxy"; ignored`)
      continue
    }
    if (raw.mode !== 'priority' && raw.mode !== 'fixed') {
      warnings.push(`rules[${index}] must use mode "priority" or "fixed"; ignored`)
      continue
    }
    let accountId = null
    if (raw.exit === 'proxy' && raw.accountId !== undefined && raw.accountId !== null && raw.accountId !== '') {
      if (typeof raw.accountId !== 'string' || !accountIds.has(raw.accountId)) {
        warnings.push(`rules[${index}] references an unknown account; ignored`)
        continue
      }
      accountId = raw.accountId
    }
    seen.add(domain)
    rules.push(Object.freeze({
      domain,
      exit: raw.exit,
      mode: raw.mode,
      accountId,
      source: RULE_SOURCES.has(raw.source) ? raw.source : 'legacy',
      createdAt: metaDate(raw.createdAt),
      updatedAt: metaDate(raw.updatedAt),
      updatedBy: RULE_ACTORS.has(raw.updatedBy) ? raw.updatedBy : null,
    }))
  }
  return rules
}

/** Read optional rule provenance, keyed by domain. */
function ruleMetadata(value, warnings) {
  if (value === undefined) return {}
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    warnings.push('ruleMeta must be an object keyed by domain')
    return {}
  }
  const meta = {}
  for (const [rawHost, raw] of Object.entries(value)) {
    const host = storedHost(rawHost)
    if (host.length === 0) continue
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      warnings.push(`ruleMeta["${rawHost}"] must be an object; ignored`)
      continue
    }
    const source = RULE_SOURCES.has(raw.source) ? raw.source : 'legacy'
    const updatedBy = RULE_ACTORS.has(raw.updatedBy) ? raw.updatedBy : null
    meta[host] = Object.freeze({
      source,
      createdAt: metaDate(raw.createdAt),
      updatedAt: metaDate(raw.updatedAt),
      updatedBy,
    })
  }
  return meta
}

const CONFIG_KEYS = new Set([
  'mode', 'proxies', 'proxyUsername', 'proxyPassword', 'proxyEnv', 'useEnvNoProxy', 'systemProxy',
  'probePorts', 'probeTimeoutMs', 'detectCacheMs', 'proxyFirstHosts', 'directFirstHosts', 'overrides',
  'strategy', 'hedgeDelayMs', 'proxyFallbackDelayMs', 'directFallbackDelayMs', 'requestTimeoutMs',
  'maxRedirects', 'maxResponseBytes', 'maxBodyChars', 'userAgent', 'learnMs', 'logDecisions',
  'localProxy', 'localProxyHost', 'localProxyPort', 'localProxyPrompt',
  'accounts', 'defaultAccountId', 'rules', 'fixedRoutes', 'ruleMeta', 'agentCanEditProxy', 'agentCanEditDirect',
])

/**
 * Merge a raw row config with the defaults.
 *
 * @param raw - the row `config` object supplied through the bundle patch.
 * @returns `{ config, warnings }`; `warnings` lists every field that fell back.
 */
export function normalizeConfig(raw) {
  const warnings = []
  const source = typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : {}
  for (const key of Object.keys(source)) {
    if (!CONFIG_KEYS.has(key)) warnings.push(`unknown config field "${key}" is ignored`)
  }

  const accounts = accountList(source.accounts, warnings)
  let defaultAccountId = null
  if (accounts.length > 0) {
    const requested = typeof source.defaultAccountId === 'string' ? source.defaultAccountId : ''
    if (accounts.some(account => account.id === requested)) {
      defaultAccountId = requested
    } else {
      defaultAccountId = accounts[0].id
      if (source.defaultAccountId !== undefined) {
        warnings.push('defaultAccountId does not name an account; using the first account')
      }
    }
  } else if (source.defaultAccountId !== undefined && source.defaultAccountId !== null && source.defaultAccountId !== '') {
    warnings.push('defaultAccountId is set but there are no accounts; ignored')
  }

  const config = {
    mode: enumOption(source.mode, DEFAULT_CONFIG.mode, MODES, warnings, 'mode'),
    proxies: proxyList(source.proxies, warnings),
    proxyUsername: (() => {
      if (source.proxyUsername === undefined) return ''
      if (typeof source.proxyUsername !== 'string') {
        warnings.push('proxyUsername must be a string; using an empty username')
        return ''
      }
      return source.proxyUsername.trim()
    })(),
    proxyPassword: (() => {
      if (source.proxyPassword === undefined) return ''
      if (typeof source.proxyPassword !== 'string') {
        warnings.push('proxyPassword must be a string; using an empty password')
        return ''
      }
      return source.proxyPassword
    })(),
    proxyEnv: booleanOption(source.proxyEnv, DEFAULT_CONFIG.proxyEnv, warnings, 'proxyEnv'),
    useEnvNoProxy: booleanOption(source.useEnvNoProxy, DEFAULT_CONFIG.useEnvNoProxy, warnings, 'useEnvNoProxy'),
    systemProxy: booleanOption(source.systemProxy, DEFAULT_CONFIG.systemProxy, warnings, 'systemProxy'),
    probePorts: source.probePorts === undefined
      ? [...DEFAULT_PROBE_PORTS]
      : Array.isArray(source.probePorts)
        ? source.probePorts.filter(port => Number.isInteger(port) && port > 0 && port < 65_536)
        : (warnings.push('probePorts must be an array of port numbers'), [...DEFAULT_PROBE_PORTS]),
    probeTimeoutMs: numberOption(source.probeTimeoutMs, DEFAULT_CONFIG.probeTimeoutMs, 50, 5_000, warnings, 'probeTimeoutMs'),
    detectCacheMs: numberOption(source.detectCacheMs, DEFAULT_CONFIG.detectCacheMs, 0, 3_600_000, warnings, 'detectCacheMs'),
    rules: ruleList(source, accounts, warnings),
    overrides: overrideMap(source.overrides, warnings),
    strategy: enumOption(source.strategy, DEFAULT_CONFIG.strategy, STRATEGIES, warnings, 'strategy'),
    hedgeDelayMs: numberOption(source.hedgeDelayMs, DEFAULT_CONFIG.hedgeDelayMs, 0, 60_000, warnings, 'hedgeDelayMs'),
    proxyFallbackDelayMs: numberOption(source.proxyFallbackDelayMs, DEFAULT_CONFIG.proxyFallbackDelayMs, 0, 60_000, warnings, 'proxyFallbackDelayMs'),
    directFallbackDelayMs: numberOption(source.directFallbackDelayMs, DEFAULT_CONFIG.directFallbackDelayMs, 0, 60_000, warnings, 'directFallbackDelayMs'),
    requestTimeoutMs: numberOption(source.requestTimeoutMs, DEFAULT_CONFIG.requestTimeoutMs, 500, 300_000, warnings, 'requestTimeoutMs'),
    maxRedirects: numberOption(source.maxRedirects, DEFAULT_CONFIG.maxRedirects, 0, 20, warnings, 'maxRedirects'),
    maxResponseBytes: numberOption(source.maxResponseBytes, DEFAULT_CONFIG.maxResponseBytes, 1_024, 50_000_000, warnings, 'maxResponseBytes'),
    maxBodyChars: numberOption(source.maxBodyChars, DEFAULT_CONFIG.maxBodyChars, 256, 5_000_000, warnings, 'maxBodyChars'),
    userAgent: (() => {
      if (source.userAgent === undefined) return DEFAULT_CONFIG.userAgent
      if (typeof source.userAgent !== 'string' || source.userAgent.trim().length === 0) {
        warnings.push(`userAgent must be a non-empty string; using ${DEFAULT_CONFIG.userAgent}`)
        return DEFAULT_CONFIG.userAgent
      }
      return source.userAgent.trim()
    })(),
    learnMs: numberOption(source.learnMs, DEFAULT_CONFIG.learnMs, 0, 86_400_000, warnings, 'learnMs'),
    logDecisions: booleanOption(source.logDecisions, DEFAULT_CONFIG.logDecisions, warnings, 'logDecisions'),
    localProxy: booleanOption(source.localProxy, DEFAULT_CONFIG.localProxy, warnings, 'localProxy'),
    localProxyHost: (() => {
      if (source.localProxyHost === undefined) return DEFAULT_CONFIG.localProxyHost
      const host = String(source.localProxyHost).trim().toLowerCase()
      if (host === 'localhost') return '127.0.0.1'
      if (LOOPBACK_HOSTS.has(host)) return host
      warnings.push('localProxyHost must be a loopback host (127.0.0.1, ::1, localhost); using 127.0.0.1')
      return DEFAULT_CONFIG.localProxyHost
    })(),
    localProxyPort: integerOption(source.localProxyPort, DEFAULT_CONFIG.localProxyPort, 0, 65_535, warnings, 'localProxyPort'),
    localProxyPrompt: booleanOption(source.localProxyPrompt, DEFAULT_CONFIG.localProxyPrompt, warnings, 'localProxyPrompt'),
    accounts,
    defaultAccountId,
    agentCanEditProxy: booleanOption(source.agentCanEditProxy, DEFAULT_CONFIG.agentCanEditProxy, warnings, 'agentCanEditProxy'),
    agentCanEditDirect: booleanOption(source.agentCanEditDirect, DEFAULT_CONFIG.agentCanEditDirect, warnings, 'agentCanEditDirect'),
  }

  Object.freeze(config.proxies)
  Object.freeze(config.probePorts)
  Object.freeze(config.rules)
  Object.freeze(config.overrides)
  Object.freeze(config.accounts)
  return { config: Object.freeze(config), warnings }
}
