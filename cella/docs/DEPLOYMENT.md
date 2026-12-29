<!-- review:reviewed -->
# Deployment

How a Cella app deploys to [Scaleway](https://www.scaleway.com/en/docs/) via `pnpm cella infra` ([@cellajs/cli](https://github.com/cellajs/cella-cli/tree/main/src/infra)).

### TL;DR

Deployment is split in two: `pnpm cella infra apply` updates privileged infrastructure on a short-lived operator key, while a scheduled Scaleway job deploys releases onto fresh machines using an unprivileged deploy key. GitHub holds no API keys, and no runtime machine holds the deploy key.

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

- **Private and immutable:** no SSH; machines accept traffic only from the load balancer and boot fresh per **role** onto two reserved private IPs (**slots** `a` and `b`), routed by `infra-agent` health. `apply` owns the LB, DNS, and TLS; deploys never modify them.
- **Digest-checked archives:** machines load verified Object Storage archives rather than registry images.
- **Private Postgres:** managed DB with logical replication ([Open the database](./deployment/RUNBOOKS.md#open-the-database)). WAL retention grows unbounded while CDC is stopped ([CDC](../../cdc/README.md#operational-constraints)).

## Deploys

### What a deploy deploys

Set targets in `cella/infra/environments` on the default branch. Production defaults to the newest `x.y.z` tag unless pinned; staging deploys only while listed:

```
# <environment> <target> [retry <n>]
production 0.18.0 retry 1    # pinned to 0.18.0, redeployed once
staging    branch:main       # follows main's newest commit
```

- **Valid targets:** `branch:<name>`, `releases`, a release tag (`0.18.0`), or a commit SHA. Production accepts only `releases` or a tag reachable from the default branch ([Releases](./RELEASES.md#setup)).
- **Pinning and retry:** pinned targets hold until removed; incrementing `retry <n>` forces a redeploy. Deploys are idempotent and only replace roles not serving the target.
- **Pausing and rollbacks:** removing staging's line pauses deploys while machines keep billing (`pnpm cella infra teardown --mode staging` stops charges). Rollbacks deploy an earlier release forward with no warm standby ([Roll back](./deployment/RUNBOOKS.md#roll-back)).

### The main job

Scaleway triggers each environment's Serverless Job (`<slug>-main`) on `general.schedule.everyMinutes` ([description.yml](../infra/description.yml)), with no GitHub API keys. Run `pnpm cella infra deploy-now` to trigger immediately, or `pnpm cella infra logs` to inspect runs and boot diagnostics.

Each run ends in one of five outcomes:

- **Deployed:** all roles serve the target.
- **Unchanged:** all roles already serve the target; nothing built or created.
- **Blocked:** missing required runtime value before boot ([A blocked deploy](./deployment/RUNBOOKS.md#a-blocked-deploy)).
- **Apply needed:** target description differs from the applied description ([Apply needed](./deployment/RUNBOOKS.md#apply-needed)).
- **Failed:** unswitched roles keep serving; waits for a git change or retry.

```
  1. Infra / config changed?                2. Release merged / tagged
     (description*.yml, engine appConfig)      (cella/infra/environments)
                     │                                     │
                     ▼                                     ▼
     ┌───────────────────────────────┐     ┌───────────────────────────────┐
     │  Operator: pnpm cella infra   │     │   Scheduled main job          │
     │  apply  (24h operator key)    │     │   (unprivileged deploy key)   │
     │  • updates Pulumi infra       │     │                               │
     │  • publishes engine image +   │     │   Compare release description │
     │    applied description        ├────▶│   vs applied description      │
     └───────────────▲───────────────┘     └───────┬───────────────┬───────┘
                     │                             │               │
             run apply first                mismatch│               │match
             (release PR check                     ▼               ▼
              flags this early)          ┌──────────────┐  ┌────────────────┐
                     │                   │ Apply needed │  │ Build (if new) │
                     └───────────────────┤ (old release │  │ Boot fresh VMs │
                                         │ keeps serving│  │ Switch LB      │
                                         └──────────────┘  │ → Deployed     │
                                                           └────────────────┘
```

If a release has no cached archives yet, the job boots an ephemeral, key-free builder that builds and uploads artifacts via scoped presigned URLs and deletes itself. `backend` runs migrations (`migrate` companion) and switches first, followed by other roles in parallel; run long migrations outside deploys ([CDC](../../cdc/README.md#operational-constraints)).

## Replacement strategies

Set `replacementStrategy` per service in [description.yml](../infra/description.yml):

| Strategy | Services | Behavior | Downtime |
| --- | --- | --- | --- |
| **start-first** | `backend`, `frontend`, `yjs`, `mcp`, `oauth`, `jobs` | Boots on idle slot; once healthy, drains and deletes old. Failed boots leave old serving; overlapping `jobs` claim each cron period once. | None for additive migrations |
| **stop-first** | `cdc` (single slot) | Drains and deletes old before booting new; CDC resumes without data loss. | Brief gap |
| **singleVM** | Backend running CDC in-process | Uses `start-first`; new CDC waits for drain. | None for HTTP; ≤1 min CDC pause |

A stopping service accepts no new requests and gives open responses up to 4 seconds to finish. The API first ends its event streams, and each client reconnects and catches up.

For breaking migrations (dropping or renaming tables/columns), switch `backend` to `stop-first` in `description.app.yml` during a planned stop, then restore `start-first`.

## Runtime secret delivery

Deploys compose each machine's env file from `/runtime/` and deliver it via a one-time presigned URL at boot, then delete the temporary copy. No secrets live in Pulumi state, values stay fixed until the next machine replacement, and values must be single-line (base64-encode multi-line secrets like `DATABASE_SSL_CA`). Manage operator values with `pnpm cella infra env` ([Keys and rotation](./deployment/MANAGING_DEPLOYMENT.md#keys-and-rotation)).

## CLI and configuration

- `pnpm cella infra` runs the install wizard on a new stack ([Fresh installation](./deployment/FRESH_INSTALLATION.md)) or opens the interactive menu on an existing one.
- Run `pnpm cella infra --help` for the full command list, flags, and tasks, or see [@cellajs/cli](https://github.com/cellajs/cella-cli/tree/main/src/infra). Mutating commands always prompt interactively; `status` and `logs` run without the Pulumi CLI.
- Deployment settings live in [description.yml](../infra/description.yml) merged with `description.app.yml`. See [Managing deployment](./deployment/MANAGING_DEPLOYMENT.md) to configure services, apply privileged changes, and manage [API keys](./deployment/MANAGING_DEPLOYMENT.md#api-keys).
