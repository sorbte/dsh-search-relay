# Contributing

Thanks for improving `dsh-search-relay`.

## Requirements

- Node.js >= 20.11 (DSH Desktop bundles Node 24).
- No package installation is required: the project has zero runtime dependencies.

## Checks

```powershell
npm run check
npm run build:client   # after changing files under src/ui
```

`npm run check` validates the syntax of the entry points, runtime modules and
build script. Keep the committed `client.js` synchronized with its `src/ui`
inputs.

## Style

- ES modules, Node built-ins only; do not add runtime dependencies without a
  strong reason.
- Keep the transport zero-dependency and cancellation-safe: every new async stage
  must settle on success, error, and abort.
- Preserve the routing invariants: overrides win, `NO_PROXY` stays direct-only in
  automatic modes, and private destinations are not sent through a proxy unless
  explicitly forced.
- Update `docs/DETAIL.md` and `CHANGELOG.md` when behavior or configuration
  changes.
- Never commit real proxy endpoints, credentials, certificates, or private server
  details. Keep personal or local-only working material out of the repository.

## Pull requests

- Keep changes focused and describe the user-visible effect.
- Confirm the diff contains only public runtime source, assets and user
  documentation, with no secrets or local-only files.

## Security

See [SECURITY.md](SECURITY.md). Do not report vulnerabilities in public issues.
