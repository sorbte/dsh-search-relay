/**
 * Domain-rule and account management.
 *
 * This module is the single implementation behind both the settings UI API and
 * the Agent's rule-editing tool. The UI and the tool pass the same payloads to
 * the same validation, conflict checks and persistence path; only the actor
 * label differs.
 *
 * @module dsh-search-relay/manager
 */

import { randomBytes } from 'node:crypto'
import net from 'node:net'
import { domainToASCII } from 'node:url'
import { testAccountConnectivity } from './accounts.js'
import { normalizeConfig } from './config.js'
import { isPrivateHost } from './routes.js'

/** A refusal with a stable code and a user-readable Chinese message. */
export class RelayManagementError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'RelayManagementError'
    this.code = code
  }
}

const EXIT_LABEL = Object.freeze({ proxy: '代理', direct: '直连' })
const RULE_ACTORS = new Set(['user', 'agent'])

function fail(code, message) {
  throw new RelayManagementError(code, message)
}

function normalized(raw) {
  return normalizeConfig(raw).config
}

/** Persist the canonical unified rules array and drop legacy split fields. */
function withRules(raw, rules) {
  const next = { ...raw, rules: rules.map(rule => ({ ...rule })) }
  delete next.proxyFirstHosts
  delete next.directFirstHosts
  delete next.fixedRoutes
  delete next.ruleMeta
  return next
}

function nowIso(now) {
  return now().toISOString()
}

/** Normalize a user-entered domain (not a URL, IP, or wildcard). */
export function normalizeDomainInput(raw) {
  if (typeof raw !== 'string') fail('validation', '请输入域名。')
  let value = raw.trim().toLowerCase()
  if (value.length === 0) fail('validation', '请输入域名。')
  if (/[\s/?#@:]/u.test(value)) {
    fail('validation', '请输入纯域名，不要包含协议、端口、路径或通配符。')
  }
  value = value.replace(/^\.+|\.+$/gu, '')
  const ascii = domainToASCII(value)
  if (ascii.length === 0 || ascii.length > 253) fail('validation', '域名格式不正确。')
  if (net.isIP(ascii) !== 0) fail('validation', '请输入域名而不是 IP 地址。')
  const labels = ascii.split('.')
  if (labels.some(label => label.length === 0 || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/u.test(label))) {
    fail('validation', '域名格式不正确，例如 api.github.com。')
  }
  return ascii
}

function normalizeProxyHostInput(raw) {
  let host = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (host.length === 0 || /[\s/?#@]/u.test(host)) {
    fail('validation', '请输入有效的代理地址（不含协议或路径）。')
  }
  try {
    const bracketed = host.includes(':') ? `[${host}]` : host
    const parsed = new URL(`http://${bracketed}:80/`)
    if (parsed.hostname.replace(/^\[|\]$/g, '') !== host) fail('validation', '请输入有效的代理地址。')
  } catch (error) {
    if (error instanceof RelayManagementError) throw error
    fail('validation', '请输入有效的代理地址（不含协议或路径）。')
  }
  return host
}

/**
 * Validate account form fields. An empty password on an existing account keeps
 * the saved password; `password: null` explicitly clears it.
 */
function validateAccountFields(input, { existing = null, accounts = [] } = {}) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) fail('validation', '账号数据格式不正确。')
  const name = typeof input.name === 'string' ? input.name.trim() : ''
  if (name.length === 0) fail('validation', '请输入账号名称。')
  if (name.length > 80) fail('validation', '账号名称不能超过 80 个字符。')
  if (accounts.some(account => account.id !== existing?.id && account.name.toLowerCase() === name.toLowerCase())) {
    fail('validation', '已有同名账号，请换一个名称。')
  }
  if (input.protocol !== 'http' && input.protocol !== 'https') fail('validation', '协议必须是 HTTP 或 HTTPS。')
  const host = normalizeProxyHostInput(input.host)
  const port = Number(input.port)
  if (!Number.isInteger(port) || port < 1 || port > 65_535) fail('validation', '端口必须是 1–65535 的整数。')

  let username = existing?.username ?? ''
  if (input.username !== undefined) {
    if (typeof input.username !== 'string') fail('validation', '用户名格式不正确。')
    username = input.username.trim()
  }
  if (username.length > 256) fail('validation', '用户名过长。')
  if (/[:\r\n]/u.test(username)) fail('validation', '用户名不能包含冒号或换行。')

  let password = existing?.password ?? ''
  if (input.password === null) {
    password = ''
  } else if (typeof input.password === 'string') {
    if (!existing || input.password.length > 0) password = input.password
  } else if (input.password !== undefined) {
    fail('validation', '密码格式不正确。')
  }
  if (password.length > 2048) fail('validation', '密码过长。')
  if (/[\r\n]/u.test(password)) fail('validation', '密码不能包含换行。')

  return { name, protocol: input.protocol, host, port, username, password }
}

