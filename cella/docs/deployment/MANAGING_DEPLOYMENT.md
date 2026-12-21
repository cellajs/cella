<!-- review:unreviewed -->
# Managing deployment

How to configure services, apply privileged [Pulumi](https://www.pulumi.com/docs/iac/concepts/) infrastructure changes, manage [Scaleway IAM](https://www.scaleway.com/en/docs/iam/concepts/) keys, and rotate secrets on a running Cella deployment.

### TL;DR

App-specific services, secrets, logins, and buckets live in `cella/infra/description.app.yml`. Privileged infrastructure changes only via `pnpm cella infra apply` on a 24-hour operator key after plan review, while IAM writes require an expiring Owner API key. No runtime machine holds the deploy key, and rotations redeploy onto fresh machines.

## Configuring services

### The description

[description.yml](../../infra/description.yml) declares deployment settings: per-service machine size, replacement strategy, drain time, load balancer route, ports, and env; runtime secrets and consumers; database logins; private buckets; managed keys; and schedule.

**Ports and routes.** Each service sets `port` (and optional `internalPort`). After loading `appConfig`, port mismatches against `appConfig.services` in `shared` fail load and print both values (services absent from `appConfig` and the proxy port are skipped). Services with `lbRoute: path` inherit their route path from `appConfig`.

**Runtime secrets.** Keyed by env var name, each entry specifies `generation: random` (generated on `apply`), `derivedFrom` (computed via a referenced function), or neither (set via `pnpm cella infra env`). Non-secret operator values set `secret: false` to display in plaintext in **env**. Stored secret names never change: generated secrets require an explicit `secretName`, while others default to kebab-case of the variable.

**Validation and references.** Load fails immediately with the offending key path. The file contains no inline app code; code references use `<path>#<export>` under `shared/` or `cella/infra/` (e.g. `frontendHeaders` in [frontend-csp.ts](../../../shared/src/frontend-csp.ts)).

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

Run `pnpm cella infra description --mode <production|staging>` to print the resolved description and every overridden template value alongside both values (plans also report the override count).

### Adding resources

**Add a service:**

1. Add under `services` in `description.app.yml` with port, `lbRoute: path` if path-routed, and DB pool size in `env` if needed.
2. Set `enabled` and matching ports in [config.default.ts](../../../shared/config/config.default.ts).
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
3. Run `pnpm cella infra iam` with an Owner API key ([IAM applications](#iam-applications)).
4. Run `pnpm cella infra apply` to create the bucket and scoped policy.

Changes deploy after `apply`, which bundles both description files into the applied description.

## Applying changes

### Privileged changes

Pulumi manages all **privileged** resources on your operator key: database, VPC, private network, reserved IPs, security groups, load balancer and pools, buckets and policies, secret containers, DNS, main job, schedule, and deploy engine image.

Run `pnpm cella infra apply`:

1. Builds the engine image from tracked git files and pushes it with your operator key (unused until `pulumi up` updates the main job).
2. Displays the plan (drift and new engine image) and confirms once; declining applies nothing.
3. Applies without touching running machines (re-prompting if another apply ran concurrently).
4. Writes `applied.json`, verifies declared DB privileges (failing on error or mismatch), and restarts matching `blocked` or `apply needed` targets.

Use `pnpm cella infra preview` for a non-interactive plan and `pnpm cella infra --debug-provider` to log engine/provider output to `cella/infra/.debug/`. On IAM drift, `apply` aborts and directs you to run `iam`.

**Database protection.** The database instance and logical database are protected against replacement or deletion to avoid destroying data before a successor exists. Any plan attempting either fails and names the resource; run `pulumi state unprotect <urn>` first to replace intentionally. Teardown lifts protection automatically.

### What needs an apply

Each deploy compares the target release against the applied description from the last apply:

- Merged [description.yml](../../infra/description.yml) and `description.app.yml`
- Engine `appConfig` fields (slugs, domain, origins, storage, buckets, CDN URLs, service `enabled` and public URLs, `singleVM`, backup retention)
- Proxy headers (CSP builder or any config field it reads)
- Derived secret functions and their dependencies
- Boot plan contract version, plus Node/pnpm versions and repository URL in root `package.json`

Three rules decide whether a release needs an apply:

- **Same description:** Deploys without an apply.
- **Changed description:** Ends **apply needed** (listing changed fields like `services.search added`) until you apply from a matching checkout.
- **Engine code only:** Engine-only `@cellajs/cli` bumps need no apply; the release deploys on the existing engine and uses the new engine from the next apply onward.

Before building, `apply` compares your checkout against any waiting release and lists differing fields. A checkout ahead of the waiting release proceeds to serve the next release; any other mismatch prompts first ([Apply needed](./RUNBOOKS.md#apply-needed)).

A deploy stops with `"an apply makes it"` if a required resource is missing; non-deploy changes (such as bucket policies) wait for the next apply, and engine changes requiring an apply note this in their alignment. `db-open` and `db-seed` run a Pulumi update preserving the main job image, aborting if no apply has published an image yet to avoid deleting the main job.

### Pull request check

Every PR's `lint` check includes a keyless step reporting whether merging needs an IAM update (declared IAM application or policy changes) or an apply (Pulumi resource or description changes); render failures block merging.

Once ready for review, a release PR runs `release-applied`, failing while its description differs from the last apply of any environment tracking `releases`. Because GitHub holds no key to read `applied.json`, each apply sets `INFRA_APPLIED_DESCRIPTION_<MODE>` via local `gh` (or prints the manual command).

### IAM applications

Each environment declares IAM applications for its deploy key, uploads key (`s3Access`), and each app bucket access entry (`buckets`). Machines and builders use signed URLs instead. Toggling `enabled` or `singleVM`, or changing secret consumers, needs no IAM change.

Only an Owner API key writes IAM; deploys never read it. Run `pnpm cella infra iam` after policy upgrades (including the deploy key policy). It diffs via the observer key and prompts for an Owner key only when changes are needed:

- Creates declared uploads and bucket apps and API keys
- Deletes undeclared policies and keys on declared apps
- Creates the app-wide Transloadit app when a Transloadit auth key is stored; upload buckets admit it on the next apply ([Transloadit key](#transloadit-key))

Run `iam` for any new bucket access before the `apply` that creates its bucket; `apply` aborts while live IAM differs from declared state.

## Keys and rotation

### Trust zones

Boundaries sit between trust zones, not within one: anyone controlling code running with an environment's secrets can read them.

- **Owner:** Short-lived Owner API key; only IAM writer.
- **Operator** (per app): 24-hour `<app>-operator` or `<app>-operators` key; manages app projects and DNS, IAM read-only.
- **Deploy path** (per environment): Deploy key and deployed app code; reaches runtime secrets, machines, private networks, archives, env files, and live record.
- **Outside:** Observer key, builder, build containers, and other environments/apps; no deploy-path keys.

The engine runs in the [main job](../DEPLOYMENT.md#the-main-job) on the applied engine image. Target code builds on the key-free builder and reads only its machine's one-time env file, never running beside the deploy key.

### API keys

Listed by Scaleway IAM bearer name (all work from any IP):

| Key | Permissions | Stored in | Replaced by |
| --- | --- | --- | --- |
| **Owner API key** (org Owner) | Full org access; only IAM writer | Prompt only | Per task (hours expiry); revoke after |
| **Operator** (`<app>-operator` / `<app>-operators` user) | All products in app projects (incl. image push), DNS, IAM read | Console per session | Expires ≤24h; **operators** updates policy |
| **Deploy** (`<slug>-<mode>-ci-deploy`) | Machines, private NICs, boot-diag (not `dumps/`); reads LB and `/runtime/` | `deploy-key` in `/engine/` | **rotate-keys** |
| **Observer** (`<app>-observer`) | Read-only on app projects plus `boot-diag/`, `runs/`, `control/` | `~/.config/<app>/observer.env` | Console delete; **iam** issues per workstation |
| **Uploads** (`<slug>-<mode>-uploads`) | Objects in both upload buckets | `/runtime/` and upload-signing env files | **rotate-keys** |
| **Bucket** (`<slug>-<mode>-bucket-<id>-<access>`) | Objects in one app bucket per declared rights | `/runtime/` and consuming env files | **rotate-keys** |
| **Transloadit** (`<app>-transloadit`) | Write-only to upload buckets (no read/list/delete) | Template Credentials (shown once) | New console key ([Transloadit key](#transloadit-key)) |

**Bucket keys.** Each app bucket access entry has its own key. Its IAM policy grants project-wide object permissions while the bucket policy restricts it to that bucket; any project bucket without its own policy is exposed to it.

**Owner-level operations.** The CLI prompts for an Owner API key only for IAM writes: install, **operators**, **rotate-keys**, **iam**, minting a managed key (such as an AI key), and **teardown**. Each rejects keys without expiry or >24 hours remaining. Protect the Owner account with MFA.

**Engine image.** Holds only engine code and the app description (no keys or secrets). `apply` pushes via your operator key without saving Docker credentials; Serverless Jobs pulls it directly and the deploy key has no registry access.

### Deploy key

Cannot write IAM, database or backups, VPC, DNS, LB, pools, bucket config/policies, secrets, registry images, or the main job, and has no Pulumi state access. It shifts traffic only by creating and draining machines on fixed pool addresses.

**Private network exposure.** Because it writes private networks and IPAM for reserved private NICs, a leaked deploy key could attach an unauthorized machine to the private network or reserve addresses.

| Bucket | Deploy key access |
| --- | --- |
| Private uploads | None |
| Public uploads | `geoip/` only |
| Boot-diag | `releases/`, `env/`, `boot-diag/`, `runs/`, `control/` (never `dumps/`) |

**Signed URLs.** Machines and builders never hold the deploy key; both use URLs it signs under three limits:

- Each URL targets one object.
- Machine URLs expire within minutes; builder URLs expire within one hour.
- Once boot diagnostics arrive, the deploy strips URLs from user data and deletes the env file.

**Pulumi state.** Contains no machines or secrets, restricted to operators by its bucket policy, with an empty Pulumi passphrase (nothing extra to store).

### Secret folders

Each project root holds two folders:

- `/runtime/`: Deploy-key readable (runtime secrets, uploads/bucket keys, repository read key).
- `/engine/`: Operator-only (deploy key copy, database passwords).

Changing secret consumers (`runtimeSecrets` in [description.yml](../../infra/description.yml)) needs no IAM change. Services sharing a machine share one env file and those secrets.

### If a key is lost

| Key | Exposure | Recovery |
| --- | --- | --- |
| Owner API key | Full org access including IAM | Revoke in console; run **rotate-keys** in every environment |
| Operator key | App projects and secrets until 24h expiry | Revoke in console (`<app>-operator` or user keys); if possibly used, run **rotate-keys** and **rotate-secrets** in every environment |
| Observer key | Read-only views (no machines, images, secrets) | Delete workstation key under IAM → Applications → `<app>-observer` → API keys |
| Deploy key | Runtime secrets, machines, private networks, archives, env files | Run **rotate-keys**, then **rotate-secrets** |
| Uploads / bucket key | Upload buckets, or app bucket within declared rights | Run **rotate-keys** |
| Transloadit key | Write-only to upload buckets (overwrites keep prior versions) | Replace in console and Transloadit ([Transloadit key](#transloadit-key)) |
| Machine signed URLs | Machine env file and release archives until expiry | Expire within minutes; run **rotate-secrets** if possibly read |

### Operator key

Privileged commands require a ≤24-hour key of `<app>-operator` or a `<app>-operators` user, kept only in memory.

`pnpm cella infra operators` (`pnpm cella infra` → **more** → **operators**) runs on install with an Owner key to create `<app>-operator`, `<app>-operators`, and the shared group policy (named after production's slug). Add members under IAM → Groups → `<app>-operators`.

Install mints the first key automatically; later sessions generate a ≤24-hour key at [IAM → API keys](https://console.scaleway.com/iam/api-keys). The first privileged command verifies bearer, expiry, and ≤24h remaining (retrying briefly during install IAM propagation). **status** flags `<app>-operator` keys lasting over 24 hours for console deletion.

**Bucket policies.** Every bucket policy denies unlisted principals, including Owner keys. Each apply adds `<app>-operator` and current `<app>-operators` members; new members gain access after the next apply run by `<app>-operator` or an already-admitted member.

### Repository read key

Private repos need a read-only GitHub token per environment before the first deploy (public repos need none). The builder fetches commits from root `package.json`'s repo; the main job reads `cella/infra/environments` and release tags.

1. Create an expiring fine-grained GitHub token scoped solely to that repo with **Contents: read**.
2. Run `pnpm cella infra repository-key` with your operator key to verify and store it in `/runtime/`.

Sent only as an HTTP header (never in URLs or builds). Re-run to rotate before expiry, or submit empty input to remove.

### Key files

- `~/.config/<app>/observer.env`: workstation read-only observer key shared across all environments, checkouts, and worktrees (never committed; run `pnpm cella infra iam` with an Owner key on new workstations). It cannot read keys, secrets, or app code, and **rotate-keys** does not rotate it.
- `cella/infra/.env.<mode>`: local per-environment overrides taking precedence over shell vars (isolating staging from production). Kept at `0600`; any `SCW_ACCESS_KEY` or `SCW_SECRET_KEY` inside is skipped with a warning.
- `cella/infra/Pulumi.<mode>.yaml`: committed stack file storing `infra:projectId`.
- Bare `cella/infra/.env`: never read.

The CLI never reads privileged keys from files or env vars and strips `SCW_OWNER_*` with a notice. One-day operator keys come from the prompt (or in memory during an install's Owner-level step).

### Rotation

**status** lists key ages (no hard deadline). After a compromise, rotate keys before secrets.

Rotations redeploy the current release onto fresh machines while old machines keep prior values until replaced. Because machines keep boot-time env files, **env** edits also offer a replacement deploy (declining defers to the next deploy).

### Rotate secrets

`pnpm cella infra rotate-secrets` (operator key) rotates all database login passwords and every `rotatable` secret in [description.yml](../../infra/description.yml). Old machines keep prior values until replaced; new DB connections fail during the transition. Rotate third-party API keys in **env**.

`data-encryption-key` and `pii-hash-secret` (`DATA_HASH_SECRET`) never auto-rotate because the app holds one active value for each:

- Replacing `data-encryption-key` makes stored TOTP secrets and OAuth signing keys unreadable.
- Replacing `pii-hash-secret` invalidates stored IP, device, and rate-limit hashes; every browser signs in as a new device.
- After a leak of either, set a new value and re-enroll affected users (re-setup authenticators, replace signing keys). Copied data stays readable to holders of the old value.

### Rotate keys

`pnpm cella infra` → **more** → **rotate-keys** (operator key, then Owner API key) replaces deploy, uploads, and bucket keys and deletes old ones. It does not rotate observer or Transloadit keys.

Running machines keep deleted uploads and bucket keys until replaced; uploads, presigned URLs, and bucket reads fail during that transition. After a compromise, run **rotate-keys** in every environment, check **status** for unauthorized console keys, and revoke the Owner key.

### Transloadit key

Transloadit writes to upload buckets via one app-wide write-only `<app>-transloadit` application; a Transloadit compromise cannot read stored files.

Running `iam` creates it once an environment stores a Transloadit auth key in **env**, printing the secret once without storing it. Paste it into Template Credentials for both upload buckets (named after each bucket); upload buckets admit it on the next apply.

**rotate-keys** does not rotate this key. To replace it:

1. Under IAM → Applications → `<app>-transloadit` → API keys, generate a key without expiry.
2. Paste it into both Template Credentials for every environment.
3. Delete the old key in the console.

### A stolen laptop

A workstation holds only `~/.config/<app>/observer.env`; any 24-hour operator key expires automatically.

1. Follow [If a key is lost](#if-a-key-is-lost) to delete the observer key and revoke any same-day operator key.
2. If the laptop held your password manager, run **rotate-keys** then **rotate-secrets** in every environment.

### Someone leaves

**Observer-only.** Follow [If a key is lost](#if-a-key-is-lost) to delete their workstation key (descriptions show creation dates); other workstations keep working.

**Operator.** Anyone who ran privileged commands could read all project secrets:

1. Remove them from `<app>-operators` (IAM → Groups) and the Scaleway org, and revoke any same-day `<app>-operator` key.
2. Follow [If a key is lost](#if-a-key-is-lost): run **rotate-keys**, then **rotate-secrets**, in every environment (`data-encryption-key` and `pii-hash-secret` do not rotate; see [Rotate secrets](#rotate-secrets)).
3. Delete their observer key and remove them from the git repo.
