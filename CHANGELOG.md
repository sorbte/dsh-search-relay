# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.2] - 2026-12-27

### Changed

- Updated the DeepSeek Harness compatibility range to `^0.4.0-rc.1` so the
  bundle loads on DSH 0.4.x; verified against DSH 0.4.0-rc.1.
- Documented the supported DSH version in the README files and manual.

## [0.2.1] - 2026-12-17

### Changed

- Relocated the base stylesheet and icon sprite into the runtime source tree under `src/ui/`; the build script and package manifest now reference only runtime inputs.
- Streamlined repository and release contents to runtime source, assets, seeds, license and user documentation. Development-only local working material is kept outside the public tree and published package.

## 0.2.0 - 2026-12-17

### Added

- **Settings → 搜索中转** page for a single unified rules list with search,
  add/edit/delete, nested dialogs, light/dark theme support, keyboard-friendly
  controls, and native-style transient toasts.
- Named proxy accounts with optional Basic authentication, connectivity tests
  (including unsaved drafts), a required default account, and deletion guards
  that explain which rules still depend on an account.
- Six per-domain rule combinations: direct priority/fixed, proxy priority/fixed
  with the default account, and proxy priority/fixed with a named account.
  Fixed proxy rules never silently fall back; priority rules explain their
  fallback path in the editor and list.
- **Pure-domain export**: filter by exit type, fallback mode and proxy account,
  then copy or download `search-relay-domains.json` as a plain JSON array of
  matched domain strings. No rules, credentials, account choices, provenance or
  grouped seed wrapper are included. Empty results disable both actions.
- **Conditioned batch import** into the existing add-domain dialog: paste one
  domain per line, paste/choose a pure-domain JSON string array, or load a
  `.json`/`.txt` file. One exit type, fallback mode and proxy account apply to
  all new rules. Existing names, duplicates, invalid entries and private hosts
  excluded from proxy rules are skipped without changing existing rules.
  Malformed JSON or non-string arrays show a clear inline error and disable
  import. The dialog does not display an import preview; its primary action
  counts and enables only when new domains can be added.
- `search_relay_manage` Agent tool with `list`, `add_rule`, `update_rule` and
  `remove_rule`, plus separate `agentCanEditProxy` / `agentCanEditDirect`
  permissions. Accounts, default-account changes and configuration remain
  user-only.
- Owner-only Host API for the settings page and two plain-domain starter lists
  in `seeds/`: `proxy-domains.txt` (130 entries) and `direct-domains.txt`
  (69 entries).

### Changed

- Replaced the separate proxy/direct lists and legacy rule fields with one
  canonical `rules` array. Existing `proxyFirstHosts`, `directFirstHosts`,
  `fixedRoutes` and `ruleMeta` configurations are read and migrated on write;
  existing rule fields, `accountId` and `source` provenance are preserved.
- Account connectivity tests use a single HTTPS `CONNECT` tunnel to
  `ipinfo.io:443` and keep results in process memory only.
- The plugin's packaged bundle makes `relay` the default `web_fetch` provider,
  while the profile can still switch back to the direct `http` provider.

### Fixed

- Account input popups and nested dialogs use opaque surfaces with scoped
  positioning, matching widths and correct layering in both themes.
- Preview scroll areas stay inside the dialog instead of stretching it;
  destructive account guards and credential-redaction paths are hardened.
- Removed the transient import preview so batch import stays focused on its
  conditions and actions, while keeping validation and error feedback.
- Hardened routing found by pre-release adversarial testing:
  - forced proxy/direct and fixed plans no longer retry an empty response body
    on a different route; a fallback winner retries on the actual alternate route;
  - trailing root dots and bare `local`/`internal`/`lan` suffixes are normalized
    and treated as private, including proxy-rule and import validation;
  - both `fetch` and `download` refuse public-to-private redirects, and docs now
    describe the hostname check as best-effort rather than an SSRF boundary;
  - proxy health is tracked per endpoint/account, so one failing pin no longer
    downgrades unrelated healthy accounts;
  - local-proxy plaintext HTTP forwarding now hedges slow primaries at the
    configured delay and enforces an overall timeout instead of waiting forever;
    a client disconnect before headers cancels single-route and hedged upstream work;
  - legacy migration gives fixed routes precedence over overlapping priority
    lists and falls back to legacy fields when canonical `rules` is malformed;
  - account partial edits keep the saved username; reserved `default`/`all`
    account ids are rejected; `relayctl status` reports the resolved default account.
  - terminal single-route and download failures now increment `stats.failed`.

## [0.1.0] - 2026-12-07

### Added

- Per-request direct/proxy routing for the DeepSeek Harness `web_fetch` seam.
- Host lists, overrides, `NO_PROXY`, private/loopback detection, host memory, and
  proxy health tracking.
- Hedged execution with configurable fallback delays for slow or blocked routes.
- Loopback HTTP proxy for model-authored commands (`git clone`, `pip`, `curl`,
  Python downloads), announced through a system-prompt section.
- `relayctl` CLI: `status`, `probe`, `route`, `fetch`, `download`, `proxy`.
- Zero-runtime-dependency HTTP(S) transport with CONNECT tunneling, gzip/deflate/
  brotli decoding, byte/character caps, and bounded redirects.
- English and Chinese documentation, architecture notes, and a proxy-server guide.

### Fixed

- Aborted or timed-out proxy TCP/TLS handshakes no longer leave a pending promise;
  `web_fetch` and loopback CONNECT return an error/502 instead of hanging.
- `NO_PROXY` is direct-only in automatic modes and no longer silently falls back
  to the proxy.
- IPv6 ULA/link-local/mapped address detection no longer misclassifies domains
  such as `fcc.gov` as private.
- Proxy authentication failures and caller aborts no longer mark the proxy as
  unhealthy.
- Redirects from public hosts to private/loopback addresses are refused.
- Proxy URL credentials are redacted from error messages and invalid percent
  encoding is rejected.
- `relayctl` rejects non-numeric or negative `--max-bytes`/`--port` values.
- `localProxyHost: localhost` is normalized to `127.0.0.1`; fractional ports are
  rejected with a warning.

[0.1.0]: https://github.com/sorbte/dsh-search-relay/releases/tag/v0.1.0
[0.2.1]: https://github.com/sorbte/dsh-search-relay/releases/tag/v0.2.1
[0.2.2]: https://github.com/sorbte/dsh-search-relay/releases/tag/v0.2.2
