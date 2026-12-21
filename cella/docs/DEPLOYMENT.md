<!-- review:unreviewed -->
# Deployment

How a Cella app deploys to [Scaleway](https://www.scaleway.com/en/docs/) via `pnpm cella infra` ([@cellajs/cli](https://github.com/cellajs/cella-cli/tree/main/src/infra)): topology, deploy lifecycle, secret delivery, CLI commands, and configuration.

### TL;DR

Publishing a release triggers a scheduled Scaleway deploy that boots fresh machines for that commit and replaces old ones once healthy. GitHub holds no API keys, installs and deploys use separate [API keys](./deployment/MANAGING_DEPLOYMENT.md#api-keys), and no runtime machine holds the deploy key.

## Overview

Each environment runs in a private VPC behind one load balancer.

```
                   Users / browsers
                           │ https://<domain>
                           ▼
      ┌─────────────────────────────────────────┐
      │         Scaleway Load Balancer          │ TLS termination,
      │ default → frontend   /api → backend     │ one public IP
      │ /yjs, /mcp, /oauth → service machines   │
┌─────┤                                         ├──────────┐
│     └─────┬──────────────┬───────────────┬────┘          │
│ Private   │              │               │ plain HTTP to │
│ VPC       ▼              ▼               ▼ reserved IPs  │
│      ┌──────────┐  ┌──────────┐ ┌──────────────────────┐ │
│      │ frontend │  │ backend  │ │ cdc, yjs, mcp, oauth,│ │
│      │ (Caddy)  │  │          │ │ jobs (on backend if  │ │
│      │          │  │          │ │ singleVM)            │ │
│      └────┬─────┘  └────┬─────┘ └──────────┬───────────┘ │
│           │             ▼                  ▼             │
│           │          ┌────────────────────────┐          │
│           │          │  PostgreSQL (private)  │          │
│           │          └────────────────────────┘          │
└───────────┼──────────────────────────────────────────────┘
            │ Caddy proxies SPA bucket (public S3)
            ▼
 ┌─────────────────────────────┐
 │ SPA bucket · upload buckets │◀─── browsers (direct +
 │     (public + private)      │     presigned URLs)
 └─────────────────────────────┘
```

- **No SSH and firewall:** machines accept traffic only from the load balancer on service and agent ports. An internal backend listener serves CDC and Yjs, while Caddy adds CSP, security headers, and SPA fallbacks.
- **Immutable machines:** each release boots fresh machines per **role** (or one shared backend under `singleVM`) and deletes old ones after replacement. Each LB pool holds two permanent reserved private IPs (**slots** `a` and `b`), routed strictly by `infra-agent` health.
- **Digest-checked archives:** machines load Object Storage archives rather than registry images, rejecting any archive missing a matching boot-plan digest.
- **Database and WAL:** managed private Postgres with logical replication (break-glass access via [Open the database](./deployment/RUNBOOKS.md#open-the-database)). On Scaleway, WAL retention is unbounded while CDC is stopped and can fill the volume until a slot inactive for 24 hours is dropped ([CDC](../../cdc/README.md#operational-constraints)).

## Deploys

Deploys move an environment to its **target** commit via its [main job](#the-main-job) on schedule when the target changes, after rotations, when clearing a blocked deploy, or via `pnpm cella infra deploy-now`.

### What a deploy deploys

Set targets in `cella/infra/environments` (one line per environment). Production defaults to the newest `x.y.z` tag unless pinned; staging deploys only while listed:

```
# <environment> <target> [retry <n>]
production 0.18.0 retry 1    # pinned to 0.18.0, redeployed once
staging    branch:main       # follows main's newest commit
```

Valid targets: `branch:<name>`, `releases`, a release tag (`0.18.0`), or a full commit SHA.

- **Production:** accepts only `releases` or a release tag.
- **Pinning and retry:** pinned targets hold until removed; incrementing `retry <n>` forces a redeploy.
- **Default branch:** scheduled runs read this file from the default branch; unreadable files abort.

Removing staging's line pauses deploys while machines keep billing (`pnpm cella infra teardown --mode staging` stops charges). Rollbacks deploy earlier releases forward with no warm standbys ([Roll back](./deployment/RUNBOOKS.md#roll-back)).

**Live record.** A boot-diag record tracks each role's active slot, machine, commit, retry counter, and rotation state. Deploys replace only roles not serving the target: repeated runs are idempotent, partial failures resume remaining roles, and bumping `retry` or rotating keys/secrets replaces every machine.

### The main job

Each environment runs the deploy engine in a Serverless Job (`<slug>-main`), deploying at most one target per run. Scaleway triggers it every `general.schedule.everyMinutes` ([description.yml](../infra/description.yml)) without GitHub API keys. Only `pnpm cella infra apply` updates the job, binding the deploy key, digest-pinned **engine image** (engine + **applied description**), and schedule ([What needs an apply](./deployment/MANAGING_DEPLOYMENT.md#what-needs-an-apply)).

Runs install nothing, read no Pulumi state, and receive only target, retry counter, deploy key, project, and org. No-op runs write no record; `pnpm cella infra status` flags schedule issues. `pnpm cella infra deploy-now` triggers and streams a run on your operator key using your local `cella/infra/environments`.

Five outcomes:

- **Deployed:** all roles serve the target.
- **Unchanged:** all roles already serve the target; nothing built or created.
- **Blocked:** missing or empty required runtime value before boot ([A blocked deploy](./deployment/RUNBOOKS.md#a-blocked-deploy)).
- **Apply needed:** target description differs from applied description, or run bypassed the engine image ([Apply needed](./deployment/RUNBOOKS.md#apply-needed)).
- **Failed:** unswitched roles keep serving; waits for a git change or retry.

**Production tag enforcement.** Baked into the production engine image, production rejects untagged commits or tags unreachable from the default branch. Delete an unmerged tag, or merge and bump `retry`. Pair branch protection with a release-app tag ruleset ([Releases](./RELEASES.md#setup)).

### Run records

Each deploy writes a versioned run record to boot-diag, and each new machine uploads secret-scrubbed **boot diagnostics** after first boot. Inspect with `pnpm cella infra logs` (observer key), `--machines` (latest per service), or `--sha <sha>` (release diagnostics and builder report).

Records, diagnostics, and archives expire after 60 days; versioning prevents erasure. `logs` flags three anomalies:

- **Rewrite:** version not appending to the prior one (`status` flags newest-record rewrites).
- **Interrupted:** record still `running` with no active deploy lease.
- **Foreign start:** job launched with non-engine parameters or commands.

### The builder

If a release lacks manifest or archives in boot-diag (including expired rollback archives), the deploy boots an ephemeral builder to fetch, build images and frontend, upload artifacts, and delete itself.

Target code never runs beside the deploy key: the builder holds no Scaleway key and uploads via scoped presigned URLs ([Deploy key](./deployment/MANAGING_DEPLOYMENT.md#deploy-key)). The deploy verifies archive digests, rejects non-regular frontend files, blocks metadata access in build containers, and pins base images and BuildKit by digest.

## Deploy flow

```
Scheduled run finds undeployed target
  ↓ Acquire lease + read live record (all matching → unchanged)
  ↓ Verify engine image (→ apply needed) & runtime values (→ blocked)
  ↓ If unbuilt: boot builder → upload artifacts & description → delete builder
  ↓ Compare release vs applied description (→ apply needed)
  ↓ Compose per-role env files from /runtime/ (empty/multi-line → blocked)
  ↓ Switch backend first, then other roles in parallel:
    boot idle slot → wait healthy pools → update live record → drain & delete old
  ↓ Delete temp presigned URLs & env files from boot-diag
  ↓ Publish frontend entries + smoke checks (unhealthy fails deploy)
```

During a **switch**, the new machine boots on the idle slot's reserved IP until LB pools report `infra-agent` healthy, updates the live record, then drains and deletes the old machine. Roles that finish switching stay on the new release even if a later role fails.

`backend` runs the `migrate` companion at boot before starting the app; a migration blocked on a lock fails the deploy (boot diagnostics identify the blocker). Run long migrations outside deploys and write the bulk-write marker first in the transaction ([CDC](../../cdc/README.md#operational-constraints)).

## Replacement strategies

Set `replacementStrategy` per service in [description.yml](../infra/description.yml):

| Strategy | Services | Behavior | Downtime |
| --- | --- | --- | --- |
| **start-first** | `backend`, `frontend`, `yjs`, `mcp`, `oauth` | New machine boots on idle slot; once healthy, old drains and is deleted. Failed replacements are deleted while old keeps traffic. | None for additive migrations |
| **stop-first** | `cdc` (single slot), `jobs` (single cron) | Old machine drains and is deleted before new boots; CDC resumes without data loss. | Brief gap |
| **singleVM** | Backend running stop-first services in-process | Uses `start-first`. New CDC waits for drain before claiming slot; overlapping `jobs` claim each cron period once. | None for HTTP; ≤1 min CDC pause |

Breaking migrations (renaming or dropping tables/columns) break the serving release until replacement finishes. Set `backend` to `stop-first` in `description.app.yml` during a planned stop, then restore `start-first` afterward (such releases include `hints.json` or `data.sql`).

## Runtime secret delivery

After validation, the deploy composes each machine's env file from `/runtime/`, writes it to boot-diag, and passes a one-time presigned URL in cloud-init user data. The machine saves it at `0600`; the deploy deletes the bucket copy once boot diagnostics arrive (or when the run ends).

- **No secrets in Pulumi state:** `apply` writes generated secrets to Secret Manager; `iam` writes uploads and bucket keys ([Keys and rotation](./deployment/MANAGING_DEPLOYMENT.md#keys-and-rotation)).
- **Operator values:** set via `pnpm cella infra env`; existing values remain until [rotation](./deployment/MANAGING_DEPLOYMENT.md#rotation).
- **Fixed at boot:** updates reach only new machines; reboots do not re-fetch secrets.
- **Single-line values:** base64-encode multi-line secrets and decode in the service (like `DATABASE_SSL_CA`).

## Load balancer and DNS

Deploys never alter the load balancer (the deploy key is read-only there). `apply` manages the load balancer, pools, reserved IPs, DNS records, and TLS certificates, replacing permanently failed certificates. Any proxy or load balancer in front of the API must keep idle connections open longer than the SSE ping interval.

## CLI commands

`pnpm cella infra` runs the install wizard on an uninitialized stack ([Fresh installation](./deployment/FRESH_INSTALLATION.md)), or opens the interactive menu on an existing stack (`status`, `apply`, `env`, `releases`, `logs`, `db-open`/`db-close`, plus **more**).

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

## Configuration

Deployment settings live in [description.yml](../infra/description.yml) merged with `description.app.yml` ([The description](./deployment/MANAGING_DEPLOYMENT.md#the-description)). The engine validates and stores them with engine-relevant `appConfig` fields as the applied description ([What needs an apply](./deployment/MANAGING_DEPLOYMENT.md#what-needs-an-apply)); releases changing these end **apply needed**.

| Config key | Defines | Applied by |
| --- | --- | --- |
| `services` | Ports (matching `appConfig.services`), size, strategy, drain, LB route, env (`appConfig.services.<name>.enabled` controls existence) | `apply`, then deploys provision machines |
| `general` | DB node/volume, asset retention, schedule cadence | `apply` (privileged) |
| `runtimeSecrets` | Source (generated, derived, operator), stored name, consumers | `apply` (privileged) |
| `database` | Managed DB, connection-string consumers, custom `logins` | `apply` (privileged) |
| `buckets` | Private buckets (`<slug>-<id>`) and per-access keys with rights/consumers | `iam` creates keys, then `apply` (privileged) |
