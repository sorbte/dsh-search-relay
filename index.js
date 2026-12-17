/**
 * `dsh-search-relay` Host entry.
 *
 * Registers one `ctx.web` fetch provider (`relay`). The bundle patch pins
 * `web.fetchProvider` to it, so the model-facing `web_fetch` tool transparently
 * gets per-request proxy routing without a process-wide proxy.
 *
 * It also runs a loopback HTTP proxy so commands and scripts the model writes
 * (`git clone`, `pip install`, `curl`, Python `requests`, …) can use the same
 * routing, and announces that proxy through a system-prompt section. That
 * listener is bound to loopback only; it is not exposed on the network.
 *
 * @module dsh-search-relay
 */

import { PROVIDER_ID, normalizeConfig } from './src/config.js'
import { buildAgentTool } from './src/agent-tool.js'
import { createEgress } from './src/egress.js'
import { registerRelayApi } from './src/host-api.js'
import { LocalProxy } from './src/local-proxy.js'
import { RelayManagementError, RelayManager } from './src/manager.js'

/** The `web` service must exist before the provider can register. */
export const inject = ['web']

/** Picker title; provider ids stay stable while titles are display text. */
const PROVIDER_TITLE = 'Search relay (auto proxy)'

/** Picker description: what this backend suits and what it cannot do. */
const PROVIDER_DESCRIPTION = Object.freeze({
  en: 'Chooses direct or proxy egress per request: slow or blocked sites prefer your local proxy, Chinese sites stay direct, and a proxy that is not running falls back to direct automatically. No process-wide proxy; the only listener is a loopback proxy for commands the model runs.',
  zh: '按请求自动选择直连或本地代理：GitHub 等慢站/被墙站优先走代理，国内站点保持直连，代理未开启时自动回退直连。不设置进程级全局代理；唯一的监听是本机 loopback 代理，供模型执行的命令使用。',
})

/** System-prompt section order: after the Web surface facts, before the persona suffix. */
const PROMPT_ORDER = 10_160

/** Build the model-facing note about the loopback proxy. */
function localProxyPrompt(url) {
  return `A local egress proxy runs at ${url}, bound to loopback only. It picks direct or the detected/configured upstream proxy per host and keeps any credentials itself. `
    + `When a command or script you run must download from a slow or blocked site (git clone, pip install, npm install, curl, wget, Python requests), `
    + `route it through this proxy: set HTTPS_PROXY and HTTP_PROXY to ${url} for that command, or pass the tool's own proxy option `
    + `(curl -x, git -c http.proxy=...). Keep loopback and private-network targets direct.`
}

/**
 * Register the relay fetch provider, the loopback proxy, and the prompt note.
 *
 * @param ctx - Host context carrying the `web` service.
 * @param config - the row config from `cordis.patch.yml`.
 */
export function apply(ctx, config) {
  const { config: resolved, warnings } = normalizeConfig(config)
  for (const warning of warnings) ctx.logger.warn(`dsh-search-relay: ${warning}`)

  const relay = createEgress({ config: resolved, logger: ctx.logger })

  // Settings are persisted through the profile's Config editor. The same
  // manager instance serves the settings API and the Agent tool in this plugin
  // lifetime so both callers share validation, conflict checks and probe state.
  const entry = ctx.fiber?.entry
  const tests = new Map()
  const manager = new RelayManager({
    rawConfig: config ?? {},
    tests,
    editConfig: async (change) => {
      const editor = typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined
      if (entry === undefined || editor === undefined) {
        throw new RelayManagementError('unavailable', '当前 profile 无法保存渡口设置（config editor 不可用）。')
      }
      await editor.edit(entry, current => change(current))
    },
  })
  registerRelayApi(ctx, manager)
  ctx.inject(['tools'], (toolCtx) => {
    toolCtx.effect(() => toolCtx.tools.register(buildAgentTool(manager)), 'dsh-search-relay: Agent list tool')
  })

  const provider = {
    id: PROVIDER_ID,
    title: PROVIDER_TITLE,
    description: PROVIDER_DESCRIPTION,
    /** The relay always has a usable route: direct fetching needs no credential. */
    available() {
      return true
    },
    /**
     * Fetch one URL through the smart route.
     *
     * @param request - `{ url }` from the web seam.
     * @param signal - the tool-call cancellation signal.
     * @returns the seam's normalized fetch result.
     */
    async fetch(request, signal) {
      const result = await relay.fetch(request, signal)
      return {
        url: result.finalUrl,
        statusCode: result.statusCode,
        body: result.body,
        truncated: result.truncated,
      }
    },
  }

  ctx.effect(() => ctx.web.registerFetchProvider(provider), 'dsh-search-relay: fetch provider')

  // A loopback proxy gives code the model writes the same routing. It is
  // optional: a listener failure must never take the web provider down.
  let localProxy
  if (resolved.localProxy) {
    const proxy = new LocalProxy({ egress: relay, config: resolved, logger: ctx.logger })
    localProxy = proxy
    ctx.effect(() => {
      proxy.start().catch((error) => {
        ctx.logger.warn(`dsh-search-relay: local proxy failed to start: ${error.message}`)
      })
      return () => { void proxy.stop() }
    }, 'dsh-search-relay: local proxy')

    if (resolved.localProxyPrompt) {
      ctx.inject(['systemPrompt'], (promptCtx) => {
        promptCtx.effect(() => promptCtx.systemPrompt.section({
          name: 'search-relay:local-proxy',
          order: PROMPT_ORDER,
          text: () => {
            const url = localProxy?.url()
            return url === undefined ? '' : localProxyPrompt(url)
          },
        }), 'dsh-search-relay: local proxy prompt')
      })
    }
  }

  const proxyHint = resolved.proxies.length > 0
    ? `${resolved.proxies.length} configured`
    : 'automatic detection (env, system setting, loopback ports)'
  ctx.logger.info(`dsh-search-relay: registered "${PROVIDER_ID}" fetch provider (mode=${resolved.mode}, proxy=${proxyHint})`)
}
