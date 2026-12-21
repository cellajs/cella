<!-- review:unreviewed -->
# Keys and rotation

How [Scaleway IAM](https://www.scaleway.com/en/docs/iam/concepts/) API keys are scoped, rotated, and recovered after loss or leak.

### TL;DR

Each key serves one role: an Owner API key for IAM writes, a 24-hour operator key per session, per-environment deploy, uploads, and bucket keys, and a write-only Transloadit key. No machine holds the deploy key, interactive keys expire within 24 hours, and rotations redeploy onto fresh machines.

## Zones

Boundaries sit between trust zones, not within one: anyone controlling code running with an environment's secrets can read them.

- **Owner:** Short-lived Owner API key; only IAM writer.
- **Operator** (per app): 24-hour `<app>-operator` or `<app>-operators` key; manages app projects and DNS, IAM read-only.
- **Deploy path** (per environment): Deploy key and deployed app code; reaches runtime secrets, machines, private networks, archives, env files, and live record.
- **Outside:** Observer key, builder, build containers, and other environments/apps; no deploy-path keys.

The engine runs in the [main job](../DEPLOYMENT.md#the-main-job) on the applied engine image. Target code builds on the key-free builder and reads only its machine's one-time env file, never running beside the deploy key.

## API keys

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

**Observer key and workstations.** Each workstation keeps its own read-only observer key in `~/.config/<app>/observer.env` covering all environments (run **iam** with an Owner key on new machines). It cannot read keys, secrets, or app code, and **rotate-keys** does not rotate it. The CLI never reads privileged keys from files or env vars.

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

## Operator key

Privileged commands require a ≤24-hour key of `<app>-operator` or a `<app>-operators` user, kept only in memory.

`pnpm cella infra operators` (`pnpm cella infra` → **more** → **operators**) runs on install with an Owner key to create `<app>-operator`, `<app>-operators`, and the shared group policy (named after production's slug). Add members under IAM → Groups → `<app>-operators`.

Install mints the first key automatically; later sessions generate a ≤24-hour key at [IAM → API keys](https://console.scaleway.com/iam/api-keys). The first privileged command verifies bearer, expiry, and ≤24h remaining (retrying briefly during install IAM propagation). **status** flags `<app>-operator` keys lasting over 24 hours for console deletion.

**Bucket policies.** Every bucket policy denies unlisted principals, including Owner keys. Each apply adds `<app>-operator` and current `<app>-operators` members; new members gain access after the next apply run by `<app>-operator` or an already-admitted member.

## Repository read key

Private repos need a read-only GitHub token per environment before the first deploy (public repos need none). The builder fetches commits from root `package.json`'s repo; the main job reads `cella/infra/environments` and release tags.

1. Create an expiring fine-grained GitHub token scoped solely to that repo with **Contents: read**.
2. Run `pnpm cella infra repository-key` with your operator key to verify and store it in `/runtime/`.

Sent only as an HTTP header (never in URLs or builds). Re-run to rotate before expiry, or submit empty input to remove.

## Rotation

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

## A stolen laptop

A workstation holds only `~/.config/<app>/observer.env`; any 24-hour operator key expires automatically.

1. Follow [If a key is lost](#if-a-key-is-lost) to delete the observer key and revoke any same-day operator key.
2. If the laptop held your password manager, run **rotate-keys** then **rotate-secrets** in every environment.

## Someone leaves

**Observer-only.** Follow [If a key is lost](#if-a-key-is-lost) to delete their workstation key (descriptions show creation dates); other workstations keep working.

**Operator.** Anyone who ran privileged commands could read all project secrets:

1. Remove them from `<app>-operators` (IAM → Groups) and the Scaleway org, and revoke any same-day `<app>-operator` key.
2. Follow [If a key is lost](#if-a-key-is-lost): run **rotate-keys**, then **rotate-secrets**, in every environment (`data-encryption-key` and `pii-hash-secret` do not rotate; see [Rotate secrets](#rotate-secrets)).
3. Delete their observer key and remove them from the git repo.