function makeAccountId(accounts) {
  let id
  do id = `acct-${randomBytes(6).toString('hex')}`
  while (accounts.some(account => account.id === id))
  return id
}

/** Return the unified user rules as plain state objects. */
export function deriveRules(config) {
  return (config.rules ?? []).map(rule => ({ ...rule }))
}

function allRules(config) {
  return deriveRules(config)
}

/** Build the safe state the Client UI consumes. Passwords never leave the Host. */
export function buildState(config, tests = new Map()) {
  const rules = deriveRules(config)
  const accounts = config.accounts.map(account => ({
    id: account.id,
    name: account.name,
    protocol: account.protocol,
    host: account.host,
    port: account.port,
    username: account.username,
    hasPassword: account.password.length > 0,
    isDefault: account.id === config.defaultAccountId,
    test: tests.get(account.id) ?? null,
  }))
  const defaultAccount = accounts.find(account => account.isDefault) ?? null
  return {
    version: 2,
    app: {
      mode: config.mode,
      legacyProxy: config.proxies.length > 0 || config.proxyEnv || config.systemProxy || config.probePorts.length > 0,
    },
    accounts,
    defaultAccountId: defaultAccount?.id ?? null,
    defaultAccountName: defaultAccount?.name ?? null,
    defaultAccountTest: defaultAccount?.test ?? null,
    agents: { proxy: config.agentCanEditProxy, direct: config.agentCanEditDirect },
    rules,
  }
}

/**
 * Return the domains of rules matching the export conditions. The result is a
 * plain domain list: exit, fallback mode, accounts and provenance never travel
 * into the export document; import chooses a fresh set of conditions instead.
 */
export function buildExportDomains(config, input = {}) {
  const exit = input.exit ?? 'all'
  const mode = input.mode ?? 'all'
  const account = input.account ?? 'all'
  if (exit !== 'all' && exit !== 'proxy' && exit !== 'direct') fail('validation', '出口类型筛选不正确。')
  if (mode !== 'all' && mode !== 'priority' && mode !== 'fixed') fail('validation', '回退策略筛选不正确。')
  if (account !== 'all' && account !== 'default') {
    if (typeof account !== 'string' || !config.accounts.some(candidate => candidate.id === account)) {
      fail('validation', '代理账号筛选不正确。')
    }
  }
  return allRules(config).filter(rule => {
    if (exit !== 'all' && rule.exit !== exit) return false
    if (mode !== 'all' && rule.mode !== mode) return false
    // Direct export hides the account condition and ignores any previous account choice.
    if (exit === 'direct' || account === 'all') return true
    // An explicit account condition selects only proxy rules that use that choice.
    if (rule.exit !== 'proxy') return false
    return account === 'default' ? rule.accountId === null : rule.accountId === account
  }).map(rule => rule.domain)
}

