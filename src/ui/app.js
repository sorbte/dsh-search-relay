const React = require('react')
const h = React.createElement
const { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } = React

const CSS = __CSS_JSON__
const SPRITE = __SPRITE_JSON__
const API = 'api/dsh-search-relay/api'
const PROBE_HOST = 'ipinfo.io'
const PAGE_SIZE = 35

const EXIT_LABEL = { direct: '直连', proxy: '代理' }
const RULE_MODE_LABEL = { priority: '优先', fixed: '固定' }
const MODE_LABEL = {
  auto: '自动分流',
  direct: '仅直连',
  proxy: '仅代理',
  'proxy-preferred': '代理优先',
  'direct-preferred': '直连优先',
}
const MODE_DESC = {
  auto: '按域名决定出口。未命中的站点自动择优，代理不可用时回退直连。',
  direct: '所有目标默认直连，不走代理；固定规则除外。',
  proxy: '所有目标默认走代理，不会回退直连；固定规则除外。',
  'proxy-preferred': '所有目标优先走代理，失败后回退直连；固定规则除外。',
  'direct-preferred': '所有目标优先直连，失败后回退代理；固定规则除外。',
}

class ApiError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}


async function api(action, payload = {}, signal) {
  let response
  try {
    response = await fetch(API, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, action }),
      signal,
    })
  } catch (_error) {
    throw new ApiError('network', '无法连接渡口设置服务，请确认插件仍在运行后重试。')
  }
  let data = null
  try { data = await response.json() } catch (_error) { /* non-JSON response */ }
  if (!response.ok || data === null || data.ok !== true) {
    const error = data !== null && typeof data === 'object' ? data.error : null
    throw new ApiError(error?.code ?? 'failed', error?.message ?? '渡口设置操作失败，请重试。')
  }
  return data.value ?? {}
}

function Icon({ name, small = false }) {
  return h('svg', { className: small ? 'rl-i rl-i-sm' : 'rl-i', 'aria-hidden': true },
    h('use', { href: `#ic-tabler-${name}` }))
}

function formatMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return ''
  return `${Math.round(ms).toLocaleString('zh-CN')} ms`
}

function formatHost(host) {
  return host.includes(':') ? `[${host}]` : host
}

function timeAgo(iso) {
  if (typeof iso !== 'string') return ''
  const value = Date.parse(iso)
  if (Number.isNaN(value)) return ''
  const seconds = Math.max(0, Math.floor((Date.now() - value) / 1000))
  if (seconds < 60) return '刚刚'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days} 天前`
  const date = new Date(value)
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`
}

