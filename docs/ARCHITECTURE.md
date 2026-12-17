# Architecture

## Problem and constraints

DSH's outbound traffic has one process-wide proxy policy installed at launch from
`HTTPS_PROXY`/`HTTP_PROXY` (`@deepseek-ai/dsh-http-proxy`). That policy is
all-or-nothing: once set, model calls, MCP traffic, web search, and page fetches
all use the same proxy. Users in mainland China need the opposite shape — the
model route and domestic services direct, foreign pages proxied — and toggling a
system-wide proxy client breaks the session.

The relay therefore owns transport for exactly one seam: the `ctx.web` fetch
provider. It never installs a dispatcher and never edits the process environment.
The only listener it creates is a loopback HTTP proxy for model-authored
commands; it is bound to loopback and is optional (`localProxy: false`).

## Extension point

`@deepseek-ai/dsh-web` exposes `ctx.web.registerFetchProvider(provider)`.
`web_fetch` resolves the provider at execution time (`fetchProvider` config, or a
single usable provider). The bundle patch pins `fetchProvider: relay`, and the
plugin registers:

```js
{ id: 'relay', title, description, available() { return true }, fetch(request, signal) }
```

`available()` is a cheap local check and returns true even with no proxy: direct
fetching always works, so the model-facing tool stays registered. Failures are
reported per call as `WEB_*` errors.

## Settings, accounts, and the Agent seam

Version 0.2 adds a management layer around the same router:

- `client.js` (built from `src/ui/app.js`, `base.css`, `extra.css` and `icons.svg`) registers one
  `settings.section` called **搜索中转** (branded 渡口). It never touches the network directly; its
  calls go to the owner-only Host route `POST /api/dsh-search-relay/api`
  (`src/host-api.js`, `ctx.connection.fetch.register` with a buffered JSON body).
- `RelayManager` (`src/manager.js`) owns validation, optimistic config edits,
  secrets redaction, conditioned import preview/apply, pure-domain export filters, and Agent permissions.
  Persistence goes through DSH's `configEditor` on this plugin's profile row; a
  successful edit makes DSH recompose the plugin, after which the client reloads
  `state`. Passwords never appear in `buildState()` (only `hasPassword`), and the
  stored credential is kept when an edit submits an empty password.
- `ctx.inject(['tools'])` registers `search_relay_manage` for the model. It shares
  the same manager so Agent edits receive the same conflict checks and metadata
  as UI edits. It accepts only rule actions and obeys `agentCanEditProxy` /
  `agentCanEditDirect`; accounts, the default account, and the switches remain
  user-only. Agent-written rules are tagged with source `agent`.
- Named accounts become the sole proxy source when present. A proxy rule with
  `accountId: null` uses `defaultAccountId` (the first account is an automatic
  default); a rule naming an account uses that account independently of default
  changes. A priority proxy rule falls back to direct when its selected account
  fails; a fixed rule has no fallback. With no accounts, priority proxy rules
  choosing the default still use detection, while fixed proxy rules require an
  account to be configured. Deleting an account is rejected when any proxy rule
  pins it as `accountId`, or when it is the current default used by a fixed
  proxy rule (`mode: fixed`, `accountId: null`); moving the default re-binds
  those default-account rules and releases the old account.

## Request flow

```text
web_fetch
  └─ ctx.web.fetch({ url }, signal)
       └─ relay provider.fetch()
            ├─ validateTargetUrl()                 // length, scheme, credentials
            ├─ Deadline(requestTimeoutMs, signal)  // whole-fetch budget
            └─ for each hop (redirects ≤ maxRedirects):
                 ├─ SmartEgress.decide(url)
                 │    ├─ rules with mode=fixed, longest suffix → strict direct/proxy(account) plan
                 │    ├─ classifyHost(): override → NO_PROXY → private → priority rules + defaults → strategy
                 │    ├─ priority proxy rule account (specific/default), else account/detection
                 │    ├─ priority proxy → proxy with direct fallback; priority direct → direct with proxy fallback
                 │    ├─ apply host memory (last working route, TTL)
                 │    └─ apply proxy health (dead endpoint → direct only)
                 ├─ SmartEgress.openBest(plan)
                 │    ├─ start primary route
                 │    ├─ on fast failure → start fallback immediately
                 │    ├─ on timeout (delayMs) → start fallback in parallel
                 │    └─ first response headers win; abort the loser
                 ├─ if redirect → cancel body, resolve Location, next hop
                 └─ readResponse(): decode content-encoding, cap bytes/chars, map media type
```

