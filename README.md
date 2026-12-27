# dsh-search-relay · Ferry

[![CI](https://github.com/sorbte/dsh-search-relay/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/sorbte/dsh-search-relay/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20.11-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A `web_fetch` backend for DeepSeek Harness that chooses direct or proxy egress
**per request**.

- Slow or blocked sites (GitHub, Google, HuggingFace, …) prefer your local proxy.
- Chinese sites (Baidu, Bilibili, DeepSeek, …) stay direct.
- Unknown hosts hedge: direct starts first, the proxy joins after a short delay,
  and the first response wins.
- A proxy client that is off, restarted, or on another port falls back to direct
  automatically, without breaking `web_fetch`.
- No process-wide proxy is installed by default, so model calls and sessions are
  not routed through the relay.
- A loopback-only HTTP proxy is announced in the system prompt, so code the model
  writes (`git clone`, `pip install`, `curl`, Python downloads) can use the same
  policy. It is bound to loopback; it is not exposed on the network.
- **Settings → 搜索中转** manages multiple named proxy accounts, the default account,
  and one unified list of per-domain rules. Each rule independently combines an
  **exit type** (direct / proxy) with a **fallback mode** (priority / fixed); proxy
  exits may use the default account or a specific account. Rules can be searched,
  edited, imported and exported, and the Agent tool can change them subject to its
  configured permissions.

English | [中文文档](README.zh.md) · [full manual](docs/DETAIL.md) ·
[architecture](docs/ARCHITECTURE.md) · [proxy server setup](docs/PROXY-SERVER.md)

## How it works

```mermaid
flowchart LR
  WF["web_fetch"] --> RP["relay provider"]
  CMD["AI-authored command"] --> LP["loopback proxy"]
  RP --> R{"per-request router"}
  LP --> R
  R --> D["direct egress"]
  R --> P["upstream HTTP proxy"]
```

## Quick start

Compatibility: DeepSeek Harness 0.4.x (`engines.dsh` is `^0.4.0-rc.1`;
tested on `0.4.0-rc.1`).

```powershell
# 1. Self-check and downloads (no DSH required; same direct/proxy routing)
node scripts/relayctl.mjs status
node scripts/relayctl.mjs route https://github.com/owner/repo
node scripts/relayctl.mjs download "<file url>" ".\gost.tar.gz"

# 2. Install into the current DSH profile (either)
#    A. Sidebar Plugins -> Add plugin -> choose this repository directory
#    B. plugin_manager install_bundle with this directory as target
```

After installation `web_fetch` is served by this plugin's `relay` provider.
To switch back to the shipped direct fetcher, open the sidebar **Plugins →
Official → Web search and fetch → Web fetch provider** and choose **Direct
fetch** (id `http`).

> To turn it off, switch the provider back to `http` or remove the whole bundle.
> Do not only disable the `search-relay` row: the patch still pins
> `fetchProvider: relay`, so `web_fetch` would fail with
> `WEB_PROVIDER_CONFIGURED_MISSING`.

## Settings page

Open DSH's sidebar **Settings → 搜索中转**; no YAML editing is required.

- **Interface**: the settings navigation entry and page title are **搜索中转**. A
  shared switch row navigates between 账号 and 清单 and shows live counts.
  Search is a magnifier icon that expands inline; Escape, clear, or clicking
  outside collapses it. Lists are independent domain cards with edit and delete
  icons. Add, edit, import, export, and delete confirmation open as nested
  dialogs above the settings page. The accounts toolbar has no Export entry
  (export is available on the rules list page). Both views (账号 / 清单) use the
  same single muted text line for an empty state, e.g. `还没有代理账号，点击上方「新增」添加第一个账号。`
  or `还没有域名规则，点击上方「新增」添加第一条规则。`; there is no dashed box
  or duplicate button, and no-match search results use the same style. The
  toolbar **新增** remains the way to create the first item. Lists and search
  results show 35 items per page; scrolling near the bottom automatically loads
  the next batch of 35 with no bottom “load more” button. Changing the query
  resets to the first 35. Each account card shows how many
  domains it currently carries.
- **Unified domain rules**: there is one editable list with one rule per domain.
  Each card shows **回退策略** and **出口类型**, plus **代理账号** for proxy exits.
  The two dimensions are orthogonal:
  - **Fallback mode**: `优先` (priority) retries on the other exit type when the
    primary exit fails or is slow; `固定` (fixed) stays on the primary exit only
    and never falls back.
  - **Exit type**: `直连` (direct) or `代理` (proxy), available under either mode.
  - **Proxy account**: proxy exits choose `默认账号` (the current default) or
    a pinned `指定账号` that does not follow default changes. The form trigger
    keeps its original bordered select look; only the popup becomes a DSH-style
    elevated menu with hover fill and trailing selected check (keyboard and
    Escape supported). A pinned
    account with priority still falls back to direct when that account fails, without
    switching to another proxy account. A fixed proxy uses only the chosen default
    or pinned account. A priority direct rule falls back to the default-account
    proxy; a fixed direct rule is strict.
  - Parent and child domains may coexist and the longest suffix wins; saving the
    same domain twice is rejected.
- **Proxy accounts**: add HTTP / HTTPS CONNECT proxies with optional Basic auth,
  test their connectivity, and choose the default. The first account becomes the
  default; the last remaining account may be deleted, which returns the plugin to
  automatic proxy discovery, except an account pinned by a proxy rule or the
  current default still used by a fixed proxy rule (`mode: fixed`, default
  account) cannot be deleted until the rule changes or the default moves.
  Passwords live only in the local profile config and
  are never sent back to the settings UI (it only receives `hasPassword`).
  The protocol must match what the proxy port actually speaks: choose `HTTPS`
  for a TLS listener, otherwise a probe connects and is closed early (the
  displayed milliseconds are the failed attempt's duration; the error suggests
  switching to HTTPS).
  The probe only asks the proxy to open a CONNECT tunnel to the public IP-info
  site `ipinfo.io:443`; it does not download page content.
- **Add / import / export**: 新增 on a list opens one dialog with 单个添加 and
  批量导入 tabs. Batch import accepts one domain per line in `.txt`, a JSON
  **array of domain strings** (pasted, or selected from an exported file), and
  one shared set of conditions for every new rule: exit type (direct/proxy),
  fallback mode (priority/fixed), and proxy account (shown for proxy only).
  Batch import does not display an import preview. Validation still classifies
  new, conflicting, duplicate and invalid entries in the background; the
  primary button's count includes new entries only, existing rules stay
  untouched, local/private hosts cannot become proxy rules, and malformed or
  non-string-array JSON disables import with one explicit inline error.
  Export uses the same form-style filters (exit type, fallback mode, proxy
  account; each defaults to All) and returns **only the domains of matching
  rules** — a plain JSON string array with no accounts, passwords, exit/mode
  fields, provenance, or grouped wrapper. Copy and download
  (`search-relay-domains.json`) contain the same JSON; choose new conditions
  when importing it later.
  Two plain-domain seeds are included: `seeds/proxy-domains.txt` (130 entries)
  and `seeds/direct-domains.txt` (69 entries); import them with proxy+priority
  and direct+priority respectively. The export JSON preview is at most 216px
  high (tighter in short windows via 28vh) and scrolls vertically inside while its header stays fixed. The
  preview region is keyboard-focusable.
- **Agent editing**: the model can add, change, or remove rules through the
  `search_relay_manage` tool. Agent edits are marked with a robot source icon
  and their provenance; accounts and the default account stay user-only. The
  old in-list permission bars were removed from the UI. The configuration fields
  `agentCanEditProxy` / `agentCanEditDirect` remain (default on), gating rules
  whose exit is proxy / direct respectively. Moving a rule between exit types
  requires both permissions.

## Proxy configuration

Once accounts exist, a rule choosing **默认账号** uses the current `defaultAccountId`,
while a rule choosing a **specific account** uses that account regardless of default
changes; no other proxy source is probed. With no accounts configured, priority
proxy rules choosing the default still use the previous automatic order: explicit
`proxies` config → standard proxy environment variables → the Windows system proxy
while it is enabled → well-known loopback ports (7890/7897/10809/…); fixed proxy
rules require an account. Most legacy setups need no configuration. Existing
`proxies`, `overrides`, and legacy split domain fields keep working; legacy
`proxyFirstHosts` / `directFirstHosts` / `fixedRoutes` / `ruleMeta` are folded
into the canonical `rules` array on normalization and written back as `rules`.

> **Environment variables are process-wide.** DSH reads `HTTPS_PROXY` /
> `HTTP_PROXY` at launch and installs a proxy policy for the whole process, which
> also carries model API, search, and MCP traffic. To proxy only this plugin's
> fetches, put the endpoint in `proxies`; do not export it for DSH.

**Server-side setup, credentials, TLS and SSH tunnels**: see
[docs/PROXY-SERVER.md](docs/PROXY-SERVER.md) — any HTTP proxy with CONNECT and
Basic auth works (gost or tinyproxy recommended); SOCKS is not supported.

Pin an endpoint by overriding the plugin row in
`$DSH_HOME/profiles/<profile>/cordis.patch.yml` (the whole config is replaced;
omitted fields use defaults, and DSH reloads this file live):

```yaml
- id: search-relay
  name: dsh-search-relay
  config:
    proxies: ['https://203.0.113.10:8443']
    proxyUsername: alice
    proxyPassword: 'your-strong-password'   # no URL encoding needed
    mode: auto            # auto | direct | proxy | proxy-preferred | direct-preferred
    overrides:
      'api.github.com': proxy
```

The local proxy is controlled by `localProxy` (default `true`),
`localProxyHost` (`127.0.0.1`), `localProxyPort` (`0` = ephemeral), and
`localProxyPrompt` (default `true`, announces the URL to the model). Set
`localProxy: false` to disable the listener entirely.

Every field, the routing table, and the failure vocabulary live in
[docs/DETAIL.md](docs/DETAIL.md).

## Layout

```text
dsh-search-relay/
├── package.json            # declares dsh.bundle.patch
├── cordis.patch.yml        # inserts the plugin row + pins web.fetchProvider
├── index.js                # Host entry: registers the ctx.web fetch provider
├── src/
│   ├── config.js           # defaults, host lists, never-throwing validation
│   ├── routes.js           # host classification, overrides/bypass/private, plans
│   ├── proxy-detect.js     # config / env / system proxy / port probing
│   ├── transport.js        # dependency-free HTTP(S): direct, CONNECT, decoding, caps
│   ├── egress.js           # hedging, fallback, proxy health, host memory
│   ├── accounts.js         # named proxy accounts and CONNECT connectivity tests
│   ├── manager.js          # account/rule/import/export state, validation, Agent permissions
│   ├── host-api.js         # Host HTTP API used by the settings page
│   ├── agent-tool.js       # search_relay_manage Agent tool
│   ├── local-proxy.js      # loopback HTTP proxy for model-authored commands/scripts
│   └── errors.js           # WEB_* error codes
├── src/ui/                 # React source for the settings page, stylesheets and icons
├── scripts/build-client.mjs # bundles src/ui inputs into client.js
├── client.js               # built artifact loaded by the DSH web client
├── scripts/relayctl.mjs    # status / probe / route / fetch / download / proxy
├── docs/
│   ├── DETAIL.md           # full manual
│   ├── ARCHITECTURE.md     # design and internals
│   └── PROXY-SERVER.md     # gost/tinyproxy/squid server setup
└── locale/                 # en / zh display metadata
```

## Development

```powershell
node --version          # >= 20.11 (DSH Desktop bundles Node 24)
npm run build:client    # rebuild client.js after changing src/ui inputs
npm run check           # syntax check
```

No runtime dependencies: only Node built-ins (`node:http`, `node:https`,
`node:tls`, `node:zlib`, `node:net`, `node:child_process`, `node:fs`).

## Security notes

- Proxy credentials become a `Proxy-Authorization` header sent to the proxy only;
  they are never forwarded to the target and are masked in provider labels,
  `relayctl status`, and normal error output. Invalid proxy URLs are sanitized
  before they appear in an error. Account passwords saved from the settings page
  are plaintext in the local profile `cordis.patch.yml`; protect that file as a
  credential. The settings API returns only `hasPassword`, never the stored value.
- The Agent tool can change rules only, within the per-list "allow Agent editing"
  switches. Accounts, the default account, and the switches are user-only.
- Private and loopback destinations stay direct in automatic modes; both `fetch`
  and `download` refuse redirects from public hosts to literal private addresses and
  normalize trailing dots and bare `.local`/`.internal`/`.lan` suffixes. This is a
  best-effort hostname check, not DNS resolution or a complete SSRF boundary: a
  public name that resolves to a private IP can bypass it.
- The loopback proxy has no authentication: other processes on the same machine
  can use it and therefore your upstream proxy credentials. Use
  `localProxy: false` on shared machines.
- Like the shipped `http` provider, no JavaScript execution, no sign-in, and only
  HTML/text media types are decoded.
- Cross-origin redirects are followed up to `maxRedirects`, so a
  `github.com` → `raw.githubusercontent.com` hop works without a second model call.

## License

MIT — see [LICENSE](LICENSE). Changes are tracked in [CHANGELOG.md](CHANGELOG.md);
security reports follow [SECURITY.md](SECURITY.md); contributions follow
[CONTRIBUTING.md](CONTRIBUTING.md).
