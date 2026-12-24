<!-- review:unreviewed -->
# Managing deployment

How to configure services, apply privileged [Pulumi](https://www.pulumi.com/docs/iac/concepts/) changes, manage [Scaleway IAM](https://www.scaleway.com/en/docs/iam/concepts/) keys, and rotate secrets on a running Cella deployment.

### TL;DR

App-specific overrides live in `cella/infra/description.app.yml`. Privileged infrastructure changes run via `pnpm cella infra apply` on a 24-hour operator key, IAM writes require an expiring Owner key via `pnpm cella infra iam`, and rotations redeploy onto fresh machines.

## Configuring services

### The description

[description.yml](../../infra/description.yml) declares per-service compute, ports, replacement strategy, LB route, env, runtime secrets, DB logins, private buckets, managed keys, and schedule. It is schema-validated on load (ports must match `appConfig.services` in `shared`); inspect the resolved config with `pnpm cella infra description --mode <production|staging>`.

### App overrides

Put app-specific services, secrets, logins, buckets, and overrides in `cella/infra/description.app.yml` (unshipped by the template, preserved on upgrades).

- **Merge rules:** maps merge key by key; lists append unique items; scalars and per-mode maps replace whole (specify every mode).
- **Overrides only:** on template entries, declare only changed fields (e.g. `COOKIE_SECRET: { services: [reports] }`). Full re-declarations and `null` removals are rejected: remove template entries directly in `description.yml`.

### Adding resources

**Service:**
1. Add under `services` in `description.app.yml` (port, `lbRoute: path` if path-routed, DB pool size in `env` if needed) and add it to `services` on any `runtimeSecrets` it reads.
2. Set `enabled` and matching ports in [config.default.ts](../../../shared/config/config.default.ts).
3. Ship an image serving the [health contract](https://github.com/cellajs/cella-cli/blob/main/src/infra/lib/health-contract.ts) (or set `reusesImageOf: backend` with `SERVICE` in `env`). Custom images must set `placement: vm` for `singleVM` compatibility; run migrations in a `release` step.
4. Run `pnpm cella infra apply`.

**Database login:**
1. Add under `database.logins` in `description.app.yml` (keyed by SQL role name with `level`, `variable`, and `services`).
2. Revoke unwanted provider-granted privileges in migrations if needed, then run `pnpm cella infra apply`.

**Bucket:**
1. Add under `buckets` in `description.app.yml` (`<slug>-<id>`) with `access` entries (`rights`, `services`, `variables`, optional `path`).
2. Run `pnpm cella infra iam` (Owner key), then `pnpm cella infra apply`.

## Applying changes

### Privileged changes

Pulumi manages **privileged** resources on your operator key: database, VPC, reserved IPs, security groups, load balancer, DNS/TLS, buckets and policies, secret containers, main job, schedule, and engine image.

`pnpm cella infra apply` builds and pushes the engine image from tracked git files, previews changes and confirms once, applies without touching running machines, verifies DB privileges, and restarts matching `blocked` or `apply needed` targets. Use `pnpm cella infra preview` for a read-only plan (`pnpm cella infra --help` lists debug and mode flags).

The database instance and logical database are protected against accidental replacement or deletion; any plan attempting either fails and identifies the resource to unprotect intentionally.

### What needs an apply

Each deploy compares the target release against the **applied description** baked into the main job's engine image:

- Merged [description.yml](../../infra/description.yml) and `description.app.yml`
- Engine `appConfig` fields (slugs, domain, origins, storage/buckets, CDN URLs, service `enabled` and URLs, `singleVM`, retention)
- Proxy headers/CSP, derived secret functions, and Node/pnpm/repository fields in root `package.json`

Normal app code releases and engine-only `@cellajs/cli` bumps deploy without an apply. Releases that change the description wait as **apply needed** until you run `apply` from a matching checkout ([Apply needed](./RUNBOOKS.md#apply-needed)).

### Pull request check

Every PR's `lint` job reports whether merging requires `iam` or `apply`. Once ready for review, a release PR runs `release-applied` and fails while its description differs from the last apply of any environment tracking `releases` (each `apply` updates `INFRA_APPLIED_DESCRIPTION_<MODE>` via `gh`).

### IAM applications

Scaleway IAM writes require a short-lived Owner API key via `pnpm cella infra iam`. Run it after adding bucket access, upgrading policies, or initializing a workstation observer key; `apply` aborts while live IAM differs from declared state. Toggling `enabled`, `singleVM`, or secret consumers needs no IAM change.

## Keys and rotation

### API keys

All keys are Scaleway IAM bearers (for the full security model, see [@cellajs/cli](https://github.com/cellajs/cella-cli/tree/main/src/infra)):

| Key | Permissions | Stored in | Replaced by |
| --- | --- | --- | --- |
| **Owner** (org Owner) | Full org access; only IAM writer | Prompt only (≤24h) | Revoke in console after task |
| **Operator** (`<app>-operator` / `<app>-operators`) | App projects, registry push, DNS, IAM read | Prompt only (≤24h) | Expires ≤24h; `operators` repairs policy |
| **Deploy** (`<slug>-<mode>-ci-deploy`) | Machines, private NICs, boot-diag (not `dumps/`); reads LB and `/runtime/` | `/engine/` (`deploy-key`) | `rotate-keys` |
| **Observer** (`<app>-observer`) | Read-only views (`status`, `logs`) | `~/.config/<app>/observer.env` | Console delete; `iam` issues per workstation |
| **Uploads** (`<slug>-<mode>-uploads`) | Objects in both upload buckets | `/runtime/` | `rotate-keys` |
| **Bucket** (`<slug>-<mode>-bucket-<id>-<access>`) | Objects in one app bucket per declared rights | `/runtime/` | `rotate-keys` |
| **Transloadit** (`<app>-transloadit`) | Write-only to upload buckets | Template Credentials (shown once) | Console + Template Credentials |

- **Isolation:** runtime machines and builders never hold the deploy key; both use short-lived presigned URLs. Secret Manager splits into `/runtime/` (deploy-key readable) and `/engine/` (operator-only).
- **No privileged keys on disk:** the CLI prompts for Owner and operator keys and ignores `SCW_*` keys in `cella/infra/.env.<mode>`. `~/.config/<app>/observer.env` is local and read-only.
- **Owner-level ops:** only IAM writes (`install`, `operators`, `rotate-keys`, `iam`, managed keys, `teardown`) prompt for an expiring (≤24h) Owner key. Protect the Owner account with MFA.

### Operator key

Privileged commands require a ≤24-hour key for `<app>-operator` or a `<app>-operators` user ([IAM → API keys](https://console.scaleway.com/iam/api-keys)), held in memory only. Add team members under IAM → Groups → `<app>-operators`, then run `apply` so bucket policies admit them. Run `pnpm cella infra operators` to create or repair the app and group policy.

### Repository read key

Private repos require an expiring fine-grained GitHub token scoped solely to the repo with **Contents: read** (public repos need none). Run `pnpm cella infra repository-key` with your operator key to verify and store it in `/runtime/` (re-run to rotate, or submit empty to remove).

### Rotation

`pnpm cella infra status` reports key ages. Rotations redeploy the active release onto fresh machines; old machines keep prior values until replaced.

- **Rotate secrets (`pnpm cella infra rotate-secrets`):** rotates DB login passwords and `rotatable` secrets in `description.yml` (rotate third-party keys in `pnpm cella infra env`). **`data-encryption-key` and `pii-hash-secret` (`DATA_HASH_SECRET`) never auto-rotate**: replacing them makes stored encrypted fields (TOTP/OAuth keys) unreadable or invalidates stored IP/device hashes.
- **Rotate keys (`pnpm cella infra rotate-keys`):** replaces deploy, uploads, and bucket keys (Owner + operator key; uploads/bucket reads fail briefly during replacement). Does not rotate observer or Transloadit keys.
- **Transloadit key:** `iam` creates `<app>-transloadit` once a Transloadit auth key is stored in `env` (paste into Template Credentials; `apply` admits it). Rotate manually in IAM → Applications → `<app>-transloadit`, update Template Credentials, then delete the old key.
- **Compromise, stolen laptop, or offboarding:**
  - *Observer / laptop only:* delete the workstation's `<app>-observer` key in console (and revoke any same-day operator key).
  - *Operator / Owner / deploy-path compromise or departing operator:* remove the user from `<app>-operators`, the Scaleway org, and git; revoke compromised console keys; run `rotate-keys` then `rotate-secrets` in every environment (and re-enroll affected users if non-rotatable data keys leaked).
