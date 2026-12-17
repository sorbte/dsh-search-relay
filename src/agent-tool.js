/**
 * Agent tool for the unified per-domain rule list.
 *
 * Every rule combines an exit type (`direct` / `proxy`) with a fallback mode
 * (`priority` = may fall back to the other exit, `fixed` = strict). Proxy exits
 * may select the default account or a specific account; a specific-account
 * priority rule still falls back to direct when that account fails.
 *
 * The tool never touches account credentials, default-account selection, or
 * the per-exit permission switches. It calls RelayManager with actor `agent`,
 * so the Agent receives the same validation and persistence path as the UI,
 * plus the relevant "allow Agent editing" check.
 *
 * @module dsh-search-relay/agent-tool
 */

import { RelayManagementError } from './manager.js'

export const AGENT_TOOL_NAME = 'search_relay_manage'

const EXIT_LABEL = { proxy: '代理', direct: '直连' }
const MODE_LABEL = { priority: '优先', fixed: '固定' }

function proxyAccountLabel(rule, state) {
  if (rule.accountId === null) {
    const defaultAccount = state.accounts.find(account => account.isDefault)
    return defaultAccount === undefined ? '默认账号（未设置）' : `默认账号（${defaultAccount.name}）`
  }
  return state.accounts.find(account => account.id === rule.accountId)?.name ?? '账号已缺失'
}

function ruleDescription(rule, state) {
  if (rule.exit === 'direct') {
    return `${MODE_LABEL[rule.mode]} · 直连${rule.mode === 'priority' ? '（失败回退默认账号代理）' : '（固定，不回退）'}`
  }
  const account = proxyAccountLabel(rule, state)
  return `${MODE_LABEL[rule.mode]} · 代理 ${account}${rule.mode === 'priority' ? '（失败回退直连）' : '（固定，不回退）'}`
}

/** A compact human/Agent-readable view of the unified rules and accounts. */
export function formatAgentState(state) {
  const lines = []
  const defaultAccount = state.accounts.find(account => account.isDefault)
  lines.push(`默认账号：${defaultAccount === undefined ? '未设置' : `${defaultAccount.name}（${defaultAccount.id}）`}`)
  if (state.accounts.length > 0) {
    lines.push(`代理账号：${state.accounts.map(account => `${account.name}（${account.id}）`).join('、')}`)
  } else {
    lines.push('代理账号：无（代理优先规则仍可沿用原有代理发现）')
  }
  lines.push(`允许 Agent 编辑：代理出口 ${state.agents.proxy ? '开启' : '关闭'}；直连出口 ${state.agents.direct ? '开启' : '关闭'}`)
  const rules = state.rules ?? []
  lines.push(`域名规则清单（${rules.length}）：`)
  if (rules.length === 0) lines.push('  （空）')
  const shown = rules.slice(0, 120)
  for (const rule of shown) {
    const source = rule.source === 'agent' ? ' · Agent' : ''
    lines.push(`  - ${rule.domain} · ${ruleDescription(rule, state)}${source}`)
  }
  if (rules.length > shown.length) lines.push(`  …另有 ${rules.length - shown.length} 项未列出`)
  return lines.join('\n')
}

function findOriginal(state, args) {
  const domain = args.originalDomain ?? args.domain
  if (typeof domain !== 'string' || domain.trim().length === 0) {
    throw new RelayManagementError('bad_request', '修改或删除规则时需要 originalDomain（或 domain）。')
  }
  const normalized = domain.trim().toLowerCase()
  const rule = (state.rules ?? []).find(candidate => candidate.domain === normalized)
  if (rule === undefined) throw new RelayManagementError('not_found', `没有找到域名规则 ${normalized}。`)
  return { domain: rule.domain }
}

/**
 * Build the registry-ready tool definition without importing a Client or Host
 * package. The output schema is plain JSON Schema supported by DSH.
 */
