<!-- review:reviewed by:flipvanhaaren (2026-12-11, 61f0c6e3) -->
# Security Policy

Read more about security in the docs: 
* [Authentication](../cella/docs/AUTHENTICATION.md)
* [Permissions](../cella/docs/PERMISSIONS.md)
* [Multi-tenancy](../cella/docs/MULTI_TENANCY.md)
* [Data retention](../cella/docs/DATA_RETENTION.md)

## Reporting a vulnerability

Report security issues to [security@cellajs.com](mailto:security@cellajs.com).

## Security fixes

A security fix carries the scope `security` in its commit subject: `fix(security): ...`. An app receives it through `pnpm cella upgrade`, and the changelog and the upgrade PR both show that scope.

## Security monitoring

- `pnpm cella audit`: reports outdated packages, known CVEs, and unneeded `pnpm.overrides`; `pnpm cella audit fix` asks which to take and writes them
- `pnpm cella pentest`: before a release, runs a cross-tenant access probe, Nuclei and ZAP against a throwaway testbed, and zizmor on the GitHub Actions workflows; `pnpm cella pentest report` prints the last run's findings
- `pnpm test`: full suite including authentication guards, RBAC, and protected route enforcement
