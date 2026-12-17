/**
 * Error type shared by the relay's transport, routing, and provider layers.
 *
 * The `web` seam surfaces a provider failure to the model as `Error: <message>`,
 * so the message carries the actionable detail. `code` mirrors the vocabulary of
 * the shipped HTTP fetch provider (`WEB_*`) so logs, hooks, and the model see
 * familiar values.
 *
 * @module dsh-search-relay/errors
 */

/** Stable error codes. */
export const ERROR_CODES = Object.freeze({
  /** The URL could not be parsed, used a non-HTTP(S) scheme, or was too long. */
  invalidUrl: 'WEB_INVALID_URL',
  /** The URL carried credentials or another disallowed ingredient. */
  blockedUrl: 'WEB_BLOCKED_URL',
  /** The response declared more bytes than the configured cap allows. */
  tooLarge: 'WEB_FETCH_TOO_LARGE',
  /** The whole-fetch budget elapsed. */
  timeout: 'WEB_FETCH_TIMEOUT',
  /** The caller's signal aborted the fetch. */
  aborted: 'WEB_ABORTED',
  /** A redirect chain exceeded `maxRedirects`, or carried no usable Location. */
  redirectBlocked: 'WEB_REDIRECT_BLOCKED',
  /** The response media type or charset cannot be represented as text. */
  unsupportedContentType: 'WEB_UNSUPPORTED_CONTENT_TYPE',
  /** Every attempted route failed, or a transport step failed. */
  providerError: 'WEB_PROVIDER_ERROR',
})

/**
 * A relay failure carrying a machine-routable code.
 */
export class RelayError extends Error {
  /**
   * @param code - one of {@link ERROR_CODES}.
   * @param message - the detail shown to the model.
   * @param options - an optional `cause`.
   */
  constructor(code, message, options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'RelayError'
    this.code = code
  }
}

/**
 * Whether a value is a relay error.
 * @param value - the value to test.
 * @returns true for {@link RelayError} instances.
 */
export function isRelayError(value) {
  return value instanceof RelayError
}