function formatWhen(iso) {
  if (typeof iso !== 'string') return ''
  const value = Date.parse(iso)
  if (Number.isNaN(value)) return ''
  const date = new Date(value)
  const now = new Date()
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (value >= startOfToday) return `今天 ${time}`
  if (value >= startOfToday - 86_400_000) return `昨天 ${time}`
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日 ${time}`
}

function ruleAccountLabel(rule, state) {
  if (rule.accountId === null || rule.accountId === undefined) return '默认账号'
  return state.accounts.find(account => account.id === rule.accountId)?.name ?? '账号已缺失'
}

function sourceNote(rule) {
  if (rule === undefined || rule === null) return null
  const created = rule.createdAt === null ? '' : formatWhen(rule.createdAt)
  const updated = rule.updatedAt === null ? '' : formatWhen(rule.updatedAt)
  if (rule.source === 'agent') {
    let text = `由 Agent 添加${created === '' ? '' : ` · ${created}`}。`
    if (rule.updatedBy === 'user' && updated !== '') text += `最近由你修改 · ${updated}。`
    else if (rule.updatedBy === 'agent' && rule.updatedAt !== rule.createdAt && updated !== '') text += `最近由 Agent 修改 · ${updated}。`
    return `${text}可继续在对话里调整，也可以在这里手动修改。`
  }
  if (rule.updatedBy === 'agent' && updated !== '') {
    return `最近由 Agent 修改 · ${updated}。你可以在这里继续手动调整。`
  }
  if (rule.source === 'import' && created !== '') return `通过导入添加 · ${created}。`
  return null
}

/**
 * Transient top-center banner matching DSH's native Toast: a dark raised
 * surface in both themes, circled green check for success / warning triangle
 * for errors, 160ms slide-in, 3000ms hold, 1000ms fade, then unmount. Native
 * toasts are click-through announcements with no close button.
 */
function Notice({ notice, onDone }) {
  const doneRef = useRef(onDone)
  useEffect(() => { doneRef.current = onDone }, [onDone])
  useEffect(() => {
    if (notice === null) return undefined
    const timer = setTimeout(() => { doneRef.current() }, 4_000)
    return () => clearTimeout(timer)
  }, [notice])
  if (notice === null) return null
  const ok = notice.kind === 'ok'
  return h('div', {
    key: notice.id,
    className: `rl-notice ${ok ? 'rl-notice-ok' : 'rl-notice-error'}`,
    role: 'alert',
    style: { '--rl-toast-hold': '3000ms' },
  },
  ok
    ? h('span', { className: 'rl-notice-icon', 'aria-hidden': true },
      h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('circle', { cx: 12, cy: 12, r: 9 }),
        h('path', { d: 'm8 12.2 2.7 2.7 5.3-5.8' })))
    : h('span', { className: 'rl-notice-icon', 'aria-hidden': true }, h(Icon, { name: 'alert-triangle-outline' })),
  h('span', { className: 'rl-notice-text' }, notice.text))
}
function ConfirmDialog({ title, body, confirmLabel, cancelLabel = '取消', danger = false, busy = false, onConfirm, onCancel }) {
  const dialogRef = useRef(null)
  const cancelRef = useRef(null)
  const confirmRef = useRef(null)
  const previousFocus = useRef(null)

  useEffect(() => {
    previousFocus.current = document.activeElement
    if (cancelLabel === null) confirmRef.current?.focus()
    else cancelRef.current?.focus()
    return () => {
      const target = previousFocus.current
      if (target && target.isConnected && typeof target.focus === 'function') target.focus()
    }
  }, [])

  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape' && !busy) onCancel()
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const focusable = [...dialog.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
        .filter(element => element.getClientRects().length > 0)
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === dialog || !dialog.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])
  return h('div', {
    className: 'rl-modal-layer',
    onMouseDown: event => { if (event.target === event.currentTarget && !busy) onCancel() },
  }, h('div', { className: 'rl-modal', ref: dialogRef, tabIndex: -1, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rl-confirm-title' },
    h('h2', { id: 'rl-confirm-title' }, title),
    h('p', null, body),
    h('div', { className: 'rl-modal-actions' },
      cancelLabel === null ? null : h('button', { type: 'button', className: 'rl-btn rl-btn-secondary', ref: cancelRef, disabled: busy, onClick: onCancel }, cancelLabel),
      h('button', { type: 'button', className: `rl-btn ${danger ? 'rl-btn-danger' : 'rl-btn-primary'}`, ref: confirmRef, disabled: busy, onClick: onConfirm }, busy ? '处理中…' : confirmLabel))))
}

function DialogLayer({ title, description, onClose, children, dialogClassName = '' }) {
  const dialogRef = useRef(null)
  const previousFocus = useRef(null)

  useEffect(() => {
    previousFocus.current = document.activeElement
    dialogRef.current?.focus({ preventScroll: true })
    return () => {
      const target = previousFocus.current
      if (target && target.isConnected && typeof target.focus === 'function') target.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    const onKey = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab') return
      const dialog = dialogRef.current
      if (!dialog) return
      const focusable = [...dialog.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')]
        .filter(element => element.getClientRects().length > 0)
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === first || active === dialog || !dialog.contains(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault()
        first.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return h('div', {
    className: 'rl-dialog-layer',
    onMouseDown: event => { if (event.target === event.currentTarget) onClose() },
  },
  h('div', { className: `rl-dialog${dialogClassName === '' ? '' : ` ${dialogClassName}`}`, ref: dialogRef, tabIndex: -1, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'rl-dialog-title' },
    h('div', { className: 'rl-dialog-head' },
      h('div', { className: 'rl-dialog-heading' },
        h('h2', { id: 'rl-dialog-title' }, title),
        description === undefined || description === null ? null : h('p', { className: 'rl-dialog-desc' }, description)),
      h('button', { type: 'button', className: 'rl-dialog-close', 'aria-label': '关闭', onClick: onClose }, h(Icon, { name: 'x-outline' }))),
    h('div', { className: 'rl-dialog-body' }, children)))
}

function clearAddDraft(draftStore) {
  if (!draftStore) return
  draftStore.current.domain = null
  draftStore.current.import = null
}

function RootHeader({ state, section }) {
  const mode = MODE_LABEL[state.app.mode] ?? '自动分流'
  const description = section === 'accounts'
    ? '管理上游代理账号；代理规则选择「默认账号」时使用当前默认账号。'
    : (MODE_DESC[state.app.mode] ?? MODE_DESC.auto)
  return h('header', { className: 'rl-head' },
    h('div', null,
      h('div', { className: 'rl-title-row' },
        h('h1', { tabIndex: -1 }, '搜索中转'),
        h('span', { className: 'rl-run' }, h('i', { className: 'rl-dot' }), `运行中 · ${mode}`)),
      h('p', { className: 'rl-desc' }, description)))
}

function SubHead({ back, onBack, title, desc }) {
  return h('header', { className: 'rl-subhead' },
    h('div', { className: 'rl-subhead-main' },
      h('button', { type: 'button', className: 'rl-back', onClick: onBack }, h(Icon, { name: 'arrow-left-outline' }), back),
      h('h1', { tabIndex: -1 }, title),
      h('p', { className: 'rl-desc' }, desc)))
}

function EmptyHint({ children }) {
  return h('p', { className: 'rl-empty-hint' }, children)
}

function testBadge(test) {
  if (test === null || test === undefined) return { cls: 'idle', text: '尚未测试' }
  if (test.ok) return { cls: 'ok', text: `可用 · ${formatMs(test.durationMs)}` }
  return { cls: 'bad', text: `${test.message ?? '连接失败'}${typeof test.durationMs === 'number' ? ` · ${formatMs(test.durationMs)}` : ''}` }
}

function testState(item) {
  if (item.defaultAccountTest === null || item.defaultAccountTest === undefined) return { cls: 'idle', text: '尚未测试' }
  const test = item.defaultAccountTest
  return test.ok
    ? { cls: 'ok', text: `在线 · ${formatMs(test.durationMs)}` }
    : { cls: 'bad', text: `${test.message ?? '连接失败'}${typeof test.durationMs === 'number' ? ` · ${formatMs(test.durationMs)}` : ''}` }
}

function SearchToolbar({ state, section, query, setQuery, searching, setSearching, go }) {
  const rootRef = useRef(null)
  const inputRef = useRef(null)
  const toggleRef = useRef(null)
  const isAccounts = section === 'accounts'
  const searchLabel = isAccounts ? '搜索代理账号' : '搜索域名规则'
  const placeholder = isAccounts ? '搜索代理账号' : '搜索域名'
  const inputId = isAccounts ? 'accounts-search-input' : 'rule-search-input'

  useEffect(() => {
    if (searching) inputRef.current?.focus({ preventScroll: true })
  }, [searching])

  useEffect(() => {
    if (!searching) return undefined
    const onDocumentClick = event => {
      if (rootRef.current !== null && rootRef.current.contains(event.target)) return
      inputRef.current?.blur()
      if (query === '') setSearching(false)
    }
    document.addEventListener('click', onDocumentClick)
    return () => document.removeEventListener('click', onDocumentClick)
  }, [searching, query, setSearching])

  function closeSearch(focusToggle) {
    setQuery('')
    setSearching(false)
    if (focusToggle) toggleRef.current?.focus({ preventScroll: true })
  }

  const openNew = () => {
    if (isAccounts) go({ name: 'accountEdit' })
    else go({ name: 'domainEdit' })
  }
  const openExport = () => {
    go({ name: 'export' })
  }
  const openSection = name => {
    if (name === section) return
    go({ name })
  }

  return h('div', {
    className: `rl-subbar rl-subbar-search${searching ? ' is-searching' : ''}`,
    ref: rootRef,
    'data-search-root': true,
  },
  h('nav', { className: 'rl-seg', 'aria-label': '管理视图' },
    h('button', {
      type: 'button',
      className: `rl-segitem${isAccounts ? ' on' : ''}`,
      'aria-current': isAccounts ? 'page' : undefined,
      onClick: () => openSection('accounts'),
    }, '账号 ', h('span', null, String(state.accounts.length))),
    h('button', {
      type: 'button',
      className: `rl-segitem${section === 'list' ? ' on' : ''}`,
      'aria-current': section === 'list' ? 'page' : undefined,
      onClick: () => openSection('list'),
    }, '清单 ', h('span', null, String(state.rules.length)))),
  h('div', { className: 'rl-searchbox', onClick: () => { if (!searching) setSearching(true) } },
    h('button', {
      type: 'button',
      className: 'rl-search-toggle',
      ref: toggleRef,
      'aria-label': searchLabel,
      'aria-expanded': searching,
      title: '搜索',
      onClick: event => {
        event.stopPropagation()
        if (searching) inputRef.current?.focus({ preventScroll: true })
        else setSearching(true)
      },
    }, h(Icon, { name: 'search-outline' })),
    h('input', {
      type: 'text',
      className: 'rl-search-input',
      id: inputId,
      ref: inputRef,
      value: query,
      placeholder,
      'aria-label': searchLabel,
      autoComplete: 'off',
      tabIndex: searching ? undefined : -1,
      onChange: event => setQuery(event.target.value),
      onKeyDown: event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        closeSearch(true)
      },
    }),
    h('button', {
      type: 'button',
      className: 'rl-search-clear',
      'aria-label': '清除并关闭搜索',
      onClick: event => {
        event.stopPropagation()
        closeSearch(true)
      },
    }, h(Icon, { name: 'x-outline', small: true }))),
  h('button', { type: 'button', className: 'rl-linkbtn rl-newbtn', onClick: openNew },
    h(Icon, { name: 'plus-outline', small: true }), '新增'),
  isAccounts ? null : h('button', { type: 'button', className: 'rl-linkbtn rl-exportbtn', onClick: openExport },
    h(Icon, { name: 'download-outline', small: true }), '导出'))
}

function ListPage({ state, busy, run, go, setNotice }) {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [pendingDelete, setPendingDelete] = useState(null)
  const loadMoreRef = useRef(null)
  const rules = state.rules
  const needle = query.trim().toLowerCase()
  const visible = needle === '' ? rules : rules.filter(rule => rule.domain.toLowerCase().includes(needle))
  const shown = visible.slice(0, limit)
  const hasMore = shown.length < visible.length

  useEffect(() => {
    setLimit(PAGE_SIZE)
  }, [needle])

  useEffect(() => {
    const node = loadMoreRef.current
    if (!hasMore || node === null || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting)) setLimit(value => value + PAGE_SIZE)
    }, { rootMargin: '160px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, limit, needle])

  async function confirmDelete() {
    const rule = pendingDelete
    if (rule === null) return
    try {
      const value = await run('deleteRule', 'deleteRule', { original: { domain: rule.domain } })
      if (value.deleted !== undefined) setNotice({ kind: 'ok', text: `已删除规则「${value.deleted.domain}」。` })
    } catch (_error) { /* App shows the failure */ } finally { setPendingDelete(null) }
  }

  return h(React.Fragment, null,
    h('div', { className: 'rl-page' },
      h(RootHeader, { state, section: 'list' }),
      h(SearchToolbar, { state, section: 'list', query, setQuery, searching, setSearching, go }),
      h('section', { className: 'rl-domainlist', 'aria-label': '已配置的域名规则' },
        visible.length === 0
          ? h(EmptyHint, null,
            rules.length === 0
              ? '还没有域名规则，点击上方「新增」添加第一条规则。'
              : '没有匹配的域名，试试更短的关键词或清空搜索。')
          : shown.map(rule => {
            const modeText = RULE_MODE_LABEL[rule.mode] ?? rule.mode
            const exitText = EXIT_LABEL[rule.exit] ?? rule.exit
            const accountName = rule.exit === 'proxy' ? ruleAccountLabel(rule, state) : null
            const missing = rule.exit === 'proxy' && rule.accountId !== null && accountName === '账号已缺失'
            return h('article', { className: 'rl-domaincard', key: rule.domain },
              h('div', { className: 'rl-domaincard-top' },
                h('div', { className: 'rl-domain' },
                  h('span', { className: 'rl-domain-name', title: rule.domain }, rule.domain),
                  rule.source === 'agent' ? h('span', {
                    className: 'rl-src', role: 'img', 'aria-label': 'Agent 标注', title: 'Agent 标注',
                  }, h(Icon, { name: 'robot-outline' })) : null),
                h('div', { className: 'rl-item-actions' },
                  h('button', {
                    type: 'button', className: 'rl-iconbtn', 'aria-label': `编辑 ${rule.domain}`,
                    onClick: () => go({ name: 'domainEdit', original: rule }),
                  }, h(Icon, { name: 'pencil-outline' })),
                  h('button', {
                    type: 'button', className: 'rl-iconbtn rl-iconbtn-danger', 'aria-label': `删除 ${rule.domain}`, title: '删除',
                    disabled: busy !== '',
                    onClick: () => setPendingDelete(rule),
                  }, h(Icon, { name: 'trash-outline' })))),
              h('div', { className: 'rl-domaincard-meta' },
                h('span', { className: 'rl-cardfield' },
                  h('span', { className: 'rl-cardlabel' }, '回退策略'),
                  h('span', { className: `rl-pill ${rule.mode === 'priority' ? 'rl-pill-default' : 'rl-pill-account'}` }, modeText)),
                h('span', { className: 'rl-cardfield' },
                  h('span', { className: 'rl-cardlabel' }, '出口类型'),
                  h('span', { className: `rl-exit rl-exit-${rule.exit}` }, exitText)),
                rule.exit === 'proxy' ? h('span', { className: 'rl-cardfield' },
                  h('span', { className: 'rl-cardlabel' }, '代理账号'),
                  h('span', { className: `rl-exit${missing ? ' is-missing' : ''}`, title: accountName }, accountName)) : null))
          }),
        hasMore ? h('div', { ref: loadMoreRef, className: 'rl-loadsentinel', 'aria-hidden': 'true' }) : null)),
    pendingDelete === null ? null : h(ConfirmDialog, {
      title: '删除这条域名规则？',
      body: `「${pendingDelete.domain}」规则会从清单中移除，之后该域名将回到内置规则与默认策略。`,
      confirmLabel: '删除规则',
      danger: true,
      busy: busy !== '',
      onCancel: () => setPendingDelete(null),
      onConfirm: () => void confirmDelete(),
    }))
}

function accountLoadCount(state, account) {
  let count = 0
  for (const rule of state.rules) {
    if (rule.exit !== 'proxy') continue
    const target = rule.accountId === null ? state.defaultAccountId : rule.accountId
    if (target === account.id) count += 1
  }
  return count
}

function deleteAccountBlock(state, account) {
  const referenced = state.rules
    .filter(rule => rule.exit === 'proxy' && rule.accountId === account.id)
    .map(rule => rule.domain)
  const fixedDefault = account.isDefault
    ? state.rules
      .filter(rule => rule.exit === 'proxy' && rule.mode === 'fixed' && rule.accountId === null)
      .map(rule => rule.domain)
    : []
  const mustKeepDefault = account.isDefault && state.accounts.length > 1
  if (referenced.length === 0 && fixedDefault.length === 0 && !mustKeepDefault) return null
  if (referenced.length > 0 && fixedDefault.length > 0) {
    return {
      title: '这个账号暂时不能删除',
      body: `「${account.name}」正被以下规则指定为出口：${referenced.join('、')}；固定代理规则还通过默认账号使用它：${fixedDefault.join('、')}。请先修改或删除相关规则${mustKeepDefault ? '，并把其他账号设为默认账号' : ''}，再删除它。`,
    }
  }
  if (fixedDefault.length > 0) {
    return {
      title: mustKeepDefault ? '这个账号暂时不能删除' : '固定代理规则仍在使用默认账号',
      body: mustKeepDefault
        ? `「${account.name}」是当前默认账号，固定代理规则正通过默认账号使用它：${fixedDefault.join('、')}。请先把其他账号设为默认账号，让这些规则改用新默认账号，或先修改/删除这些规则，再删除它。`
        : `固定代理规则正通过默认账号使用「${account.name}」：${fixedDefault.join('、')}。请先修改或删除这些规则；或先添加其他账号并设为默认账号，再删除它。`,
    }
  }
  if (referenced.length > 0 && mustKeepDefault) {
    return {
      title: '这个账号暂时不能删除',
      body: `「${account.name}」正被以下代理规则指定为出口：${referenced.join('、')}，同时它还是默认账号。请先修改或删除相关规则，并把其他账号设为默认账号，再删除它。`,
    }
  }
  if (referenced.length > 0) {
    return {
      title: '这个账号仍被规则指定为出口',
      body: `「${account.name}」正被以下代理规则指定为出口：${referenced.join('、')}。请先修改或删除相关规则，再删除它。`,
    }
  }
  return {
    title: '默认账号不能直接删除',
    body: `「${account.name}」是当前默认账号，且还有其他账号。请先把其他账号设为默认账号，再删除它。`,
  }
}

function AccountsPage({ state, busy, run, go, setNotice }) {
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [pendingDefault, setPendingDefault] = useState(null)
  const [pendingDelete, setPendingDelete] = useState(null)
  const needle = query.trim().toLowerCase()
  const visibleAccounts = needle === ''
    ? state.accounts
    : state.accounts.filter(account => `${account.name} ${account.protocol} ${account.host}:${account.port} ${account.username}`.toLowerCase().includes(needle))
  const pendingDeleteBlock = pendingDelete === null ? null : deleteAccountBlock(state, pendingDelete)
  const deleteDialog = pendingDelete === null ? null : pendingDeleteBlock === null
    ? h(ConfirmDialog, {
      title: '删除这个账号？',
      body: `「${pendingDelete.name}」会被移除，此操作不可撤销。${
        pendingDelete.isDefault && state.accounts.length === 1
          ? '它是最后一个账号，删除后账号列表会清空，使用「默认账号」的代理规则会回到原有自动代理发现。'
          : ''}`,
      confirmLabel: '删除账号',
      danger: true,
      busy: busy !== '',
      onCancel: () => setPendingDelete(null),
      onConfirm: () => void confirmDelete(),
    })
    : h(ConfirmDialog, {
      title: pendingDeleteBlock.title,
      body: pendingDeleteBlock.body,
      confirmLabel: '知道了',
      cancelLabel: null,
      onCancel: () => setPendingDelete(null),
      onConfirm: () => setPendingDelete(null),
    })

  async function makeDefault(account) {
    try {
      await run(`default-${account.id}`, 'setDefaultAccount', { id: account.id })
      setNotice({ kind: 'ok', text: `已将「${account.name}」设为默认账号。` })
    } catch (_error) { /* App shows the failure */ }
  }

  function requestDefault(account) {
    if (account.test !== null && account.test !== undefined && !account.test.ok) setPendingDefault(account)
    else void makeDefault(account)
  }

  async function confirmDefault() {
    const account = pendingDefault
    if (account === null) return
    try { await makeDefault(account) } finally { setPendingDefault(null) }
  }

  async function test(account) {
    try { await run(`test-${account.id}`, 'testAccount', { id: account.id }) } catch (_error) { /* App shows the failure */ }
  }

  async function confirmDelete() {
    const account = pendingDelete
    if (account === null) return
    try {
      const value = await run('deleteAccount', 'deleteAccount', { id: account.id })
      if (value.removed !== undefined) setNotice({ kind: 'ok', text: `已删除账号「${value.removed}」。` })
    } catch (_error) { /* App shows the failure */ } finally { setPendingDelete(null) }
  }

  return h(React.Fragment, null,
    h('div', { className: 'rl-page' },
      h(RootHeader, { state, section: 'accounts' }),
      h(SearchToolbar, { state, section: 'accounts', query, setQuery, searching, setSearching, go }),
      state.accounts.length === 0
        ? h(EmptyHint, null, '还没有代理账号，点击上方「新增」添加第一个账号。')
        : h('section', { className: 'rl-acct-list', 'aria-label': '代理账号列表' },
          visibleAccounts.length === 0
            ? h(EmptyHint, null, '没有匹配的账号，试试更短的关键词或清空搜索。')
            : visibleAccounts.map(account => {
              const badge = testBadge(account.test)
              const endpoint = `${account.protocol.toUpperCase()} / ${formatHost(account.host)}:${account.port}${account.username === '' ? '' : ` / ${account.username}`}`
              const testing = busy === `test-${account.id}`
              const anyBusy = busy !== ''
              const retry = account.test !== null && account.test !== undefined && !account.test.ok
              const testLabel = testing ? '测试中…' : retry ? '重试' : '测试'
              const testAria = testing ? `正在测试账号 ${account.name}` : retry ? `重试测试账号 ${account.name}` : `测试账号 ${account.name}`
              return h('article', { className: `rl-acct${account.isDefault ? ' is-default' : ''}`, key: account.id },
                h('div', { className: 'rl-acct-mark' }, h(Icon, { name: 'server-outline' })),
                h('div', { className: 'rl-acct-main' },
                  h('div', { className: 'rl-acct-title' },
                    h('strong', null, account.name),
                    account.isDefault ? h('span', { className: 'rl-badge-default' }, '默认') : null,
                    h('span', { className: 'rl-acct-count' }, '承接 ', h('b', null, String(accountLoadCount(state, account))), ' 个域名')),
                  h('div', { className: 'rl-acct-endpoint', title: endpoint },
                    account.protocol.toUpperCase(), ' ', h('span', { className: 'rl-sep' }, '/'), ' ',
                    `${formatHost(account.host)}:${account.port}`,
                    account.username === '' ? null : h(React.Fragment, null,
                      ' ', h('span', { className: 'rl-sep' }, '/'), ' ', account.username)),
                  h('div', { className: `rl-health ${testing ? 'idle' : badge.cls}`, 'aria-live': 'polite' },
                    h('i', { className: 'rl-dot' }),
                    h('b', null, testing ? '测试中…' : badge.text),
                    !testing && account.test !== null && account.test !== undefined ? h('span', { className: 'rl-when' }, timeAgo(account.test.testedAt)) : null)),
                h('div', { className: 'rl-acct-actions' },
                  account.isDefault ? null : h('button', { type: 'button', className: 'rl-textbtn', disabled: anyBusy, onClick: () => requestDefault(account) }, '设为默认'),
                  h('button', {
                    type: 'button', className: 'rl-iconbtn', disabled: anyBusy, title: testLabel,
                    'aria-label': testAria,
                    onClick: () => void test(account),
                  }, h(Icon, { name: retry ? 'refresh-outline' : 'activity-outline' })),
                  h('button', {
                    type: 'button', className: 'rl-iconbtn', 'aria-label': `编辑账号 ${account.name}`,
                    onClick: () => go({ name: 'accountEdit', accountId: account.id }),
                  }, h(Icon, { name: 'pencil-outline' })),
                  h('button', {
                    type: 'button', className: 'rl-iconbtn rl-iconbtn-danger', 'aria-label': `删除账号 ${account.name}`, title: '删除账号',
                    disabled: anyBusy,
                    onClick: () => setPendingDelete(account),
                  }, h(Icon, { name: 'trash-outline' }))))
            }))),
    pendingDefault === null ? null : h(ConfirmDialog, {
      title: '设为默认账号？',
      body: `「${pendingDefault.name}」最近一次测试为「${pendingDefault.test?.message ?? '连接失败'}」。设为默认后，所有选择「默认账号」的代理规则会改用它。`,
      confirmLabel: '仍设为默认',
      busy: busy !== '',
      onCancel: () => setPendingDefault(null),
      onConfirm: () => void confirmDefault(),
    }),
    deleteDialog)
}

function AccountEditPage(props) {
  const existing = props.accountId === undefined ? null : props.state.accounts.find(account => account.id === props.accountId)
  if (props.accountId !== undefined && existing === undefined) {
    return h(DialogLayer, { title: '账号不存在', description: '这个账号可能已被删除或配置已更新。', onClose: props.onClose },
      h('div', { className: 'rl-inline-warning' }, '没有找到这个账号，请关闭此窗口后重试。'))
  }
  return h(AccountEditForm, { ...props, existing })
}

function AccountEditForm({ state, existing, busy, run, go, setNotice, onClose }) {
  const first = state.accounts.length === 0
  const initial = useMemo(() => existing === null
    ? { name: '', protocol: 'http', host: '', port: '', username: '', password: '' }
    : { name: existing.name, protocol: existing.protocol, host: existing.host, port: String(existing.port), username: existing.username, password: '' }, [existing])
  const [form, setForm] = useState(initial)
  const [clearPassword, setClearPassword] = useState(false)
  const [makeDefault, setMakeDefault] = useState(existing === null ? first : existing.isDefault)
  const [draftTest, setDraftTest] = useState(null)
  const dirty = useMemo(() => clearPassword || JSON.stringify(form) !== JSON.stringify(initial), [form, initial, clearPassword])
  const isExisting = existing !== null
  const lockedDefault = isExisting ? existing.isDefault : first
  const displayTest = isExisting && !dirty ? existing.test : (isExisting && dirty ? draftTest : draftTest)
  const badge = displayTest === null || displayTest === undefined ? { cls: 'idle', text: '尚未测试' } : testBadge(displayTest)
  const testing = busy === (isExisting ? `test-${existing.id}` : 'testAccountDraft')
  const savedPassword = isExisting && existing.hasPassword

  function update(key, value) {
    if (key === 'password') setClearPassword(false)
    setForm(previous => ({ ...previous, [key]: value }))
    setDraftTest(null)
  }

  function toggleClearPassword() {
    setDraftTest(null)
    if (!clearPassword) setForm(previous => ({ ...previous, password: '' }))
    setClearPassword(!clearPassword)
  }

  async function test() {
    try {
      let value
      if (isExisting && !dirty) {
        value = await run(`test-${existing.id}`, 'testAccount', { id: existing.id })
      } else {
        const account = { ...form, ...(isExisting ? { id: existing.id, password: clearPassword ? null : form.password } : {}) }
        value = await run('testAccountDraft', 'testAccountDraft', { account })
        setDraftTest(value.test ?? null)
      }
      if (isExisting && !dirty && value.test) setDraftTest(null)
    } catch (_error) { /* App shows the failure */ }
  }

  async function submit(event) {
    event.preventDefault()
    if (busy !== '') return
    const payload = { ...form, makeDefault, ...(isExisting ? { id: existing.id, password: clearPassword ? null : form.password } : {}) }
    try {
      const value = await run('saveAccount', 'saveAccount', payload)
      if (value.accountId !== undefined) go({ name: 'accounts' }, isExisting ? '账号设置已保存。' : '账号已添加。')
    } catch (_error) { /* App shows the failure */ }
  }

  const title = isExisting ? '编辑代理账号' : '添加代理账号'
  const desc = isExisting
    ? '修改连接信息，或测试这个账号是否能正常通过代理访问网络。'
    : '填写连接信息；首个账号会自动成为默认账号，保存后可在列表和这里测试连通性。'
  const probeDescription = displayTest === null || displayTest === undefined
    ? '还没有对这个账号做连通性测试。'
    : displayTest.ok
      ? `通过该代理访问 ${PROBE_HOST} · 总耗时 ${formatMs(displayTest.durationMs)}`
      : `通过该代理访问 ${PROBE_HOST} 未成功${typeof displayTest.durationMs === 'number' ? ` · ${formatMs(displayTest.durationMs)}` : ''}`
  const probeTitle = displayTest === null || displayTest === undefined ? '尚未测试' : displayTest.ok ? '连接可用' : (displayTest.message ?? '连接失败')

  return h(DialogLayer, { title, description: desc, onClose },
    h('form', { className: 'rl-form', onSubmit: submit },
      h('div', { className: 'rl-section-label' }, h('span', null, '连接信息'), h('span', { className: 'rl-label-note' }, '仅保存在本机')),
      h('div', { className: 'rl-grid-eq' },
        h('div', { className: 'rl-field' },
          h('label', { className: 'rl-label', htmlFor: 'acct-name' }, '名称'),
          h('input', { className: 'rl-input', id: 'acct-name', name: 'name', type: 'text', value: form.name, autoComplete: 'off', required: true, maxLength: 80, onChange: event => update('name', event.target.value) })),
        h('div', { className: 'rl-field' },
          h('span', { className: 'rl-label', id: 'protocol-label' }, '协议'),
          h('div', { className: 'rl-protocol', role: 'radiogroup', 'aria-labelledby': 'protocol-label' },
            h('label', null, h('input', { className: 'rl-sr', type: 'radio', name: 'protocol', value: 'http', checked: form.protocol === 'http', onChange: () => update('protocol', 'http') }), h('span', null, 'HTTP')),
            h('label', null, h('input', { className: 'rl-sr', type: 'radio', name: 'protocol', value: 'https', checked: form.protocol === 'https', onChange: () => update('protocol', 'https') }), h('span', null, 'HTTPS'))))),
      h('div', { className: 'rl-grid-2' },
        h('div', { className: 'rl-field' },
          h('label', { className: 'rl-label', htmlFor: 'acct-host' }, '地址'),
          h('input', { className: 'rl-input', id: 'acct-host', name: 'host', type: 'text', value: form.host, inputMode: 'url', autoComplete: 'off', spellCheck: false, required: true, onChange: event => update('host', event.target.value) })),
        h('div', { className: 'rl-field' },
          h('label', { className: 'rl-label', htmlFor: 'acct-port' }, '端口'),
          h('input', { className: 'rl-input', id: 'acct-port', name: 'port', type: 'text', value: form.port, inputMode: 'numeric', autoComplete: 'off', required: true, onChange: event => update('port', event.target.value) }))),
      h('div', { className: 'rl-grid-eq' },
        h('div', { className: 'rl-field' },
          h('label', { className: 'rl-label rl-label-inline', htmlFor: 'acct-user' }, '用户名 ', h('span', { className: 'rl-label-note' }, '可选')),
          h('input', { className: 'rl-input', id: 'acct-user', name: 'username', type: 'text', value: form.username, autoComplete: 'off', spellCheck: false, onChange: event => update('username', event.target.value) })),
        h('div', { className: 'rl-field' },
          h('div', { className: 'rl-passrow' },
            h('label', { className: 'rl-label rl-label-inline', htmlFor: 'acct-pass' }, '密码 ',
              h('span', { className: 'rl-label-note' }, savedPassword ? (clearPassword ? '保存后清除' : '已保存') : '可选')),
            savedPassword ? h('button', { type: 'button', className: 'rl-inline-link', onClick: toggleClearPassword }, clearPassword ? '撤销清除' : '清除已保存密码') : null),
          h('input', { className: 'rl-input', id: 'acct-pass', name: 'password', type: 'password', value: form.password, autoComplete: 'new-password', placeholder: savedPassword ? (clearPassword ? '保存后清除已保存的密码' : '已保存 · 留空不修改') : '', onChange: event => update('password', event.target.value) }))),
      h('div', { className: 'rl-section-label' },
        h('span', null, '连通性'),
        h('span', { className: 'rl-label-note' }, dirty && isExisting ? '当前填写内容 · 尚未保存' : displayTest ? timeAgo(displayTest.testedAt) : '尚未测试')),
      h('div', { className: `rl-probe ${badge.cls}` },
        h('span', { className: 'rl-probe-icon' }, h(Icon, { name: 'activity-outline' })),
        h('div', { className: 'rl-probe-main' }, h('strong', null, probeTitle), h('span', null, probeDescription)),
        h('button', { type: 'button', className: 'rl-btn rl-btn-secondary rl-btn-sm', disabled: busy !== '', onClick: () => void test() },
          h(Icon, { name: 'refresh-outline', small: true }), testing ? '测试中…' : displayTest ? '重新测试' : '测试')),
      h('label', { className: `rl-checkrow${lockedDefault ? ' is-disabled' : ''}` },
        h('span', { className: 'rl-checkcopy' },
          h('strong', null, '设为默认账号'),
          h('small', null,
            isExisting && existing.isDefault
              ? '默认账号必选，不能直接取消；将其他账号设为默认即可转移。'
              : first
                ? '首个账号会自动成为默认账号。代理规则选择「默认账号」时会使用它。'
                : '默认账号必选；设为默认后，所有选择「默认账号」的代理规则会改用它。')),
        h('input', { className: 'rl-sr', type: 'checkbox', name: 'make-default', checked: lockedDefault ? true : makeDefault, disabled: lockedDefault, onChange: event => setMakeDefault(event.target.checked) }),
        h('span', { className: 'rl-switch', 'aria-hidden': true })),
      h('div', { className: 'rl-form-actions' },
        h('div', { className: 'rl-form-actions-right' },
          h('button', { type: 'button', className: 'rl-btn rl-btn-secondary', disabled: busy !== '', onClick: onClose }, '取消'),
          h('button', { type: 'submit', className: 'rl-btn rl-btn-primary', disabled: busy !== '' }, busy === 'saveAccount' ? '保存中…' : isExisting ? '保存更改' : '添加账号')))))
}

/**
 * Keeps the form's original bordered select-like trigger, but replaces the
 * browser-native OS popup with a DSH-style fixed menu surface (4px padding,
 * 34px rows, trailing selected check). Keyboard focus stays on the trigger
 * using the combobox + listbox pattern.
 */
function RuleAccountPicker({ id, value, accounts, defaultName, onChange, describedBy, includeAll = false, matchWidth = false }) {
  const uid = useId()
  const listId = `${uid}-listbox`
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [placement, setPlacement] = useState(null)
  const comboRef = useRef(null)
  const triggerRef = useRef(null)
  const menuRef = useRef(null)
  const options = useMemo(() => [
    ...(includeAll ? [{ value: 'all', label: '全部账号' }] : []),
    { value: 'default', label: defaultName === null ? '默认账号（尚未设置）' : `默认账号（${defaultName}）` },
    ...accounts.map(account => ({ value: account.id, label: account.name })),
  ], [accounts, defaultName, includeAll])
  const selected = options.find(option => option.value === value) ?? options[0]

  function openMenu(index = options.findIndex(option => option.value === value)) {
    triggerRef.current?.focus({ preventScroll: true })
    setActiveIndex(index < 0 ? 0 : index)
    setOpen(true)
  }

  function choose(nextValue) {
    setOpen(false)
    onChange(nextValue)
  }

  useEffect(() => {
    if (!open) return undefined
    const onPointerDown = event => {
      if (comboRef.current !== null && !comboRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [open])

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null)
      return undefined
    }
    const update = () => {
      const trigger = triggerRef.current
      const menu = menuRef.current
      if (trigger === null || menu === null) return
      const rect = trigger.getBoundingClientRect()
      const vw = window.innerWidth
      const vh = window.innerHeight
      const margin = 12
      const gap = 4
      const width = Math.min(matchWidth ? rect.width : menu.offsetWidth, Math.max(0, vw - margin * 2))
      const naturalHeight = menu.scrollHeight
      const below = vh - rect.bottom - gap - margin
      const above = rect.top - gap - margin
      const placeBelow = below >= Math.min(naturalHeight, 272) || below >= above
      const maxHeight = Math.max(84, Math.min(272, placeBelow ? below : above))
      const top = placeBelow
        ? rect.bottom + gap
        : Math.max(margin, rect.top - gap - Math.min(naturalHeight, maxHeight))
      const left = Math.max(margin, Math.min(rect.left, Math.max(margin, vw - margin - width)))
      setPlacement(previous => previous !== null
        && previous.top === top && previous.left === left
        && previous.maxHeight === maxHeight && previous.minWidth === width && previous.width === width
        ? previous
        : { top, left, maxHeight, minWidth: matchWidth ? 0 : width, ...(matchWidth ? { width } : {}) })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, options.length, matchWidth])

  function onKeyDown(event) {
    const key = event.key
    if (key === 'Escape') {
      if (!open) return
      event.preventDefault()
      event.stopPropagation()
      setOpen(false)
      return
    }
    if (key === 'Tab') {
      if (open) setOpen(false)
      return
    }
    if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ' || key === 'Spacebar') {
      event.preventDefault()
      if (!open) {
        openMenu(key === 'ArrowUp' ? options.length - 1 : undefined)
        return
      }
      if (key === 'ArrowDown') setActiveIndex(index => (index + 1) % options.length)
      else if (key === 'ArrowUp') setActiveIndex(index => (index - 1 + options.length) % options.length)
      else if (key === 'Home') setActiveIndex(0)
      else if (key === 'End') setActiveIndex(options.length - 1)
      else choose((options[activeIndex] ?? options[0]).value)
      return
    }
    if (!open) return
    if (key === 'Home') {
      event.preventDefault()
      setActiveIndex(0)
    } else if (key === 'End') {
      event.preventDefault()
      setActiveIndex(options.length - 1)
    }
  }

  return h('div', { className: 'rl-combo', ref: comboRef },
    h('button', {
      id,
      ref: triggerRef,
      type: 'button',
      className: `rl-picker${open ? ' is-open' : ''}`,
      role: 'combobox',
      'aria-haspopup': 'listbox',
      'aria-expanded': open,
      'aria-controls': open ? listId : undefined,
      'aria-activedescendant': open ? `${uid}-option-${activeIndex}` : undefined,
      'aria-describedby': describedBy,
      title: selected.label,
      onClick: () => { if (open) setOpen(false); else openMenu() },
      onKeyDown,
    },
    h('span', { className: 'rl-picker-label' }, selected.label),
    h('span', { className: 'rl-picker-chevron', 'aria-hidden': true },
      h(Icon, { name: 'chevron-down-outline', small: true }))),
    open ? h('div', {
      ref: menuRef,
      id: listId,
      className: 'rl-picker-menu',
      role: 'listbox',
      'aria-label': '代理账号',
      style: placement === null ? { visibility: 'hidden', top: 0, left: 0, minWidth: 144, maxHeight: 272 } : placement,
    }, options.map((option, index) => h('button', {
      key: option.value,
      id: `${uid}-option-${index}`,
      type: 'button',
      role: 'option',
      tabIndex: -1,
      className: `rl-picker-option${index === activeIndex ? ' is-active' : ''}${option.value === value ? ' is-selected' : ''}`,
      'aria-selected': option.value === value,
      onMouseDown: event => event.preventDefault(),
      onMouseEnter: () => setActiveIndex(index),
      onClick: () => choose(option.value),
    },
    h('span', { className: 'rl-picker-optionlabel' }, option.label),
    h('span', { className: 'rl-picker-check', 'aria-hidden': true },
      option.value === value ? h(Icon, { name: 'check-outline', small: true }) : null)))) : null)
}

function DomainEditPage({ state, view, busy, run, go, setNotice, onClose, draftStore }) {
  const original = view.original ?? null
  const isEdit = original !== null
  // Keep the add-mode draft in App while the user checks the other tab. The
  // edit dialog never reads or clears this store.
  const savedDraft = isEdit ? null : (draftStore?.current?.domain ?? null)
  const [domain, setDomain] = useState(savedDraft?.domain ?? original?.domain ?? '')
  const [exit, setExit] = useState(savedDraft?.exit ?? original?.exit ?? 'proxy')
  const [mode, setMode] = useState(savedDraft?.mode ?? original?.mode ?? 'priority')
  const [accountChoice, setAccountChoice] = useState(savedDraft?.accountChoice ?? original?.accountId ?? 'default')
  const selectedAccountValue = accountChoice === 'default' || state.accounts.some(account => account.id === accountChoice)
    ? accountChoice
    : 'default'

  useEffect(() => {
    if (isEdit || !draftStore) return
    draftStore.current.domain = { domain, exit, mode, accountChoice }
  }, [domain, exit, mode, accountChoice, isEdit, draftStore])

  const title = isEdit ? '编辑域名规则' : '新增域名'
  const desc = isEdit ? '命中该域名的请求按以下规则选择出口。' : '手动添加域名，或从文件 / 文本批量导入。'
  const provenance = isEdit ? sourceNote(original) : null
  const defaultName = state.defaultAccountName
  const chosenAccount = selectedAccountValue === 'default'
    ? null
    : state.accounts.find(account => account.id === selectedAccountValue) ?? null
  const missingFixedProxyAccount = exit === 'proxy' && mode === 'fixed' && state.accounts.length === 0

  const modeHelp = mode === 'priority'
    ? '优先：主出口失败或过慢时，自动回退到另一类出口。'
    : '固定：只走主出口；失败也不回退到另一类出口。'
  let accountHelp
  if (selectedAccountValue === 'default') {
    const none = state.accounts.length === 0
    accountHelp = mode === 'priority'
      ? (none ? '尚未配置代理账号：沿用原有自动代理发现；失败后回退直连。' : '先使用默认账号走代理；失败后回退直连。默认账号转移后会自动跟随。')
      : '只使用默认账号，不自动回退；更改默认账号后这条规则会使用新的默认账号。'
  } else {
    accountHelp = mode === 'priority'
      ? '先使用指定账号走代理；即使选择了「优先」，该账号失败后也会回退直连，但不会切换到其他代理账号。'
      : '只使用这个指定账号，不自动回退，也不会随默认账号变化。'
  }

  let exitNote
  if (exit === 'direct' && mode === 'priority') {
    exitNote = h('div', { className: 'rl-provenance' },
      h(Icon, { name: 'activity-outline', small: true }),
      h('span', null, h('strong', null, '直连优先'), ' · 先走直连，失败后自动回退代理；回退使用默认账号', defaultName === null ? '（尚未设置）' : `「${defaultName}」`, '。'))
  } else if (exit === 'direct') {
    exitNote = h('div', { className: 'rl-provenance' },
      h(Icon, { name: 'info-circle-outline', small: true }),
      h('span', null, h('strong', null, '固定直连'), ' · 只走直连，不会自动回退到代理。'))
  } else if (mode === 'priority') {
    exitNote = chosenAccount === null
      ? h('div', { className: 'rl-provenance' },
        h(Icon, { name: 'activity-outline', small: true }),
        h('span', null, h('strong', null, '代理优先'), ' · 先使用默认账号走代理，失败后自动回退直连。'))
      : h('div', { className: 'rl-provenance' },
        h(Icon, { name: 'activity-outline', small: true }),
        h('span', null, h('strong', null, '代理优先 · 指定账号'), ` · 先使用「${chosenAccount.name}」走代理，失败后自动回退直连，不会切换到其他代理账号。`))
  } else {
    exitNote = chosenAccount === null
      ? h('div', { className: 'rl-provenance' },
        h(Icon, { name: 'plug-outline', small: true }),
        h('span', null, h('strong', null, '固定代理'), ' · 只使用默认账号走代理，不自动回退直连；默认账号变更后会跟随新的默认账号。'))
      : h('div', { className: 'rl-provenance' },
        h(Icon, { name: 'plug-outline', small: true }),
        h('span', null, h('strong', null, '固定代理 · 指定账号'), ` · 只使用「${chosenAccount.name}」走代理，不自动回退直连，也不会切换到其他账号。`))
  }

  async function submit(event) {
    event.preventDefault()
    if (busy !== '' || missingFixedProxyAccount) return
    const payload = { domain, exit, mode }
    if (isEdit) payload.original = { domain: original.domain }
    if (exit === 'proxy') payload.accountId = selectedAccountValue === 'default' ? null : selectedAccountValue
    try {
      const value = await run('saveRule', 'saveRule', payload)
      if (value.rule !== undefined) {
        if (!isEdit) clearAddDraft(draftStore)
        go({ name: 'list' }, isEdit ? '规则已保存。' : '规则已添加。')
      }
    } catch (_error) { /* App shows the failure */ }
  }

  function closeDialog() {
    if (!isEdit) clearAddDraft(draftStore)
    onClose()
  }

  return h(DialogLayer, { title, description: desc, onClose: closeDialog },
    !isEdit ? h('nav', { className: 'rl-addtabs', 'aria-label': '新增方式' },
      h('button', { type: 'button', className: 'rl-addtab on', 'aria-current': 'page' }, '单个添加'),
      h('button', { type: 'button', className: 'rl-addtab', onClick: () => go({ name: 'import' }) }, '批量导入')) : null,
    h('form', { className: 'rl-form', onSubmit: submit },
      h('div', { className: 'rl-field' },
        h('label', { className: 'rl-label', htmlFor: 'domain-name' }, '域名'),
        h('input', { className: 'rl-input', id: 'domain-name', name: 'domain', type: 'text', value: domain, autoComplete: 'off', spellCheck: false, placeholder: 'example.com', required: true, onChange: event => setDomain(event.target.value) }),
        h('span', { className: 'rl-help' }, '支持域名或子域名；同一域名只能有一条规则；父子域名按更长后缀优先。')),
      h('div', { className: 'rl-grid-eq' },
        h('div', { className: 'rl-field' },
          h('span', { className: 'rl-label', id: 'exit-label' }, '出口类型'),
          h('div', { className: 'rl-protocol', role: 'radiogroup', 'aria-labelledby': 'exit-label' },
            h('label', null,
              h('input', { className: 'rl-sr', type: 'radio', name: 'exit', value: 'direct', checked: exit === 'direct', onChange: () => setExit('direct') }),
              h('span', null, '直连')),
            h('label', null,
              h('input', { className: 'rl-sr', type: 'radio', name: 'exit', value: 'proxy', checked: exit === 'proxy', onChange: () => setExit('proxy') }),
              h('span', null, '代理')))),
        h('div', { className: 'rl-field' },
          h('span', { className: 'rl-label', id: 'mode-label' }, '回退策略'),
          h('div', { className: 'rl-protocol', role: 'radiogroup', 'aria-labelledby': 'mode-label' },
            h('label', null,
              h('input', { className: 'rl-sr', type: 'radio', name: 'mode', value: 'priority', checked: mode === 'priority', onChange: () => setMode('priority') }),
              h('span', null, '优先')),
            h('label', null,
              h('input', { className: 'rl-sr', type: 'radio', name: 'mode', value: 'fixed', checked: mode === 'fixed', onChange: () => setMode('fixed') }),
              h('span', null, '固定'))))),
      h('span', { className: 'rl-help' }, modeHelp),
      exit === 'proxy' ? h('div', { className: 'rl-field' },
        h('label', { className: 'rl-label', htmlFor: 'rule-account' }, '代理账号'),
        h(RuleAccountPicker, {
          id: 'rule-account',
          value: selectedAccountValue,
          accounts: state.accounts,
          defaultName,
          onChange: setAccountChoice,
          describedBy: 'rule-account-help',
        }),
        h('span', { className: 'rl-help', id: 'rule-account-help' }, accountHelp),
        missingFixedProxyAccount ? h('p', { className: 'rl-inline-warning' }, '还没有代理账号；「固定代理」需要先添加账号。可以先保存为「优先」，或到账号页添加账号。') : null) : null,
      exitNote,
      provenance === null ? null : h('div', { className: 'rl-provenance' },
        h(Icon, { name: 'cpu-outline', small: true }),
        h('span', null, provenance)),
      h('div', { className: 'rl-form-actions' },
        h('div', { className: 'rl-form-actions-right' },
          h('button', { type: 'button', className: 'rl-btn rl-btn-secondary', disabled: busy !== '', onClick: closeDialog }, '取消'),
          h('button', { type: 'submit', className: 'rl-btn rl-btn-primary', disabled: busy !== '' || missingFixedProxyAccount }, busy === 'saveRule' ? '保存中…' : '保存规则')))))
}

function ImportPage({ state, view, busy, run, go, setNotice, onClose, draftStore }) {
  const savedDraft = draftStore?.current?.import ?? null
  const [text, setText] = useState(savedDraft?.text ?? '')
  const [format, setFormat] = useState(savedDraft?.format === 'json' ? 'json' : 'text')
  const [fileName, setFileName] = useState(savedDraft?.fileName ?? null)
  const [exit, setExit] = useState(savedDraft?.exit === 'direct' ? 'direct' : 'proxy')
  const [mode, setMode] = useState(savedDraft?.mode === 'fixed' ? 'fixed' : 'priority')
  const [accountChoice, setAccountChoice] = useState(savedDraft?.accountChoice ?? 'default')
  const [dragging, setDragging] = useState(false)
  const [preview, setPreview] = useState(null)
  const [previewError, setPreviewError] = useState(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const defaultName = state.defaultAccountName
  const selectedAccountValue = accountChoice === 'default' || state.accounts.some(account => account.id === accountChoice)
    ? accountChoice
    : 'default'
  const chosenAccount = selectedAccountValue === 'default'
    ? null
    : state.accounts.find(account => account.id === selectedAccountValue) ?? null
  const missingFixedProxyAccount = exit === 'proxy' && mode === 'fixed' && state.accounts.length === 0
  const jsonMode = format === 'json'

  useEffect(() => {
    if (!draftStore) return
    draftStore.current.import = { text, format, fileName, exit, mode, accountChoice }
  }, [text, format, fileName, exit, mode, accountChoice, draftStore])

  async function loadFile(candidate) {
    if (!candidate) return
    if (candidate.size > 1_000_000) {
      setPreviewError('文件超过 1 MB，无法预览。')
      return
    }
    const lower = candidate.name.toLowerCase()
    const nextFormat = lower.endsWith('.json') ? 'json' : lower.endsWith('.txt') ? 'text' : null
    if (nextFormat === null) {
      setPreviewError('仅支持 .json 或 .txt 文件。')
      return
    }
    try {
      const content = await candidate.text()
      setText(content)
      setFormat(nextFormat)
      setFileName(candidate.name)
      setPreviewError(null)
    } catch (_error) {
      setPreviewError('无法读取所选文件，请重试。')
    }
  }

  function clearFile() {
    // Keep the loaded text (and whether it is JSON) so it can still be edited
    // and imported after removing the file reference.
    setFileName(null)
    setPreviewError(null)
  }

  function changeText(value) {
    setText(value)
    // Pasting/export JSON arrays is detected from the content; a malformed
    // .json file keeps JSON mode until its text is edited into plain domains.
    const trimmed = value.trim()
    setFormat(trimmed.startsWith('[') || trimmed.startsWith('{') ? 'json' : 'text')
  }

  const importAccountId = exit === 'proxy' && selectedAccountValue !== 'default' ? selectedAccountValue : null

  useEffect(() => {
    if (text.trim() === '') {
      setPreview(null)
      setPreviewError(null)
      setPreviewLoading(false)
      return undefined
    }
    if (missingFixedProxyAccount) {
      setPreview(null)
      setPreviewError('还没有代理账号；固定代理需要先添加账号。可以先选择「优先」，或到账号页添加账号。')
      setPreviewLoading(false)
      return undefined
    }
    const controller = new AbortController()
    setPreviewLoading(true)
    setPreviewError(null)
    const timer = setTimeout(async () => {
      try {
        const value = await api('previewImport', { text, format, exit, mode, accountId: importAccountId }, controller.signal)
        if (!controller.signal.aborted) {
          setPreview(value.preview ?? null)
          setPreviewError(null)
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setPreview(null)
          setPreviewError(error.message)
        }
      } finally {
        if (!controller.signal.aborted) setPreviewLoading(false)
      }
    }, 220)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [text, format, exit, mode, importAccountId, missingFixedProxyAccount])

  const summary = preview?.summary ?? null

  async function submitImport() {
    if (busy !== '' || missingFixedProxyAccount || preview === null || summary === null || summary.new === 0) return
    try {
      const value = await run('applyImport', 'applyImport', { text, format, exit, mode, accountId: importAccountId })
      if (value.state === undefined) return
      clearAddDraft(draftStore)
      go({ name: 'list' }, `已导入 ${value.imported} 个域名。`)
    } catch (_error) { /* App shows the failure */ }
  }

  let accountHelp
  if (selectedAccountValue === 'default') {
    const none = state.accounts.length === 0
    accountHelp = mode === 'priority'
      ? (none ? '尚未配置代理账号：沿用原有自动代理发现；失败后回退直连。' : '先使用默认账号走代理；失败后回退直连。默认账号转移后，导入的新规则会自动跟随。')
      : '只使用默认账号，不自动回退；更改默认账号后，导入的新规则会使用新的默认账号。'
  } else {
    accountHelp = mode === 'priority'
      ? '先使用指定账号走代理；失败后回退直连，不会切换到其他代理账号。'
      : '只使用这个指定账号，不自动回退，也不会随默认账号变化。'
  }

  let exitNote
  if (exit === 'direct' && mode === 'priority') {
    exitNote = h('div', { className: 'rl-provenance', id: 'import-provenance', role: 'status', 'aria-live': 'polite' },
      h(Icon, { name: 'activity-outline', small: true }),
      h('span', null, h('strong', null, '直连优先'), ' · 新增规则先走直连，失败后回退默认账号', defaultName === null ? '（尚未设置）' : `「${defaultName}」`, '代理。'))
  } else if (exit === 'direct') {
    exitNote = h('div', { className: 'rl-provenance', id: 'import-provenance', role: 'status', 'aria-live': 'polite' },
      h(Icon, { name: 'info-circle-outline', small: true }),
      h('span', null, h('strong', null, '固定直连'), ' · 新增规则只走直连，不会回退到代理。'))
  } else if (mode === 'priority' && chosenAccount === null) {
    exitNote = h('div', { className: 'rl-provenance', id: 'import-provenance', role: 'status', 'aria-live': 'polite' },
      h(Icon, { name: 'activity-outline', small: true }),
      h('span', null, h('strong', null, '代理优先'), ' · 新增规则使用默认账号', defaultName === null ? '（尚未设置）' : `「${defaultName}」`, '；失败后回退直连。'))
  } else if (mode === 'priority') {
    exitNote = h('div', { className: 'rl-provenance', id: 'import-provenance', role: 'status', 'aria-live': 'polite' },
      h(Icon, { name: 'activity-outline', small: true }),
      h('span', null, h('strong', null, '代理优先 · 指定账号'), ` · 新增规则使用「${chosenAccount.name}」；失败后回退直连，不切换账号。`))
  } else if (chosenAccount === null) {
    exitNote = h('div', { className: 'rl-provenance', id: 'import-provenance', role: 'status', 'aria-live': 'polite' },
      h(Icon, { name: 'plug-outline', small: true }),
      h('span', null, h('strong', null, '固定代理'), ' · 新增规则只使用默认账号', defaultName === null ? '（尚未设置）' : `「${defaultName}」`, '；不自动回退。'))
  } else {
    exitNote = h('div', { className: 'rl-provenance', id: 'import-provenance', role: 'status', 'aria-live': 'polite' },
      h(Icon, { name: 'plug-outline', small: true }),
      h('span', null, h('strong', null, '固定代理 · 指定账号'), ` · 新增规则只使用「${chosenAccount.name}」；不自动回退，不随默认账号变化。`))
  }

  function closeDialog() {
    clearAddDraft(draftStore)
    onClose()
  }

  return h(DialogLayer, {
    title: '新增域名',
    description: '手动添加域名，或从文件 / 文本批量导入。',
    onClose: closeDialog,
    dialogClassName: 'rl-import-dialog',
  },
  h('nav', { className: 'rl-addtabs', 'aria-label': '新增方式' },
    h('button', { type: 'button', className: 'rl-addtab', onClick: () => go({ name: 'domainEdit' }) }, '单个添加'),
    h('button', { type: 'button', className: 'rl-addtab on', 'aria-current': 'page' }, '批量导入')),
  h('form', { className: 'rl-form rl-import-form', onSubmit: event => { event.preventDefault(); void submitImport() } },
    h('input', {
      className: 'rl-sr',
      id: 'list-file',
      type: 'file',
      accept: '.json,.txt',
      onChange: event => {
        const selected = event.target.files && event.target.files[0]
        event.target.value = ''
        if (selected) void loadFile(selected)
      },
    }),
    h('label', {
      className: `rl-drop rl-import-drop${dragging ? ' is-dragging' : ''}`,
      htmlFor: 'list-file',
      onDragOver: event => { event.preventDefault(); setDragging(true) },
      onDragEnter: event => { event.preventDefault(); setDragging(true) },
      onDragLeave: () => setDragging(false),
      onDrop: event => {
        event.preventDefault()
        setDragging(false)
        void loadFile(event.dataTransfer?.files?.[0])
      },
    },
    h('span', { className: 'rl-drop-ic' }, h(Icon, { name: 'upload-outline' })),
    h('span', { className: 'rl-drop-copy' },
      h('strong', null, fileName === null ? ['拖入清单文件，或 ', h('b', { key: 'choose' }, '选择文件')] : `已选择 ${fileName}`),
      h('small', null, fileName === null ? '支持导出生成的 .json 域名数组，或 .txt 每行一个域名' : '也可以移除文件后改用下方文本内容'))),
    fileName === null ? null : h('div', { className: 'rl-file-row' },
      h('span', null, `当前使用文件内容（${jsonMode ? 'JSON 域名数组' : 'TXT 域名列表'}）`),
      h('button', { type: 'button', className: 'rl-inline-link', onClick: clearFile }, '移除文件')),
    h('div', { className: 'rl-field' },
      h('label', { className: 'rl-label', htmlFor: 'list-text' }, '或粘贴域名清单',
        h('span', { className: 'rl-label-note' }, '每行一个，或 JSON 域名数组')),
      h('textarea', {
        className: 'rl-textarea rl-import-textarea',
        id: 'list-text',
        name: 'domains',
        rows: 3,
        spellCheck: false,
        value: text,
        placeholder: 'crates.io\ndocs.rs\ngitee.com',
        onChange: event => changeText(event.target.value),
      })),
    h('div', { className: 'rl-grid-eq' },
      h('div', { className: 'rl-field' },
        h('span', { className: 'rl-label', id: 'import-exit-label' }, '出口类型'),
        h('div', { className: 'rl-protocol', role: 'radiogroup', 'aria-labelledby': 'import-exit-label' },
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'import-exit', value: 'direct', checked: exit === 'direct', onChange: () => setExit('direct') }),
            h('span', null, '直连')),
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'import-exit', value: 'proxy', checked: exit === 'proxy', onChange: () => setExit('proxy') }),
            h('span', null, '代理')))),
      h('div', { className: 'rl-field' },
        h('span', { className: 'rl-label', id: 'import-mode-label' }, '回退策略'),
        h('div', { className: 'rl-protocol', role: 'radiogroup', 'aria-labelledby': 'import-mode-label' },
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'import-mode', value: 'priority', checked: mode === 'priority', onChange: () => setMode('priority') }),
            h('span', null, '优先')),
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'import-mode', value: 'fixed', checked: mode === 'fixed', onChange: () => setMode('fixed') }),
            h('span', null, '固定'))))),
    exit === 'proxy' ? h('div', { className: 'rl-field' },
      h('span', { className: 'rl-label', id: 'import-account-label' }, '代理账号'),
      h(RuleAccountPicker, {
        id: 'import-account-picker',
        value: selectedAccountValue,
        accounts: state.accounts,
        defaultName,
        onChange: setAccountChoice,
        describedBy: 'import-account-help',
        matchWidth: true,
      }),
      h('span', { className: 'rl-help', id: 'import-account-help' }, accountHelp),
      missingFixedProxyAccount ? h('p', { className: 'rl-inline-warning' }, '还没有代理账号；「固定代理」需要先添加账号。可以先选择「优先」，或到账号页添加账号。') : null) : null,
    exitNote,
    previewError === null ? null : h('p', { className: 'rl-inline-warning', id: 'import-error', role: 'alert' }, previewError),
    h('p', { className: 'rl-fine' },
      h(Icon, { name: 'lock-outline', small: true }),
      h('span', null, '仅新增域名并按上方同一组条件创建规则；已有同名规则保持不变，也不会导入账号或密码。')),
    h('div', { className: 'rl-form-actions' },
      h('div', { className: 'rl-form-actions-right' },
        h('button', { type: 'button', className: 'rl-btn rl-btn-secondary', disabled: busy !== '', onClick: closeDialog }, '取消'),
        h('button', {
          type: 'submit',
          className: 'rl-btn rl-btn-primary',
          disabled: busy !== '' || missingFixedProxyAccount || previewLoading || previewError !== null || summary === null || summary.new === 0,
        }, busy === 'applyImport' ? '正在导入…' : `导入 ${summary?.new ?? 0} 个域名`)))))
}

function matchedExportRules(rules, { exit, mode, account }) {
  return rules.filter(rule => {
    if (exit !== 'all' && rule.exit !== exit) return false
    if (mode !== 'all' && rule.mode !== mode) return false
    // Direct export hides and ignores the account condition.
    if (exit === 'direct' || account === 'all') return true
    // An account condition selects only proxy rules using that exact choice.
    if (rule.exit !== 'proxy') return false
    return account === 'default' ? rule.accountId === null : rule.accountId === account
  })
}

function ExportPage({ state, view, go, setNotice, onClose }) {
  const [exit, setExit] = useState('all')
  const [mode, setMode] = useState('all')
  const [account, setAccount] = useState('all')
  const included = matchedExportRules(state.rules, { exit, mode, account })
  const proxyCount = included.filter(rule => rule.exit === 'proxy').length
  const directCount = included.length - proxyCount
  const domains = included.map(rule => rule.domain)
  const json = JSON.stringify(domains, null, 2)
  const empty = domains.length === 0
  const allFilters = exit === 'all' && mode === 'all' && account === 'all'
  const chosenAccount = account === 'all'
    ? null
    : account === 'default'
      ? null
      : state.accounts.find(accountItem => accountItem.id === account) ?? null
  let accountHelp = '选择具体账号时，只保留使用该账号的代理规则。'
  if (account === 'default') accountHelp = '只筛选「代理账号」设为「默认账号」的代理规则；显式指定的同名账号与直连规则不包含在内。'
  else if (account !== 'all') accountHelp = `只筛选在规则中明确指定「${chosenAccount?.name ?? ''}」的代理规则；跟随默认账号的规则不包含在内。`

  async function copy() {
    if (empty) return
    try {
      await navigator.clipboard.writeText(json)
      setNotice({ kind: 'ok', text: '已复制域名 JSON。' })
    } catch (_error) {
      setNotice({ kind: 'error', text: '复制失败，请手动选择 JSON 内容复制。' })
    }
  }

  function download() {
    if (empty) return
    try {
      const blob = new Blob([`${json}\n`], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'search-relay-domains.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 5_000)
      setNotice({ kind: 'ok', text: '已开始下载 JSON 文件。' })
    } catch (_error) {
      setNotice({ kind: 'error', text: '下载失败，请重试或手动复制。' })
    }
  }

  return h(DialogLayer, {
    title: '导出清单',
    description: exit === 'direct'
      ? '按回退策略筛选直连规则；只导出匹配规则的域名，用于之后带条件批量导入。'
      : '按出口类型、回退策略和代理账号筛选规则；只导出域名，导入时再统一设置条件。',
    onClose,
    dialogClassName: 'rl-export-dialog',
  },
  h('form', { className: 'rl-form rl-export-form', onSubmit: event => { event.preventDefault(); download() } },
    h('div', { className: 'rl-grid-eq' },
      h('div', { className: 'rl-field' },
        h('span', { className: 'rl-label', id: 'export-exit-label' }, '出口类型'),
        h('div', { className: 'rl-protocol', role: 'radiogroup', 'aria-labelledby': 'export-exit-label' },
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'export-exit', value: 'all', checked: exit === 'all', onChange: () => setExit('all') }),
            h('span', null, '全部')),
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'export-exit', value: 'direct', checked: exit === 'direct', onChange: () => setExit('direct') }),
            h('span', null, '直连')),
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'export-exit', value: 'proxy', checked: exit === 'proxy', onChange: () => setExit('proxy') }),
            h('span', null, '代理')))),
      h('div', { className: 'rl-field' },
        h('span', { className: 'rl-label', id: 'export-mode-label' }, '回退策略'),
        h('div', { className: 'rl-protocol', role: 'radiogroup', 'aria-labelledby': 'export-mode-label' },
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'export-mode', value: 'all', checked: mode === 'all', onChange: () => setMode('all') }),
            h('span', null, '全部')),
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'export-mode', value: 'priority', checked: mode === 'priority', onChange: () => setMode('priority') }),
            h('span', null, '优先')),
          h('label', null,
            h('input', { className: 'rl-sr', type: 'radio', name: 'export-mode', value: 'fixed', checked: mode === 'fixed', onChange: () => setMode('fixed') }),
            h('span', null, '固定'))))),
    h('span', { className: 'rl-help' }, '同时选择多个条件时取交集；每项保持「全部」即可导出完整清单。'),
    exit === 'proxy' || exit === 'all' ? h('div', { className: 'rl-field', id: 'export-account-field' },
      h('span', { className: 'rl-label', id: 'export-account-label' }, '代理账号'),
      h(RuleAccountPicker, {
        id: 'export-account-picker',
        value: account,
        accounts: state.accounts,
        defaultName: state.defaultAccountName,
        onChange: setAccount,
        describedBy: 'export-account-help',
        includeAll: true,
        matchWidth: true,
      }),
      h('span', { className: 'rl-help', id: 'export-account-help' }, accountHelp)) : null,
    h('div', { className: `rl-provenance${empty ? ' is-empty' : ''}`, id: 'export-summary', role: 'status', 'aria-live': 'polite' },
      h(Icon, { name: empty ? 'info-circle-outline' : 'list-check-outline', small: true }),
      empty
        ? h('span', null, h('strong', null, '没有符合条件的规则'), ' · 请放宽或更换上方条件。')
        : h('span', null, `将导出${allFilters ? '全部' : '筛选出的'} `, h('strong', null, `${domains.length} 个域名`), ` · 代理规则 ${proxyCount} 条 / 直连规则 ${directCount} 条`)),
    h('section', { className: 'rl-codebox rl-export-preview', 'aria-label': '导出内容预览' },
      h('div', { className: 'rl-codehead' }, h('strong', null, 'JSON 预览'), h('span', null, `${domains.length} 个域名 · UTF-8`)),
      h('code', { className: 'rl-code', id: 'export-json', tabIndex: 0, 'aria-label': '导出域名 JSON 预览' }, json)),
    h('p', { className: 'rl-fine' },
      h(Icon, { name: 'lock-outline', small: true }),
      h('span', null, '仅导出匹配规则的域名；出口类型、回退策略、代理账号、密码与来源标记不会写入文件。')),
    h('div', { className: 'rl-form-actions' },
      h('span', { className: 'rl-help', id: 'export-footer-hint' }, 'JSON · 仅域名，不含规则配置'),
      h('div', { className: 'rl-form-actions-right' },
        h('button', { type: 'button', className: 'rl-btn rl-btn-secondary', onClick: onClose }, '取消'),
        h('button', { type: 'button', className: 'rl-btn rl-btn-secondary', disabled: empty, onClick: () => void copy() }, h(Icon, { name: 'file-outline', small: true }), '复制 JSON'),
        h('button', { type: 'submit', className: 'rl-btn rl-btn-primary', disabled: empty }, h(Icon, { name: 'download-outline', small: true }), '下载 JSON')))))
}

function SectionIcon({ size = 16 }) {
  return h('svg', {
    viewBox: '0 0 16 16', width: size, height: size, fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.45, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  },
  h('path', { d: 'M2.5 5h8m2.5 0h.5M11.5 3.5 13 5l-1.5 1.5M13.5 11h-8M2.5 11H2m2.5-1.5L3 11l1.5 1.5' }),
  h('path', { d: 'M8 2v2M8 7v2M8 12v2', strokeDasharray: '1 2' }))
}

function App() {
  const [state, setState] = useState(null)
  const [view, setView] = useState({ name: 'list' })
  const [modal, setModal] = useState(null)
  const addDraft = useRef({})
  const [busy, setBusy] = useState('')
  const [notice, setNoticeState] = useState(null)
  const setNotice = useCallback(next => {
    setNoticeState(previous => next === null ? null : { ...next, id: (previous?.id ?? 0) + 1 })
  }, [])
  const [loadError, setLoadError] = useState(null)
  const [loading, setLoading] = useState(true)
  const hasState = useRef(false)
  const rootRef = useRef(null)
  const viewMounted = useRef(false)

  useEffect(() => { hasState.current = state !== null }, [state])

  const load = useCallback(async (quiet = false) => {
    try {
      const value = await api('state')
      if (value.state === undefined) throw new Error('设置接口没有返回状态。')
      setState(value.state)
      setLoadError(null)
      hasState.current = true
    } catch (error) {
      if (!quiet || !hasState.current) setLoadError(error.message ?? '读取渡口设置失败。')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const onFocus = () => { if (hasState.current) void load(true) }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  useEffect(() => {
    if (!viewMounted.current) {
      viewMounted.current = true
      return
    }
    rootRef.current?.querySelector('.rl-page h1')?.focus()
  }, [view])

  const closeModal = useCallback(() => {
    clearAddDraft(addDraft)
    setModal(null)
  }, [])

  const go = useCallback((next, message) => {
    if (next.name === 'list' || next.name === 'accounts') {
      setView(next)
      setModal(null)
    } else {
      setModal(next)
    }
    setNotice(message === undefined || message === null ? null : { kind: 'ok', text: message })
  }, [])

  const run = useCallback(async (key, action, payload = {}) => {
    setBusy(key)
    setNotice(null)
    try {
      const value = await api(action, payload)
      if (value.state !== undefined) setState(value.state)
      return value
    } catch (error) {
      setNotice({ kind: 'error', text: error.message ?? '渡口设置操作失败，请重试。' })
      throw error
    } finally {
      setBusy('')
    }
  }, [])

  let content
  if (loading && state === null) {
    content = h('div', { className: 'rl-page rl-loading' }, h('span', { className: 'rl-spinner' }), '正在读取渡口设置…')
  } else if (state === null) {
    content = h('div', { className: 'rl-page rl-loading' },
      h('div', { className: 'rl-inline-warning' }, loadError ?? '读取渡口设置失败。'),
      h('button', { type: 'button', className: 'rl-btn rl-btn-secondary', onClick: () => { setLoading(true); void load() } }, '重试'))
  } else if (view.name === 'accounts') {
    content = h(AccountsPage, { state, busy, run, go, setNotice })
  } else {
    content = h(ListPage, { state, busy, run, go, setNotice })
  }

  let overlay = null
  if (state !== null && modal !== null) {
    if (modal.name === 'accountEdit') {
      overlay = h(AccountEditPage, { state, accountId: modal.accountId, busy, run, go, setNotice, onClose: closeModal })
    } else if (modal.name === 'domainEdit') {
      overlay = h(DomainEditPage, { state, view: modal, busy, run, go, setNotice, onClose: closeModal, draftStore: addDraft })
    } else if (modal.name === 'import') {
      overlay = h(ImportPage, { state, view: modal, busy, run, go, setNotice, onClose: closeModal, draftStore: addDraft })
    } else if (modal.name === 'export') {
      overlay = h(ExportPage, { state, view: modal, go, setNotice, onClose: closeModal })
    }
  }

  return h('div', { className: 'rl-root', ref: rootRef },
    h('style', null, CSS),
    h('svg', { className: 'rl-sprite', 'aria-hidden': true, dangerouslySetInnerHTML: { __html: SPRITE } }),
    h(Notice, { key: notice?.id ?? 0, notice, onDone: () => setNotice(null) }),
    content,
    overlay)
}

return {
  inject: ['slots'],
  apply(ctx) {
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: 'search-relay',
      order: 60,
      label: '搜索中转',
    }, App))
    ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
      name: 'settings.section.icon',
      id: 'search-relay',
      order: 60,
    }, SectionIcon))
  },
}
