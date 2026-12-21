<!-- review:unreviewed -->
# Deployment config

This directory holds your deployment description, Pulumi stack files, and release targets for Scaleway. The deploy engine itself ships in [@cellajs/cli](https://github.com/cellajs/cella-cli/tree/main/src/infra) and runs via `pnpm cella infra`.

Upgrades merge [description.yml](description.yml) while keeping app-specific additions and overrides in `description.app.yml`.

## Documentation

- [Deployment](../docs/DEPLOYMENT.md): topology, deploy lifecycle, replacement strategies, and `pnpm cella infra` commands.
- [Fresh installation](../docs/deployment/FRESH_INSTALLATION.md): install your first Scaleway environment.
- [Managing deployment](../docs/deployment/MANAGING_DEPLOYMENT.md): `description.app.yml`, `apply`, IAM, keys, and rotation.
- [Runbooks](../docs/deployment/RUNBOOKS.md): `status` checks, failed deploys, database access, and teardown.

## File map

| Path | Contents |
| --- | --- |
| [description.yml](description.yml) | Base deployment description (services, secrets, database, keys, schedule) |
| `description.app.yml` | App additions and overrides (not shipped by template) |
| [environments](environments) | Target release or branch per environment |
| `Pulumi.yaml`, `Pulumi.<mode>.yaml` | Pulumi project and environment stack files |
| [program.mjs](program.mjs) | Pulumi entrypoint delegating to the engine |
| `.env.<mode>`, `.debug/`, `.state-backups/`, `Pulumi.<mode>.exposure.yaml` | Local gitignored operator files |
| [cella/package.json](../package.json) | `cella-ops` package: engine deps, `test`, and `ts` scripts |
| [cella/tests/](../tests/) | App contract tests (`pnpm --filter ./cella test`) |