export function buildAgentTool(manager) {
  const schedule = async (args, action) => {
    try {
      const state = manager.state()
      switch (args.action) {
        case 'list':
          return { ok: true, message: formatAgentState(state) }
        case 'add_rule': {
          const result = await manager.saveRule({
            domain: args.domain,
            exit: args.exit ?? 'proxy',
            mode: args.mode ?? 'priority',
            ...(args.accountId === undefined ? {} : { accountId: args.accountId }),
          }, { actor: 'agent' })
          return { ok: true, message: `已新增 ${result.rule.domain}（${ruleDescription(result.rule, state)}）。当前共 ${manager.state().rules.length} 条。` }
        }
        case 'update_rule': {
          const original = findOriginal(state, args)
          const result = await manager.saveRule({
            original,
            ...(args.domain === undefined ? {} : { domain: args.domain }),
            ...(args.exit === undefined ? {} : { exit: args.exit }),
            ...(args.mode === undefined ? {} : { mode: args.mode }),
            ...(args.accountId === undefined ? {} : { accountId: args.accountId }),
          }, { actor: 'agent' })
          return { ok: true, message: `已更新 ${result.rule.domain}（${ruleDescription(result.rule, manager.state())}）。` }
        }
        case 'remove_rule': {
          const original = findOriginal(state, args)
          const result = await manager.deleteRule({ original }, { actor: 'agent' })
          return { ok: true, message: `已删除 ${result.deleted.domain}（${MODE_LABEL[result.deleted.mode]} · ${EXIT_LABEL[result.deleted.exit]}）。` }
        }
        default:
          return { ok: false, message: `未知 action：${String(args.action)}。可用 action：list、add_rule、update_rule、remove_rule。` }
      }
    } catch (error) {
      if (error instanceof RelayManagementError) return { ok: false, message: error.message }
      throw error
    }
  }

  return {
    name: AGENT_TOOL_NAME,
    description: '管理「渡口 / 搜索中转」共用的单一域名规则清单。先用 action=list 查看当前规则、账号 id、默认账号和「允许 Agent 编辑」开关；随后可 add_rule、update_rule、remove_rule。只能改域名规则，不能修改账号、默认账号或开关本身；代理/直连出口分别受各自的「允许 Agent 编辑」开关约束。每条规则由 exit（direct=直连，proxy=代理）与 mode（priority=优先/可回退，fixed=固定/不回退）正交组成，始终同时有这两个值。exit=proxy 时可用 accountId 指定具体账号，省略、空字符串或 "default" 表示默认账号；指定账号 + priority 仍会在失败后回退直连，只有 fixed 不回退。exit=direct + priority 失败后回退默认账号代理，fixed 则只走直连。修改/删除用 originalDomain 定位；新增默认 mode=priority、exit=proxy。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'add_rule', 'update_rule', 'remove_rule'],
          description: '要执行的操作。先 list，再按需增删改。',
        },
        domain: {
          type: 'string',
          description: 'add_rule 要新增的域名；update_rule 可传修改后的域名（不改可省略）；remove_rule 也可用它代替 originalDomain。',
        },
        originalDomain: {
          type: 'string',
          description: 'update_rule / remove_rule 要定位的原域名。',
        },
        exit: {
          type: 'string',
          enum: ['direct', 'proxy'],
          description: '主出口类型：direct=直连，proxy=代理。与 mode 正交；新增默认 proxy。',
        },
        mode: {
          type: 'string',
          enum: ['priority', 'fixed'],
          description: '回退模式：priority=优先（主出口失败时回退到另一出口），fixed=固定（严格不回退）。新增默认 priority。',
        },
        accountId: {
          type: 'string',
          description: '仅 exit=proxy 时有意义：具体代理账号 id（来自 list）；省略、空字符串或 "default" 表示默认账号。priority 时指定账号失败仍回退直连；fixed 时不回退。',
        },
      },
      required: ['action'],
    },
    timeoutMs: 15_000,
    isConcurrencySafe: () => false,
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          message: { type: 'string' },
        },
        required: ['ok', 'message'],
      },
      render(_args, value) {
        return [{ type: 'text', text: value.message }]
      },
    },
    async execute(args = {}) {
      return schedule(args)
    },
  }
}