Body-level retry: if the winning route's body fails before delivering any byte
(connection reset mid-handshake/stream), the alternate route is tried once, then
the fetch fails with the combined reason.

## Routing decision

`classifyHost()` returns `direct | proxy | hedge` plus a reason string that is
surfaced by `relayctl route` and debug logs. Built-in lists are compiled into
`src/config.js`:

- **proxy-first**: source hosting, Google, social, package registries, vendor
  docs, cloud, news, papers, playgrounds (130 suffixes).
- **direct-first**: Chinese portals, clouds, CDNs, docs, and DeepSeek (69 suffixes).

Host lists match at a dot boundary, so `github.com` covers `api.github.com`.
`overrides` uses the longest match, letting `api.github.com` differ from
`github.com`. Explicit overrides also win over the private-address rule, which is
how the tests exercise proxy paths on loopback.

`planForRoute()` turns the static route plus `mode` into
`{ primary, fallback, delayMs }`:

| static | auto plan |
|---|---|
| direct | direct → proxy after `directFallbackDelayMs` |
| proxy | proxy → direct after `proxyFallbackDelayMs` |
| hedge | direct → proxy after `hedgeDelayMs` |

Forced modes collapse the plan to one route (`direct`, `proxy`) or one preferred
route with the other as fallback. A `NO_PROXY` hit in an automatic mode is
direct-only (`fallback: null`), so it never silently falls back to the proxy.
When the proxy is unhealthy, proxy-first plans become direct-only as well rather
than starting a duplicate direct fallback.

Each user rule in `config.rules` orthogonally selects `exit` (`direct` / `proxy`)
and `mode` (`priority` / `fixed`); proxy exits additionally select `accountId`
(`null` means default). Priority proxy rules, whether default-account or pinned,
use the `proxy → direct` plan so failure falls back direct. A pinned account does
not first fall back to the default account. Priority direct rules use
`direct → proxy`, with the proxy being the default account (or detected proxy
when no accounts exist). Fixed rules are checked before every other rule,
including `mode`, `overrides`, `NO_PROXY`, and the private-address shortcut: a
fixed direct rule has no proxy and no fallback; a fixed proxy rule uses only its
selected default or pinned account. Fixed decisions are not recorded in host
memory or proxy health and never enter the hedging path.

Named accounts replace proxy *discovery* rather than the host classification:
when `accounts` is non-empty, a priority route that needs a proxy uses the
account pinned by the rule, or the default account endpoint when the rule asks
for the default (first account when the stored id is invalid); no env,
system-proxy, or port probing runs. With `accounts: []` the original detector
order is intact for priority rules choosing the default; a fixed proxy rule
needs an account.

## Hedged execution

`#openBest()` starts the primary attempt. A timer starts the fallback after the
plan's delay; a primary rejection starts it immediately. Each attempt owns an
`AbortController`; the fetch-level signal is combined with it through
`AbortSignal.any`. On the first response headers the winner is resolved, the
timer is cleared, and every other attempt's controller is aborted. Late responses
from aborted attempts are destroyed, never read.

This keeps the common cases fast:

- proxy client off: connection refused in milliseconds → direct starts at once;
- direct blocked (reset): reset in milliseconds → proxy starts at once;
- slow but working direct: proxy joins after 1.5 s and can win.

The loser is cancelled at headers, so no duplicate body download happens.

## Loopback proxy for model-authored code

The provider covers model retrieval, but code the model writes runs as shell
subprocesses the harness cannot intercept (and DSH deliberately does not let a
plugin rewrite tool arguments or inject `HTTP_PROXY` through the managed shell
environment). The plugin therefore runs an ordinary HTTP proxy on loopback and
announces it in a global system-prompt section:

