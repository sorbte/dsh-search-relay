# AGENTS.md

This repository is a publicly distributed open-source plugin. Treat every file,
commit, tag, release asset and package tarball as world-readable forever.

## Public repository boundary

Commit and publish **only** the files required by the open-source project:

- runtime entry points, modules and built client;
- runtime UI inputs under `src/ui/` (components, styles and icons);
- runtime assets such as `icon.svg`, locale files, `cordis.patch.yml` and public
  starter domain lists under `seeds/`;
- package metadata, license, security policy, contribution guide, changelog and
  user-facing documentation.

The following are local working material and must stay untracked, ignored and
out of release packages:

- `test/`, test fixtures, self-signed private keys or certificates;
- `design/`, screenshots, annotated images, prototypes, previews and archives;
- `.env` files, tokens, proxy endpoints, account names/IDs, passwords, cookies,
  user profiles, session data and logs;
- local absolute paths, hostnames, usernames and personal information.

Never use `git add -A`, `git add .` or `git commit -a`. Stage an explicit
path whitelist, then inspect `git diff --cached --name-status` and the staged
blob content before committing. Prefer ignoring local-only directories rather
than deleting the developer's working copies.

## Privacy and security review before commit or release

1. Scan all staged files, not just unstaged files, for credentials, private
   endpoints, local paths, personal identifiers and accidentally staged PEM or
   key-like material. Report only file names/categories, never secret values.
2. Inspect `git ls-tree -r --name-only HEAD` and the npm tarball file list.
   Reject any unexpected test, fixture, design, screenshot, local config or
   scratch path, including files automatically pulled in by npm.
3. Verify `package.json` `files`, runtime `exports`, and build inputs all point
   to public runtime paths. Moving a runtime input must update both the build
   script and docs in the same change.
4. If sensitive or local-only material was already committed or published,
   removing it in a later commit is insufficient: rewrite the unpublished/local
   history, force-update the remote only as authorized, remove affected tags or
   release assets, and withdraw/replace affected registry versions. State the
   residual risk plainly.

## Runtime correctness and compatibility

- Keep runtime dependencies at zero unless explicitly approved; use Node
  built-ins and the DSH/React interfaces already consumed by the client.
- Preserve cancellation safety: every async stage must settle on success,
  error, timeout and abort. Never leave upstream sockets/timers running after a
  client disconnects.
- Preserve routing invariants: fixed rules are strict; automatic modes honor
  `NO_PROXY` direct-only; private destinations are not sent through proxies;
  forced proxy/direct plans never silently retry on another route; retries use
  the actual alternate route in the plan; proxy health is per endpoint/account.
- The redirect/private-host check is hostname-based and best-effort. Do not
  describe it as an SSRF boundary; a public name resolving to a private address
  can bypass static checks.
- Treat account passwords and proxy credentials as local secrets. Never return
  or log them; UI/API state exposes only redacted metadata.
- Keep manual tests and regression tests as local development assets when
  requested. Do not add them to the public tree or published tarball.

## Build and verification

- Node.js >= 20.11. No package installation is required for runtime use.
- After editing files under `src/ui/`, run `npm run build:client` and commit the
  regenerated `client.js` together with its sources.
- Run `npm run check` before every commit.
- Maintainers may run local-only regression checks when available, but public
  scripts must not reference absent test directories.
- Update `README*.md`, relevant `docs/` and `CHANGELOG.md` when user-visible
  behavior, configuration, package contents or version changes.

## Release checklist

- Work on a clean, reviewed commit; never release a dirty tree.
- Confirm version consistency across `package.json`, `src/config.js`, changelog
  and docs. Never reuse a version already known to npm.
- Run `npm pack --dry-run --json` and inspect every path; ideally inspect the
  downloaded registry tarball after publishing as well.
- Tag and push the release commit, then create the GitHub Release with the
  reviewed tarball and checksum if a GitHub binary release is requested.
- Use short-lived environment/credential configuration outside the repository
  for publishing. Never print tokens or place them in command output, files,
  git remotes or release notes. Clean temporary credential files afterward.
- Report only facts verified from the actual repository, registry, release and
  test results. Do not claim multi-account or real-network coverage that was not
  performed.
