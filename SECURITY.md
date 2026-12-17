# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| 0.2.x | Yes |

## Reporting a vulnerability

Please use GitHub's private vulnerability reporting for this repository:

<https://github.com/sorbte/dsh-search-relay/security/advisories/new>

Do not open a public issue for an undisclosed vulnerability. Include the affected
version, the configuration involved (without secrets), reproduction steps, and
the expected impact.

## Scope notes

- The plugin handles proxy credentials locally. Never paste a real proxy URL,
  password, certificate, or server address into a public issue or screenshot.
- The loopback proxy has no authentication and is intended for a single-user
  machine. Use `localProxy: false` on shared hosts.
- The project does not execute fetched content or JavaScript.
