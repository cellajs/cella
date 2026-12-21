<!-- review:unreviewed -->
# Infra CLI

Reference for the Infra CLI on [Scaleway](https://www.scaleway.com/) with [Pulumi](https://www.pulumi.com/docs/): commands, status checks, description schema, and local files.

### TL;DR

The Infra CLI installs a Cella app on Scaleway in one guided session, then handles daily operations and health checks. A Scaleway schedule deploys releases onto fresh machines. Infrastructure changes require an operator-reviewed `apply`, API keys are role-scoped, and no runtime machine holds the deploy key.

## What it does

The deploy engine ships in [@cellajs/cli](https://github.com/cellajs/cella-cli/tree/main/src/infra) and upgrades as a package bump:

- **Pulumi program:** foundational infrastructure (VPC, database, load balancer, buckets, main job).
- **Deploy:** creates and deletes machines via the Scaleway API.
- **Agent:** `infra-agent` runs on each machine to boot releases, handle health checks, and drain traffic.
- **CLI:** interactive and standalone commands on your workstation.

The engine is app-agnostic. This directory holds your [description](#the-description), stack files, and environment targets. Upgrades merge `description.yml` while keeping app overrides in `description.app.yml`.

## How a release flows

- **Install (`pnpm cella infra`):** provisions a new Scaleway environment ([Fresh installation](../docs/deployment/FRESH_INSTALLATION.md)).
- **Apply (`pnpm cella infra apply`):** updates privileged infrastructure and publishes the engine image ([Changing infrastructure](../docs/deployment/CHANGING_INFRASTRUCTURE.md)).
- **Deploy (scheduled or `pnpm cella infra deploy-now`):** builds releases, switches traffic to fresh machines, and deletes old ones ([Deployment](../docs/DEPLOYMENT.md)).

## Commands

`pnpm cella infra` runs the install wizard on an uninitialized stack, or opens the interactive menu on an existing stack (`status`, `apply`, `env`, `releases`, `logs`, `db-open`/`db-close`, plus **more**).

Commands under **more**:

| Group | Commands |
| --- | --- |
| Deploy | `deploy-now`, `preview` |
| Keys and IAM | `rotate-keys`, `rotate-secrets`, `operators`, `iam`, `repository-key` |
| Repairs | `unlock`, `resume`, `state-remove` |
| Database | `db-seed`, `db-reset` |
| Environment | `env-import`, `teardown` |

`db-reset` and `teardown` list deleted and retained resources before prompting for keys or confirmation.

Every command runs standalone as `pnpm cella infra <command> [--mode <production|staging>]` (`pnpm cella infra help` lists all). Mutating commands always prompt interactively (no unattended mode). Only Pulumi commands need the Pulumi CLI; `status` and `logs` run without it.

- `pnpm cella infra compose`: prints the rendered Compose file.
- `pnpm cella infra description --mode <production|staging>`: prints the resolved description and overridden template values.

## Status

`infra status` runs read-only lifecycle health checks:

```
pnpm cella infra status [--mode <production|staging>] [--json]
```

Without `--mode`, it reads `INFRA_MODE` or the first stack file (`production` before `staging`). `--json` matches [lib/status/types.ts](https://github.com/cellajs/cella-cli/blob/main/src/infra/lib/status/types.ts).

Each check reports `ok`, `warn`, `missing`, `error`, or `unknown` (`unknown` means could not be evaluated, never a failure). `nextAction` gives the top pending step and exact command.

**Inventory checks** compare live resources against declared config (useful after a suspected compromise), flagging:

- Undeclared IAM applications, policies, or API keys
- User API keys without an expiration date
- Machines absent from the live record, or unattached volumes
- Main job drift (image, command, schedule, or env differing from the last apply)

Deployed machines are read from the deploy key's live record; `inventory.machines` requires the operator key (`unknown` otherwise).

Remediate findings with **rotate-keys** (replaces environment keys, deletes extras), **iam** (deletes undeclared policies/keys), or the Scaleway console (delete `<app>-operator` keys outliving 24 hours and other unauthorized resources).

Stable check `id`s:

- `config.stackState`, `iam.project`, `iam.keyAges`
- `inventory.applications`, `inventory.keys`, `inventory.policies`, `inventory.machines`, `inventory.mainJob`
- `state.bucket`, `state.lock`
- `secrets.required`, `environments.lines`, `schedule.last`, `runs.last`, `live.<service>`, `live.components`
- `db.publicEndpoint`, `dns.zone`

## Key files

- `~/.config/<app>/observer.env`: workstation read-only observer key shared across checkouts and worktrees (never committed).
- `cella/infra/.env.<mode>`: local per-environment overrides taking precedence over shell vars (isolating staging from production). Kept at `0600`; any `SCW_ACCESS_KEY` or `SCW_SECRET_KEY` inside is skipped with a warning.
- `cella/infra/Pulumi.<mode>.yaml`: committed stack file storing `infra:projectId`.
- Bare `cella/infra/.env`: never read.

The CLI strips `SCW_OWNER_*` from its environment with a notice. One-day operator keys come from the prompt (or in memory during an install's Owner-level step).

## The description

[description.yml](description.yml) declares deployment settings: per-service machine size, replacement strategy, drain time, load balancer route, ports, and env; runtime secrets and consumers; database logins; private buckets; managed keys; and schedule.

**Ports and routes.** Each service sets `port` (and optional `internalPort`). After loading `appConfig`, port mismatches against `appConfig.services` in `shared` fail load and print both values (services absent from `appConfig` and the proxy port are skipped). Services with `lbRoute: path` inherit their route path from `appConfig`.

**Runtime secrets.** Keyed by env var name, each entry specifies `generation: random` (generated on `apply`), `derivedFrom` (computed via a referenced function), or neither (set via `pnpm cella infra env`). Non-secret operator values set `secret: false` to display in plaintext in **env**. Stored secret names never change: generated secrets require an explicit `secretName`, while others default to kebab-case of the variable.

**Validation and references.** Load fails immediately with the offending key path. The file contains no inline app code; code references use `<path>#<export>` under `shared/` or `cella/infra/` (e.g. `frontendHeaders` in [frontend-csp.ts](../../shared/src/frontend-csp.ts)).

### App overrides

Put app-specific services, secrets, logins, buckets, and overrides in `cella/infra/description.app.yml` (unshipped by the template, preserved on upgrades, validated via `infra-description-app.schema.json`).

Merge rules before validation:

- **Maps:** merged key by key (template keys first, then app additions).
- **Lists:** unique app items append after template items.
- **Other values:** app values replace template values; per-mode values replace whole and must specify every mode.

Strict rules:

- Template entries in `description.app.yml` must specify only changed fields (e.g. `COOKIE_SECRET: { services: [reports] }`). Full re-declarations are rejected.
- `null` values are rejected; remove template entries directly in `description.yml`.
- Any extra `description*.y*ml` file in `cella/infra/` is rejected.
- Errors from app lines cite `description.app.yml`.

`pnpm cella infra description` lists every overridden template value alongside both values (plans also report the count).

### Adding resources

**Add a service:**

1. Add under `services` in `description.app.yml` with port, `lbRoute: path` if path-routed, and DB pool size in `env` if needed.
2. Set `enabled` and matching ports in [config.default.ts](../../shared/config/config.default.ts).
3. For path-routed services, set `path` and secret `reads`; backend-image workers run under `SERVICE` and register a `service` in backend.
4. Add the service to `services` on each runtime secret it reads (list only the new service in `description.app.yml` for template secrets).
5. Ship a Docker image returning its release on the [health contract](https://github.com/cellajs/cella-cli/blob/main/src/infra/lib/health-contract.ts) path. Backend workers set `reusesImageOf: backend` with `SERVICE` in `env`. Services with their own image must set `placement: vm` because under `singleVM` they cannot run inside the API.
6. Run migrations, if any, in a one-shot `release` step at boot.

**Add a database login:**

1. Add under `database.logins` in `description.app.yml` keyed by SQL role name with `level`, `variable`, and `services`.
2. Revoke unwanted privileges granted by the provider level in migrations (levels cover all tables existing at apply time).
3. Run `pnpm cella infra apply` to create the login, store its password, and write its connection string.

**Add a bucket:**

1. Add under `buckets` in `description.app.yml` (creates `<slug>-<id>`).
2. Add `access` entries with `rights` (`read`, `write`, `delete`), `services`, `variables` (key pair), and optional `path` (`s3://` variable).
3. Run `pnpm cella infra iam` with an Owner API key ([IAM applications](../docs/deployment/CHANGING_INFRASTRUCTURE.md#iam-applications)).
4. Run `pnpm cella infra apply` to create the bucket and scoped policy.

Changes deploy after `apply`, which bundles both files into the applied description.

## File map

| Path | Contents |
| --- | --- |
| [description.yml](description.yml) | Base [description](#the-description) (services, secrets, database, keys, schedule) |
| `description.app.yml` | App additions and overrides (not shipped by template) |
| [environments](environments) | Target release or branch per environment |
| `Pulumi.yaml`, `Pulumi.<mode>.yaml` | Pulumi project and environment stack files |
| [program.mjs](program.mjs) | Pulumi entrypoint delegating to the engine |
| `.env.<mode>`, `.debug/`, `.state-backups/`, `Pulumi.<mode>.exposure.yaml` | Local gitignored operator files |
| [cella/package.json](../package.json) | `cella-ops` package: engine deps, `test`, and `ts` scripts |
| [cella/tests/](../tests/) | App contract tests (`pnpm --filter ./cella test`) |
