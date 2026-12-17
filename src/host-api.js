/**
 * Owner-only HTTP endpoint used by the settings page.
 *
 * `connection.fetch.register` admits only the signed-in owner peer on an exact
 * route. The handler validates the envelope and delegates every operation to
 * the same RelayManager the Agent tool uses.
 *
 * @module dsh-search-relay/host-api
 */

import { RelayManagementError } from './manager.js'

export const API_PATH = '/api/dsh-search-relay/api'

function errorResponse(error, fallbackStatus = 400) {
  const code = error instanceof RelayManagementError ? error.code : 'failed'
  const message = error instanceof RelayManagementError ? error.message : '渡口设置操作失败，请重试。'
  return Response.json({ ok: false, error: { code, message } }, { status: fallbackStatus })
}

/** Register the settings API when the current profile has a Connection service. */
export function registerRelayApi(ctx, manager) {
  ctx.inject(['connection'], (connectionCtx) => {
    connectionCtx.effect(() => connectionCtx.connection.fetch.register({
      path: API_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: async (request) => {
        let payload
        try {
          payload = await request.json()
        } catch {
          return Response.json({ ok: false, error: { code: 'bad_request', message: '请求内容不是有效的 JSON。' } }, { status: 400 })
        }
        if (payload === null || typeof payload !== 'object' || Array.isArray(payload)
          || typeof payload.action !== 'string' || payload.action.length === 0) {
          return Response.json({ ok: false, error: { code: 'bad_request', message: '缺少 action。' } }, { status: 400 })
        }
        try {
          const value = await manager.executeAction(payload.action, payload, { actor: 'user' })
          return Response.json({ ok: true, value })
        } catch (error) {
          if (!(error instanceof RelayManagementError)) {
            ctx.logger?.warn?.(`dsh-search-relay: settings action ${payload.action} failed: ${error?.message ?? String(error)}`)
          }
          return errorResponse(error)
        }
      },
    }), 'dsh-search-relay: settings API')
  })
}

export { errorResponse }
