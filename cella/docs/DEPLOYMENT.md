<!-- review:unreviewed -->
# Deployment

This page explains how a Cella app deploys to [Scaleway](https://www.scaleway.com/en/docs/) via the [Infra CLI](../infra/README.md): network layout, deploy lifecycle, secret delivery, and configuration.

### TL;DR

Publishing a release triggers an automated deploy: fresh machines boot that exact commit and replace the old ones once healthy on the load balancer. GitHub holds no API keys; a Scaleway schedule triggers each run. Installs and deploys use separate [API keys](./deployment/KEYS.md#api-keys), and no runtime machine holds the deploy key.

## Overview

Each environment runs in a private VPC behind one load balancer.

```
                             Users / browsers
                                     │  https://<domain>
                                     ▼
            ┌─────────────────────────────────────────────────┐
            │             Scaleway Load Balancer              │  TLS termination,
            │  default    →  frontend machine                 │  one public IP
            │  /api       →  backend machine                  │
            │  /yjs, /mcp, /oauth → service machines          │
 ┌──────────┤                                                 ├────────────┐
 │          └───────┬────────────────┬──────────────────┬─────┘            │
 │ Private network  │                │                  │  plain HTTP to   │
 │ (VPC)            │                │                  │  reserved IPs    │
 │                  ▼                ▼                  ▼                  │
 │           ┌─────────────┐  ┌─────────────┐ ┌──────────────────────────┐ │
 │           │  frontend   │  │   backend   │ │ services: cdc, yjs, mcp, │ │
 │           │   (Caddy)   │  │             │ │ oauth, jobs (on the      │ │
 │           │             │  │             │ │ backend when singleVM)   │ │
 │           └──────┬──────┘  └──────┬──────┘ └─────────┬────────────────┘ │
 │                  │                │                  │                  │
 │                  │                ▼                  ▼                  │
 │                  │             ┌─────────────────────────┐              │
 │                  │             │       PostgreSQL        │              │
 │                  │             │   (managed, private)    │              │
 │                  │             └─────────────────────────┘              │
 └──────────────────┼──────────────────────────────────────────────────────┘
                    │   Caddy reverse-proxies the SPA bucket
                    ▼   over its public S3 endpoint
     ┌─────────────────────────────┐
     │ SPA bucket · upload buckets │◀────── browsers
     │     (public + private)      │  (direct reads +
     └─────────────────────────────┘  presigned URLs)
```

- **Load balancer and firewall:** single public entry point (TLS termination, one path prefix per service on the app origin). Machines accept traffic only from the load balancer on service and agent ports, with no SSH access.
- **Immutable machines:** created for one release and deleted after replacement. Each service runs on its own machine (**role**), or all services share the backend machine under `singleVM`.
- **Agent and slots:** `infra-agent` boots the release and passes health checks only while serving it. Each pool permanently holds two reserved private IPs (**slots** `a` and `b`), routing traffic strictly by agent health.
- **Internal listener:** private-only second backend port for the CDC socket and Yjs materialization.
- **Release images:** loaded from release archives in Object Storage, never pulled from a container registry. Images missing a matching digest in the boot plan are rejected.
- **Frontend proxy:** Caddy reverse-proxies the SPA bucket and adds security headers, CSP, and SPA deep-link fallbacks.
- **Database and WAL:** managed private Postgres with logical replication enabled, exposed externally only via a temporary break-glass command ([Open the database](./deployment/RUNBOOKS.md#open-the-database)). While CDC is stopped, Postgres retains WAL and CDC warns if retention is unbounded; set `max_slot_wal_keep_size` where supported. On Scaleway, WAL retention is unbounded and can fill the volume until a slot inactive for 24 hours is dropped ([CDC](../../cdc/README.md#operational-constraints)).
- **Buckets:** sit outside the VPC; read directly when public and via presigned URLs when private.

## Deploys

Every deploy moves an environment to its **target** commit via its [main job](#the-main-job). Deploys start from the [schedule](#the-schedule) when the target changes, from a key or secret rotation, from clearing a blocked deploy, or manually via `pnpm cella infra deploy-now`.

### What a deploy deploys

Configure targets in `cella/infra/environments` (one line per environment). Production defaults to the newest `x.y.z` release tag unless pinned; staging is optional and deploys only while listed:

```
# <environment> <target> [retry <n>]
production 0.18.0 retry 1    # pinned to 0.18.0, redeployed once
staging    branch:main       # follows main's newest commit
```

Valid targets: `branch:<name>` (branch head), `releases` (newest release tag), a release tag (`0.18.0`), or a full commit SHA. Rules:

- **Releases only in production:** production accepts only `releases` or a release tag.
- **Pinning:** a pinned target holds across newer releases until removed.
- **Retry counter:** incrementing `retry <n>` forces a redeploy of the same target.
- **Default branch:** scheduled runs read the file from the default branch; edits apply after merge.
- **Unreadable file:** aborts without starting a deploy.

Removing staging's line pauses deploys but keeps machines billing; run `pnpm cella infra teardown --mode staging` to stop charges. Rollbacks deploy an earlier release on the same forward path with no warm standby machines ([Roll back](./deployment/RUNBOOKS.md#roll-back)).

**Live record.** A file in the boot-diag bucket tracks each machine role's active slot, machine, commit, retry counter, and rotation state. Deploys replace only roles not already serving the target: repeated runs are idempotent, partially failed runs resume remaining roles, and raising `retry` or rotating keys/secrets after boot replaces every machine.

### The main job

Each environment runs the deploy engine via a Serverless Jobs definition (`<slug>-main`), deploying at most one target per run. Only `pnpm cella infra apply` creates or updates this job because it binds the deploy key secret, the **engine image** (by digest), and the [schedule](#the-schedule).

The engine image bundles the deploy engine and the **applied description** from the apply checkout ([What needs an apply](./deployment/CHANGING_INFRASTRUCTURE.md#what-needs-an-apply)). Runs install nothing at runtime, read no Pulumi state, and receive only the target, retry counter, deploy key, project, and organization.

`pnpm cella infra deploy-now` triggers and streams a run on your operator key, reading the target from your local `cella/infra/environments` instead of the default branch.

Five run outcomes:

- **Deployed:** all roles serve the target.
- **Unchanged:** all roles already served the target; nothing was built or created.
- **Blocked:** a required runtime value is missing or empty before any machine booted ([A blocked deploy](./deployment/RUNBOOKS.md#a-blocked-deploy)).
- **Apply needed:** the target's infrastructure description differs from the applied description, or the run bypassed the engine image ([Apply needed](./deployment/RUNBOOKS.md#apply-needed)).
- **Failed:** unswitched roles keep their running machines; the target waits for a git change or manual retry.

**Production tag enforcement.** Production rejects commits without a release tag or tags not reachable from the default branch. This check is baked into the production engine image and cannot be disabled via job parameters (a key permitted to start jobs can still launch a custom command bypassing it, which `logs` flags as a foreign start).

Pushing a tag such as `99.0.0` on an unmerged commit fails the deploy. Delete the tag, or merge the commit and increment `retry`. Pair branch protection with a tag ruleset restricted to the release GitHub App ([Releases](./RELEASES.md#setup)).

### The schedule

Scaleway triggers the main job every `general.schedule.everyMinutes` ([description.yml](../infra/description.yml)). Releases wait at most one interval, and GitHub holds no API keys.

`apply` configures the schedule automatically. No-op runs write no record, while past records prevent redeploying the same target. `pnpm cella infra status` flags missing, stopped, or failing schedules; `pnpm cella infra logs` reports the last scheduled run time.

### Run records

Every deploy writes a versioned run record to the boot-diag bucket (target, retry counter, step durations, errors, outcome). Each new machine also uploads secret-scrubbed **boot diagnostics** (boot log and crashed container output) after first boot.

`pnpm cella infra logs` (observer key) lists the last ten deploys and inspects individual runs. Pass `--machines` for each service's latest boot diagnostics, or `--sha <sha>` for all machine diagnostics and the builder report of one release.

Records, boot diagnostics, and archives expire after 60 days; bucket versioning stops the deploy key from erasing history. `logs` flags three anomalies:

- **Rewrite:** a version that does not append to the previous one (`logs` shows the pre-rewrite version; `status` flags rewrites on the newest record).
- **Interrupted:** a record still `running` when no deploy holds the lease (which serializes deploys and operator commands).
- **Foreign start:** a job run launched with parameters or commands the engine never sets.

### The builder

When the boot-diag bucket lacks a release's manifest or archives (including expired archives during a rollback), the deploy boots an ephemeral builder machine to fetch the commit, build all images and the frontend, upload artifacts, and delete itself.

Target code never runs beside the deploy key: the builder holds no Scaleway API key and uploads only via presigned URLs ([Deploy key](./deployment/KEYS.md#deploy-key)). The deploy verifies every archive digest against the manifest and rejects non-regular files in frontend output. Build containers cannot reach instance metadata, and base images and BuildKit are pinned by digest.

## Deploy flow

A deploy validates the target and runtime values before booting any machine:

```
Scheduled run finds an undeployed target
        ↓
Acquire lease + read live record (skip roles already serving target;
all matching → unchanged)
        ↓
Verify engine image (mismatch → apply needed) and required runtime
values (missing → blocked)
        ↓
If unbuilt: boot builder → upload archives, frontend files, and
release description via presigned URLs → delete builder
        ↓
Compare release description against applied description
(mismatch → apply needed)
        ↓
Compose each role's env file from /runtime/ (empty or multi-line
value → blocked)
        ↓
Switch primary role (backend) first, then all other roles in parallel:
boot idle slot → wait for healthy pools → update live record →
drain and delete old machine
        ↓
Delete temporary presigned URLs and env files from boot-diag bucket
        ↓
Publish frontend entry files + run smoke checks
(degraded warns; unhealthy fails the deploy)
```

A **switch** moves one machine role to its new machine:

1. Create the machine on the idle slot at its reserved private IP.
2. `infra-agent` boots the release and responds to health checks.
3. Once every load balancer pool reports the new IP healthy, update the live record.
4. Order the old machine to drain so its agent fails health checks.
5. Wait for the load balancer to stop routing and the agent to stop containers after the drain period.
6. Delete the old machine.

Roles that finish switching stay on the new machine even if a later step fails. The primary role (`backend`) runs the `migrate` companion at boot before the app starts; a migration stuck on a lock fails the deploy (boot diagnostics identify the blocker). Run long migrations outside deploys and write the bulk-write marker first in the transaction, matching the companion ([CDC](../../cdc/README.md#operational-constraints)).

## Replacement strategies

Set each service's `replacementStrategy` in [description.yml](../infra/description.yml) to control machine overlap during a switch:

| Strategy | Services | Behavior | Downtime |
| --- | --- | --- | --- |
| **start-first** | `backend`, `frontend`, `yjs`, `mcp`, `oauth` | New machine boots on the idle slot beside the old one. Once pools report healthy, the old machine drains and is deleted. If the new machine never serves, it is deleted and the old machine keeps traffic. | None for additive migrations |
| **stop-first** | `cdc` (single replication slot), `jobs` (single cron scheduler) | Old machine drains and is deleted before the new machine boots. CDC resumes its replication slot where it stopped without losing changes. | Brief service gap during replacement |
| **singleVM** | Backend machine running stop-first services in-process | Uses `start-first`. New CDC waits for the old machine to drain before claiming the replication slot. Both run `jobs` during overlap, and one claims each cron period. | None for HTTP; live changes pause up to one minute past drain with no lost activities |

Migrations that rename or drop tables or columns break the serving release until the switch completes. Deploy such a release during a planned stop by setting `backend` to `stop-first` in `description.app.yml`, then restoring `start-first` afterward. These releases include a `hints.json` or `data.sql` in their alignment folder.

## Runtime secret delivery

Each machine receives its runtime values once at boot via an env file. After validating the release, the deploy reads values for each machine's services from `/runtime/`, writes an env file to the boot-diag bucket, and passes a one-time presigned URL in cloud-init user data. The machine stores it at `0600`; the deploy deletes the bucket copy once boot diagnostics arrive (or when the run ends).

- **No secrets in Pulumi state:** `apply` writes generated secrets into Secret Manager; `iam` writes uploads and bucket keys ([Keys and rotation](./deployment/KEYS.md)).
- **Operator values:** set non-generated secrets via `pnpm cella infra env`; existing values remain until [rotation](./deployment/KEYS.md#rotation).
- **Fixed at boot:** updated values reach only newly deployed machines; reboots do not re-fetch secrets.
- **Single-line values:** base64-encode multi-line secrets and decode them in the service (as `DATABASE_SSL_CA` does).

## Load balancer and DNS

Deploys never modify the load balancer because the deploy key has read-only access. The initial `apply` creates the load balancer, pools, reserved IPs, DNS records, and TLS certificates; later `apply` runs update them and replace permanently failed certificates. Any proxy or load balancer in front of the API must keep idle connections open longer than the SSE ping interval.

## Configuration

Deployment-specific settings live in [description.yml](../infra/description.yml), merged with app overrides in `description.app.yml` ([The description](../infra/README.md#the-description)). The engine validates the merged description at load and stores it alongside engine-relevant `appConfig` fields as the applied description ([What needs an apply](./deployment/CHANGING_INFRASTRUCTURE.md#what-needs-an-apply)). Releases changing these fields end in **apply needed** until `apply` runs from an updated checkout.

| Config key | What it defines | Applied by |
| --- | --- | --- |
| `services` | Ports (matching `appConfig.services`), machine size, replacement strategy, drain time, LB route, and env vars (`appConfig.services.<name>.enabled` controls existence) | `apply`, then deploys provision matching machines |
| `general` | Database node and volume, asset retention, and deploy schedule cadence | `apply` (privileged) |
| `runtimeSecrets` | Secret source (generated, derived, or operator), stored secret name, and consuming services | `apply` (privileged) |
| `database` | Managed database, services reading connection strings, and custom app `logins` (provider permission level and target env var) | `apply` (privileged) |
| `buckets` | Private app buckets (`<slug>-<id>`) and per-access keys with rights and consuming services | `iam` creates keys, then `apply` (privileged) |
