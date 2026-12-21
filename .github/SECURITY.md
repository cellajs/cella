<!-- review:reviewed by:flipvanhaaren (2026-12-11, 61f0c6e3) -->
# Security Policy

Read more about security in the docs:

- [Authentication](../cella/docs/AUTHENTICATION.md)
- [Permissions](../cella/docs/PERMISSIONS.md)
- [Multi-tenancy](../cella/docs/MULTI_TENANCY.md)
- [Data retention](../cella/docs/DATA_RETENTION.md)

## Reporting a vulnerability

Report security issues to [security@cellajs.com](mailto:security@cellajs.com).

## Security fixes

A security fix carries the `security` scope in its commit subject: `fix(security): ...`. Apps receive it through `pnpm cella upgrade`, and both the changelog and upgrade PR display that scope.

## Security monitoring

- `pnpm cella audit`: reports outdated packages, known CVEs, and unneeded `pnpm.overrides` (`pnpm cella audit fix` applies selected updates).
- `pnpm cella pentest`: runs a pre-release cross-tenant access probe, Nuclei and ZAP against a throwaway testbed, and zizmor on GitHub Actions workflows (`pnpm cella pentest report` prints the latest findings).
- `pnpm test`: runs the full suite including authentication guards, RBAC, and protected route enforcement.