function importConditions(config, input = {}) {
  const exit = input.exit ?? 'proxy'
  const mode = input.mode ?? 'priority'
  if (exit !== 'proxy' && exit !== 'direct') fail('validation', '出口类型必须是直连或代理。')
  if (mode !== 'priority' && mode !== 'fixed') fail('validation', '回退策略必须是优先或固定。')
  let accountId = null
  if (exit === 'proxy') {
    const requested = input.accountId ?? null
    if (requested !== null && requested !== '' && requested !== 'default') {
      if (typeof requested !== 'string' || !config.accounts.some(account => account.id === requested)) {
        fail('validation', '请选择一个存在的代理账号。')
      }
      accountId = requested
    }
    if (mode === 'fixed' && accountId === null && config.accounts.length === 0) {
      fail('validation', '还没有代理账号；固定代理需要先添加账号。可以先选择「优先」，或到账号页添加账号。')
    }
  }
  return { exit, mode, accountId }
}

function parseImportItems({ text, format = 'text' } = {}) {
  if (format !== 'text' && format !== 'json') fail('bad_request', '导入格式不正确。')
  if (typeof text !== 'string') fail('bad_request', '导入内容必须是文本。')
  if (text.length > 1_000_000) fail('validation', '导入内容过大，请控制在 1 MB 以内。')
  const items = []
  if (format === 'json') {
    let parsed
    try {
      parsed = JSON.parse(text.replace(/^\uFEFF/u, ''))
    } catch {
      fail('validation', 'JSON 格式不正确，请检查括号、引号和逗号。')
    }
    if (!Array.isArray(parsed) || parsed.some(item => typeof item !== 'string')) {
      fail('validation', 'JSON 需要是域名字符串数组，例如 ["example.com", "github.com"]。')
    }
    for (const raw of parsed) items.push({ raw })
  } else {
    for (const line of text.split(/\r?\n/u)) {
      const trimmed = line.trim()
      if (trimmed.length === 0 || trimmed.startsWith('#')) continue
      items.push({ raw: trimmed })
    }
  }
  return items
}

/**
 * Compare a domain-list import payload with current rules using the conditions
 * that will be applied to every newly added rule. Nothing is persisted.
 *
 * @returns `{ format, exit, mode, accountId, entries, summary }`, where each
 *   entry is new, conflict, duplicate, or invalid.
 */
export function previewDomainImport(config, input = {}) {
  const format = input.format ?? 'text'
  const { exit, mode, accountId } = importConditions(config, input)
  const items = parseImportItems({ text: input.text, format })
  const existing = allRules(config)
  const seen = new Set()
  const entries = []
  const summary = { new: 0, conflict: 0, duplicate: 0, invalid: 0 }

  for (const item of items) {
    let domain
    try {
      domain = normalizeDomainInput(item.raw)
    } catch (error) {
      summary.invalid += 1
      entries.push({ status: 'invalid', raw: item.raw, domain: null, reason: error.message })
      continue
    }
    if (seen.has(domain)) {
      summary.duplicate += 1
      entries.push({ status: 'duplicate', raw: item.raw, domain, reason: '输入中重复出现，只保留第一条。' })
      continue
    }
    const existingRule = existing.find(rule => rule.domain === domain)
    if (existingRule !== undefined) {
      seen.add(domain)
      summary.conflict += 1
      entries.push({ status: 'conflict', raw: item.raw, domain, reason: '清单中已有同名规则，会跳过并保持原出口类型、回退策略与代理账号。' })
      continue
    }
    if (exit === 'proxy' && isPrivateHost(domain)) {
      summary.invalid += 1
      entries.push({ status: 'invalid', raw: item.raw, domain: null, reason: '本机或内网域名始终直连，请选择直连出口。' })
      continue
    }
    seen.add(domain)
    summary.new += 1
    entries.push({ status: 'new', raw: item.raw, domain, reason: '' })
  }
  return { format, exit, mode, accountId, entries, summary }
}

function ensureAgentAllowed(config, exit) {
  const allowed = exit === 'proxy' ? config.agentCanEditProxy : config.agentCanEditDirect
  if (!allowed) fail('forbidden', `「允许 Agent 编辑」已关闭（${EXIT_LABEL[exit]}规则），请先在渡口设置中开启。`)
}

function referencedAccountDomains(config, accountId) {
  return config.rules.filter(rule => rule.exit === 'proxy' && rule.accountId === accountId).map(rule => rule.domain)
}