- `src/local-proxy.js` listens on `127.0.0.1` with an ephemeral port by default;
- absolute-form `http://` requests are forwarded directly or through the upstream
  proxy; GET/HEAD hedge the planned routes at the configured delay under an overall
  deadline; `https://` uses the standard `CONNECT` tunnel, with the same
  primary/fallback plan and cancel-the-loser race as the provider;
- upstream proxy credentials stay inside the plugin — the model never sees them;
- the section (order `10160`, after the Web surface facts, before the persona
  suffix) is registered through `ctx.inject(['systemPrompt'])`, so it appears for
  every agent without blocking plugin activation or the web provider. Disabling
  `localProxy` or `localProxyPrompt` removes the listener or the note;
- a listener failure is logged and contained: the `web_fetch` provider is
  registered first and stays healthy;
- `relayctl proxy` runs the same server standalone for scripts and debugging.

## Transport

`src/transport.js` is dependency-free:

- **direct**: `http.request` / `https.request` with `agent: false`.
- **proxy, `http:` target**: absolute-form request-target to the proxy, with only
  the proxy receiving `Proxy-Authorization`.
- **proxy, `https:` target**: a `CONNECT host:port` request is written directly on
  the proxy socket (Node's `https.request` CONNECT lifecycle is reset by some
  proxies such as gost), then `tls.connect` wraps the tunnel and the request is
  issued with `http.request` over that tunneled TLS socket. Using
  `https.request` there would start a second TLS handshake and hang or reset.
- **`https://` proxy endpoint**: the proxy TLS certificate is verified against
  the proxy's own host (through `checkServerIdentity`; IP endpoints omit SNI),
  while the target's certificate is verified separately inside the tunnel.

Responses are streamed, decompressed (`gzip`, `deflate`, `br`) and capped on both
decoded bytes and characters. Declared `Content-Length` above the byte cap fails
before reading; a stream that grows past it is truncated and flagged. Charset
comes from `Content-Type`, defaulting to UTF-8, with a strict-UTF-8 fallback for
malformed declarations that mention UTF-8. Content kinds match the shipped
provider (`text/html`/`application/xhtml+xml` → html; `text/*`, JSON, XML →
text); everything else raises `WEB_UNSUPPORTED_CONTENT_TYPE`.

Cross-origin redirects are followed (unlike the shipped provider), because
source hosting commonly redirects between hosts. A redirect from a public host
to a private/loopback address is refused; private-to-private hops are allowed.
Every hop revalidates the URL, re-runs routing, and counts against `maxRedirects`.

## Learning and health

- **Host memory**: a successful *fallback* sets the host's preferred route for
  `learnMs`; a later primary win on that learned route refreshes the entry. A
  clean primary win with no matching memory deletes it, so static routing resumes.
- **Proxy health**: two proxy-connect failures in a row mark the endpoint
  unhealthy for 30 s, clear the detector cache, and demote proxy-first plans to
  direct-only. Connection failures count; HTTP 407/403 (credentials/ACL),
  caller aborts, and TLS failures between the tunnel and the target do not.
- **Endpoint change**: when detection returns a different endpoint label, host
  memory is cleared and the health counter is reset.

Fixed routes bypass host memory and proxy health entirely. Connectivity tests in
  the settings page open one CONNECT tunnel to `ipinfo.io:443` and keep only an
in-memory result for the current plugin instance.

## Concurrency and cancellation

Each fetch has its own `Deadline`; no shared mutable routing state is used across
fetches except the host memory map and counters, which are synchronous and
node-single-threaded. Caller aborts (`exec.signal` from the tool timeout policy)
propagate to every attempt and to body reads, and are reported as `WEB_ABORTED`;
the relay's own budget reports `WEB_FETCH_TIMEOUT`.

Every transport stage settles exactly once: a cancel during proxy TCP/TLS
connect, target TLS handshake, or CONNECT-response wait rejects instead of
leaving a pending promise. The loopback proxy also has a whole-tunnel backstop so
a client CONNECT always receives a tunnel or a 502.

## Future extension points

`ctx.web.registerSearchProvider()` is the natural seam for making `web_search`
itself proxy-aware, should a search backend that needs it become available. The
egress engine already accepts any host and handles both schemes, so a search
provider would reuse `SmartEgress.fetch()` and only add result shaping.