/**
 * A stateful management facade for one plugin instance (one settings page
 * lifetime). It owns the latest raw config, the in-memory probe results, and the
 * persistence callback.
 */
export class RelayManager {
  /**
   * @param options.rawConfig - the current raw row config.
   * @param options.editConfig - persists a candidate raw config. It receives a
   *   mutator and must return a Promise that settles after reconciliation.
   * @param options.tests - shared map of per-account probe results.
   * @param options.runTest - injectable probe implementation for tests.
   * @param options.now - clock used for provenance timestamps.
   */
  constructor({ rawConfig = {}, editConfig, tests = new Map(), runTest = testAccountConnectivity, now = () => new Date() }) {
    this.raw = rawConfig
    this.editConfig = editConfig
    this.tests = tests
    this.runTest = runTest
    this.now = now
  }

  get config() {
    return normalized(this.raw)
  }

  state() {
    return buildState(this.config, this.tests)
  }

  async #commit(mutator) {
    if (typeof this.editConfig !== 'function') {
      fail('unavailable', '当前环境无法保存渡口设置。')
    }
    let next
    await this.editConfig(current => {
      next = mutator(current)
      return next
    })
    if (next === undefined) fail('unavailable', '设置没有返回可保存的内容。')
    this.raw = next
    return next
  }

  /** Run one UI-style action after validation. */
  async executeAction(action, payload = {}, { actor = 'user' } = {}) {
    switch (action) {
      case 'state':
        return { state: this.state() }
      case 'saveAccount':
        return this.saveAccount(payload)
      case 'deleteAccount':
        return this.deleteAccount(payload)
      case 'setDefaultAccount':
        return this.setDefaultAccount(payload)
      case 'saveRule':
        return this.saveRule(payload, { actor })
      case 'deleteRule':
        return this.deleteRule(payload, { actor })
      case 'setAgentEdit':
        return this.setAgentEdit(payload)
      case 'previewImport':
        return { preview: previewDomainImport(this.config, payload) }
      case 'applyImport':
        return this.applyImport(payload)
      case 'exportDomains':
        return { domains: buildExportDomains(this.config, payload) }
      case 'testAccount':
        return this.testAccount(payload)
      case 'testAccountDraft':
        return this.testAccountDraft(payload)
      default:
        fail('bad_request', `未知操作：${String(action)}`)
    }
  }

  async saveAccount(payload = {}) {
    const requestedId = typeof payload.id === 'string' && payload.id.length > 0 ? payload.id : null
    let created = false
    let savedId
    await this.#commit(raw => {
      const config = normalized(raw)
      const existing = requestedId === null ? undefined : config.accounts.find(account => account.id === requestedId)
      if (requestedId !== null && existing === undefined) fail('not_found', '账号不存在或已被删除，请刷新后重试。')
      const fields = validateAccountFields(payload, { existing, accounts: config.accounts })
      const accounts = config.accounts.map(account => ({ ...account }))
      if (existing === undefined) {
        const id = makeAccountId(accounts)
        accounts.push({ id, ...fields })
        savedId = id
        created = true
      } else {
        savedId = existing.id
        Object.assign(accounts.find(account => account.id === existing.id), fields)
      }
      let defaultAccountId = config.defaultAccountId
      if (accounts.length === 1) defaultAccountId = savedId
      if (payload.makeDefault === true) defaultAccountId = savedId
      if (existing !== undefined && existing.id === defaultAccountId) defaultAccountId = existing.id
      this.tests.delete(savedId)
      return { ...raw, accounts, defaultAccountId }
    })
    return { state: this.state(), accountId: savedId, created }
  }

  async deleteAccount(payload = {}) {
    const id = typeof payload.id === 'string' ? payload.id : ''
    let removed
    await this.#commit(raw => {
      const config = normalized(raw)
      const existing = config.accounts.find(account => account.id === id)
      if (existing === undefined) fail('not_found', '账号不存在或已被删除。')
      const referenced = referencedAccountDomains(config, id)
      const fixedDefault = existing.id === config.defaultAccountId
        ? config.rules.filter(rule => rule.exit === 'proxy' && rule.mode === 'fixed' && rule.accountId === null).map(rule => rule.domain)
        : []
      if (referenced.length > 0 && fixedDefault.length > 0) {
        fail('account_in_use', `该账号同时被以下代理规则指定：${referenced.join('、')}；固定代理规则还通过默认账号使用它：${fixedDefault.join('、')}。请先修改或删除这些规则${config.accounts.length > 1 ? '，并把其他账号设为默认账号' : ''}。`)
      }
      if (referenced.length > 0) {
        fail('account_in_use', `该账号正被以下代理规则指定：${referenced.join('、')}。请先修改或删除这些规则。`)
      }
      if (fixedDefault.length > 0) {
        fail('account_in_use', `固定代理规则正通过默认账号使用它：${fixedDefault.join('、')}。请先修改或删除这些规则；如还有其他账号，可先把它们设为默认账号。`)
      }
      if (existing.id === config.defaultAccountId && config.accounts.length > 1) {
        fail('default_required', '默认账号不能删除；请先把其他账号设为默认账号。')
      }
      const accounts = config.accounts.filter(account => account.id !== id).map(account => ({ ...account }))
      removed = existing.name
      this.tests.delete(id)
      return { ...raw, accounts, defaultAccountId: accounts.length === 0 ? null : config.defaultAccountId }
    })
    return { state: this.state(), removed }
  }

  async setDefaultAccount(payload = {}) {
    const id = typeof payload.id === 'string' ? payload.id : ''
    await this.#commit(raw => {
      const config = normalized(raw)
      if (!config.accounts.some(account => account.id === id)) fail('not_found', '账号不存在或已被删除。')
      return { ...raw, defaultAccountId: id }
    })
    return { state: this.state() }
  }

  async setAgentEdit(payload = {}) {
    const list = payload.list
    if (list !== 'proxy' && list !== 'direct') fail('bad_request', '未知的出口类型。')
    if (typeof payload.enabled !== 'boolean') fail('bad_request', '开关值必须是布尔值。')
    const field = list === 'proxy' ? 'agentCanEditProxy' : 'agentCanEditDirect'
    await this.#commit(raw => ({ ...raw, [field]: payload.enabled }))
    return { state: this.state() }
  }

  /**
   * Create or replace one unified rule. `exit` picks direct or proxy,
   * `mode` picks fallback-allowed priority or strict fixed, and proxy exits may
   * additionally name a specific account (`accountId: null` = default account).
   */
  async saveRule(payload = {}, { actor = 'user' } = {}) {
    if (!RULE_ACTORS.has(actor)) fail('bad_request', '未知的修改者。')
    const updating = payload.original !== undefined
    let saved
    await this.#commit(raw => {
      const config = normalized(raw)
      const rules = allRules(config)
      let original
      let originalIndex = -1
      if (updating) {
        const marker = payload.original
        const originalDomain = typeof marker === 'string'
          ? marker
          : (marker !== null && typeof marker === 'object' && typeof marker.domain === 'string' ? marker.domain : '')
        if (originalDomain.length === 0) fail('bad_request', '缺少要修改的规则。')
        originalIndex = rules.findIndex(rule => rule.domain === originalDomain)
        if (originalIndex < 0) fail('not_found', '规则不存在或已被修改，请刷新后重试。')
        original = rules[originalIndex]
      }

      const domain = normalizeDomainInput(payload.domain ?? payload.newDomain ?? original?.domain)
      const exit = payload.exit ?? original?.exit ?? 'proxy'
      if (exit !== 'proxy' && exit !== 'direct') fail('validation', '出口类型必须是直连或代理。')
      const mode = payload.mode ?? original?.mode ?? 'priority'
      if (mode !== 'priority' && mode !== 'fixed') fail('validation', '回退策略必须是优先或固定。')

      let accountId = null
      if (exit === 'proxy') {
        const requested = payload.accountId !== undefined ? payload.accountId : original?.accountId ?? null
        if (requested !== null && requested !== '' && requested !== 'default') {
          if (typeof requested !== 'string' || !config.accounts.some(account => account.id === requested)) {
            fail('validation', '请选择一个存在的代理账号。')
          }
          accountId = requested
        }
        if (mode === 'fixed' && accountId === null && config.accounts.length === 0) {
          fail('validation', '固定代理需要先添加代理账号。')
        }
        if (isPrivateHost(domain)) fail('validation', '本机或内网域名始终直连，请选择直连出口。')
      }

      if (actor === 'agent') {
        if (original !== undefined) ensureAgentAllowed(config, original.exit)
        ensureAgentAllowed(config, exit)
      }

      const conflict = rules.find(rule => rule.domain === domain && rule !== original)
      if (conflict !== undefined) fail('conflict', `域名 ${domain} 已存在，不能重复添加。`)

      const timestamp = nowIso(this.now)
      const nextRule = {
        domain,
        exit,
        mode,
        accountId,
        source: original?.source ?? (original === undefined ? actor : 'legacy'),
        createdAt: original === undefined ? timestamp : original.createdAt,
        updatedAt: timestamp,
        updatedBy: actor,
      }
      if (original === undefined) rules.push(nextRule)
      else rules[originalIndex] = nextRule
      saved = { domain, exit, mode, accountId }
      return withRules(raw, rules)
    })
    return { state: this.state(), rule: saved, moved: updating }
  }

  async deleteRule(payload = {}, { actor = 'user' } = {}) {
    if (!RULE_ACTORS.has(actor)) fail('bad_request', '未知的修改者。')
    let deleted
    await this.#commit(raw => {
      const config = normalized(raw)
      const rules = allRules(config)
      const marker = payload.original ?? payload
      const domain = typeof marker === 'string' ? marker : marker?.domain
      const index = typeof domain === 'string' ? rules.findIndex(rule => rule.domain === domain) : -1
      if (index < 0) fail('not_found', '规则不存在或已被修改，请刷新后重试。')
      const original = rules[index]
      if (actor === 'agent') ensureAgentAllowed(config, original.exit)
      rules.splice(index, 1)
      deleted = { domain: original.domain, exit: original.exit, mode: original.mode }
      return withRules(raw, rules)
    })
    return { state: this.state(), deleted }
  }

  async testAccount(payload = {}) {
    const id = typeof payload.id === 'string' ? payload.id : ''
    const account = this.config.accounts.find(candidate => candidate.id === id)
    if (account === undefined) fail('not_found', '账号不存在或已被删除。')
    const test = await this.runTest({ ...account })
    this.tests.set(id, test)
    return { state: this.state(), test }
  }

  async testAccountDraft(payload = {}) {
    const input = payload.account
    if (input === null || typeof input !== 'object' || Array.isArray(input)) fail('validation', '账号数据格式不正确。')
    const config = this.config
    const id = typeof input.id === 'string' ? input.id : null
    const existing = id === null ? null : config.accounts.find(account => account.id === id) ?? null
    if (id !== null && existing === null) fail('not_found', '账号不存在或已被删除。')
    const fields = validateAccountFields(input, { existing, accounts: config.accounts })
    const test = await this.runTest({ ...fields, id: existing?.id ?? 'draft' })
    return { test }
  }

  async applyImport(payload = {}) {
    let applied = null
    await this.#commit(raw => {
      const config = normalized(raw)
      const preview = previewDomainImport(config, payload)
      const additions = preview.entries.filter(entry => entry.status === 'new')
      if (additions.length === 0) {
        applied = { imported: 0, preview }
        return raw
      }
      const rules = allRules(config)
      const timestamp = nowIso(this.now)
      for (const entry of additions) {
        rules.push({
          domain: entry.domain,
          exit: preview.exit,
          mode: preview.mode,
          accountId: preview.exit === 'proxy' ? preview.accountId : null,
          source: 'import',
          createdAt: timestamp,
          updatedAt: timestamp,
          updatedBy: 'user',
        })
      }
      applied = { imported: additions.length, preview }
      return withRules(raw, rules)
    })
    return { state: this.state(), ...applied }
  }
}
