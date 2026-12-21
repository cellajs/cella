<!-- review:unreviewed -->
# Keys and rotation

This page explains the [Scaleway IAM](https://www.scaleway.com/en/docs/iam/concepts/) API keys a deployment uses, how to rotate them, and how to recover if a key is lost or leaked.

### TL;DR

Each API key serves one role: an Owner API key for IAM writes, a 24-hour operator key per CLI session, and per-environment deploy, uploads, and bucket keys. Transloadit holds its own write-only key. No machine holds the deploy key, and every interactive key expires within 24 hours. Rotating keys or secrets redeploys the current release onto fresh machines.

## Zones

Trust zones group principals by what Scaleway IAM allows them to access. Permission boundaries exist between zones, not within a zone: anyone who controls the code running with an environment's secrets can read those secrets.

| Zone | Principals | Access |
| --- | --- | --- |
| **Owner** | Your Owner API key (valid for hours) | Full organization access, including IAM writes |
| **Operator** (one per app) | A 24-hour key of `<app>-operator` or a member of `<app>-operators` | All Scaleway products in the app's projects, DNS in the DNS zone's project, and IAM reads; no IAM writes |
| **Deploy path** (one per environment) | Deployed app code, the deploy key, and any key that reads its machines | Environment runtime secrets, machines, private networks, release archives, env files, frontend files, live record, and deploy lease |
| **Outside** | Observer key, builder, build containers, service machines, other environments and apps | No deploy-path keys; each machine reads only its own env file once |

In the deploy path, the deploy engine runs in the [main job](../DEPLOYMENT.md#the-main-job) from the applied engine image. It uses the deploy key to build each machine's env file from runtime secrets and sign URLs for machines and the builder. Target code builds on the builder (which holds no Scaleway key) and only reads the env file delivered to its machines; it never runs alongside the deploy key.

## API keys

Each API key is listed by its Scaleway IAM bearer name.

| Key | Permissions | Network | Stored in | Replaced by |
| --- | --- | --- | --- | --- |
| **Owner API key** (organization Owner) | Full organization access; only key that writes IAM | Any IP | Nowhere (entered at prompt) | Created per task with an expiry of hours; revoked after |
| **Operator** (`<app>-operator` or user in `<app>-operators`) | All products in app projects (including engine image push) and IAM read; no IAM write | Any IP | Nowhere (created on first install, then in console per session) | Expires within 24 hours; **operators** updates policy |
| **Deploy** (`<slug>-<mode>-ci-deploy`) | Environment machines, private NICs, and boot-diag bucket (excluding `dumps/`); reads load balancer and `/runtime/` | Any IP | `deploy-key` in `/engine/` | **rotate-keys** |
| **Observer** (`<app>-observer`) | Read-only on app projects plus `boot-diag/`, `runs/`, and `control/` in boot-diag bucket; no machines, archives, env files, or state | Any IP | `~/.config/<app>/observer.env` | Deleted in console; **iam** issues a new one per workstation |
| **Uploads** (`<slug>-<mode>-uploads`) | Objects in both upload buckets (backend uploads and presigned URLs) | Any IP | `/runtime/` and env files of upload-signing machines | **rotate-keys** |
| **Bucket** (`<slug>-<mode>-bucket-<id>-<access>`) | Objects in one app bucket matching its declared access rights | Any IP | `/runtime/` and env files of machines whose services use it | **rotate-keys** |
| **Transloadit** (`<app>-transloadit`) | Write-only to upload buckets (no read, list, or delete) | Any IP | Transloadit Template Credentials (shown once on creation) | New key in console ([Transloadit key](#transloadit-key)) |

**Bucket keys.** An app declares one key per access entry of each app bucket. Its IAM policy grants project-wide object permissions, while the bucket's own policy restricts access to that bucket. Any project bucket without a policy of its own is accessible to it.

**Owner-level operations.** The CLI prompts for an Owner API key only when writing IAM:

- Initial install
- **operators**
- **rotate-keys**
- **iam**
- Minting a managed key (a scoped key read by an app service, such as an AI key)
- **teardown**

Each command rejects an Owner API key with no expiry or more than 24 hours remaining. Protect the Owner account with MFA and reserve it for IAM and recovery.

**Observer key and workstation security.** Each operator workstation gets its own read-only observer key in `~/.config/<app>/observer.env`, serving every environment from that machine. Run **iam** with an Owner API key on another workstation to issue its key. Because it works from any IP, it has no access to keys, secret values, or app code. **rotate-keys** does not rotate it. The CLI never reads privileged keys from files or environment variables, preventing unattended infrastructure changes.

**Engine image.** The deploy engine image contains engine code and the app description, with no keys or secret values. An apply builds it locally and pushes it to the environment's registry namespace using your operator key without saving that key in your Docker config. Serverless Jobs pulls the image directly from its project's registry; the deploy key holds no registry permissions.

### Deploy key

**What the deploy key cannot write** (requires an operator key or Owner API key):

- IAM, the database instance, or database backups
- VPC, DNS, load balancer, or pools
- Bucket configuration or policies
- Secrets, registry images, or the main job definition
- Pulumi state (no read or write access)

It reads only `/runtime/` values (including connection strings) and shifts traffic only by creating and draining machines, because pool addresses are fixed permanently.

It has write access to private networks and IPAM to attach private NICs at reserved addresses. A leaked deploy key could attach an unauthorized machine to the environment's private network or reserve addresses in it.

Bucket access for the deploy key:

- **Private uploads bucket:** None
- **Public uploads bucket:** `geoip/` only
- **Boot-diag bucket:** `releases/`, `env/`, `boot-diag/`, `runs/`, and `control/` only (never `dumps/`)

**No machine or builder holds the deploy key.** Machine user data carries a boot plan, a secret-free manifest, and URLs signed by the deploy key. The builder writes archives, manifests, and reports through signed URLs as well.

Three rules limit signed URL exposure:

- Each URL targets a single object.
- Machine URLs expire within minutes; builder URLs expire within one hour.
- Once boot diagnostics arrive, the deploy strips the URLs from user data and deletes the env file.

Pulumi state contains no machines and no secret values, and only operators can read it. Stacks use an empty Pulumi passphrase; no separate passphrase needs storage. The state bucket policy restricts access.

### Secret folders

Each environment stores secrets in two folders at the root of its Scaleway project:

- `/runtime/`: One container per value, readable by the deploy key. Holds runtime secrets, uploads key credentials, bucket key credentials, and the repository read key.
- `/engine/`: The deploy key copy and database passwords, readable only by operators.

Changing which services read a value (`runtimeSecrets` in [description.yml](../../infra/description.yml)) requires no IAM change. Each deploy builds a machine's env file from the secrets its services read. Services sharing a machine to save costs share one env file and therefore share those secrets.

### If a key is lost

| Key | Exposure | Recovery |
| --- | --- | --- |
| Owner API key | Full organization access including IAM from any IP | Revoke in console, then run **rotate-keys** in every environment |
| Operator key | All products and secrets in the app's projects until 24-hour expiry | Revoke in console (IAM → Applications → `<app>-operator` → API keys, or your user's keys). If it may have been used, run **rotate-keys** and **rotate-secrets** in every environment |
| Observer key | Read-only views (no machines, images, or secret values) from any IP | Delete that workstation's key in console ([Someone leaves](#someone-leaves)) |
| Deploy key | Environment runtime secrets, machines, private networks, archives, and env files from any IP | Run **rotate-keys**, then **rotate-secrets** |
| Uploads key | Objects in environment upload buckets | Run **rotate-keys** |
| Bucket key | Objects in its app bucket within its declared rights | Run **rotate-keys** |
| Transloadit key | Write-only to upload buckets across all environments (no reads; overwritten files keep prior versions) | Create a new key in console, update Transloadit, then delete the lost key ([Transloadit key](#transloadit-key)) |
| Machine signed URLs | That machine's env file and release archives until expiry | Expire within minutes; run **rotate-secrets** if a URL may have been read |

## Operator key

Privileged commands use a key expiring within 24 hours belonging to `<app>-operator` or your user account in `<app>-operators`. It expires automatically, is never stored on disk, and stays in memory until you exit the CLI.

`pnpm cella infra operators` (`pnpm cella infra` → **more** → **operators**) runs once per app with an Owner API key and is invoked automatically on first install. It creates `<app>-operator`, `<app>-operators`, and the group policy. Installing another environment adds its project to that policy. Staging and production share one operator set named after production's slug.

Add team members under IAM → Groups → `<app>-operators`. Each member inherits the operator application's permissions.

**First key vs. later sessions.** Initial install creates the first operator key during its Owner-level step, prompting only if creation fails. For later sessions, go to [IAM → API keys](https://console.scaleway.com/iam/api-keys) → Generate API key for `<app>-operator` (or your user in `<app>-operators`) with at most a 24-hour expiry, and paste it at the **Operator key** prompt.

**Session validation.** The first privileged command checks the key against IAM and accepts it only when:

- Its bearer is `<app>-operator` or a member of `<app>-operators`
- It has an expiration date
- It has at most 24 hours remaining

For a key just minted during install, the CLI retries IAM verification briefly while policy propagation completes.

**Bucket policies.** Every bucket policy denies principals not explicitly listed, including your Owner API key. Each apply adds `<app>-operator` and every current member of `<app>-operators` to bucket policies. Newly added members gain bucket access after the next apply (run using `<app>-operator` or an already-admitted member).

The inventory in **status** flags any `<app>-operator` key lasting longer than 24 hours. Delete it in the console.

## Repository read key

A private repository requires a read-only token in each environment before its first deploy; public repositories need none. The builder uses it to fetch target commits from the repository specified in root `package.json`, and the main job uses it to read `cella/infra/environments` and list release tags.

1. Create a fine-grained GitHub token with an expiration scoped solely to that repository with **Contents: read** permission.
2. Run `pnpm cella infra repository-key` with your operator key. The CLI verifies that the repository accepts the token, then stores it in `/runtime/` for the next scheduled run.

The token is sent only as an HTTP header and never appears in URLs or build files. Re-run the command to rotate it before expiry, or submit an empty input to remove it.

## Rotation

**status** lists each key's age for visibility (no age is a hard deadline). After a compromise, rotate keys before rotating secrets.

Every rotation finishes by redeploying the current release onto new machines. Existing machines keep the old values until replacement succeeds. Because the current release has already deployed before, a failed replacement does not leave machines stuck on invalidated credentials.

A machine keeps the env file from its first boot, and redeploying the release it already serves changes nothing. Setting, deleting, or importing a value in **env** therefore triggers a rotation-style deploy that replaces all machines (if declined, the next deploy replaces them).

### Rotate secrets

`pnpm cella infra rotate-secrets` (using your operator key) generates fresh passwords for all database logins and rotates every generated secret marked `rotatable` in [description.yml](../../infra/description.yml). Running machines keep old values until replaced; new database connections they open are rejected during the transition.

`data-encryption-key` and `pii-hash-secret` (the stored name of `DATA_HASH_SECRET`) encrypt or hash persisted data. Neither rotates automatically because the app holds one active value for each:

- Replacing `data-encryption-key` makes stored TOTP secrets and OAuth signing keys unreadable.
- Replacing `pii-hash-secret` invalidates stored IP, device, and rate-limit hashes; every browser signs in as a new device.
- After a leak of either, set a new value and re-enroll affected users (re-setup authenticators and replace signing keys). Previously copied data remains readable to anyone holding the old value.

Rotate third-party API keys manually by pasting new values in **env**.

### Rotate keys

`pnpm cella infra` → **more** → **rotate-keys** replaces the deploy, uploads, and bucket keys and deletes the old ones. It prompts for your operator key, then an Owner API key.

After a compromise, run **rotate-keys** once per environment. Check the **status** inventory for any unauthorized keys added by an attacker and delete them in the console.

Running machines retain the deleted uploads and bucket keys until replaced; uploads, presigned URLs, and bucket reads fail during that transition. Revoke the Owner API key afterward.

### Transloadit key

Transloadit writes uploaded files to upload buckets using a single app-wide `<app>-transloadit` application with write-only permissions. A compromise at Transloadit cannot read stored files.

Running `iam` creates this application once an environment stores a Transloadit auth key in **env**. The CLI prints the secret key once without storing it. Paste it into Transloadit's Template Credentials for both upload buckets (each named after its bucket). Upload buckets allow the key starting at the next apply.

**rotate-keys** does not rotate this key. To replace it:

1. In the console, go to IAM → Applications → `<app>-transloadit` → API keys and generate a key without an expiry date.
2. Paste it into both Template Credentials for every environment.
3. Delete the old key in the console.

## A stolen laptop

A workstation holds only the observer key in `~/.config/<app>/observer.env`. Any 24-hour operator key pasted earlier expires automatically.

1. Delete the workstation's observer key in the console ([Someone leaves](#someone-leaves)).
2. If an operator key was created that day, revoke it under IAM → Applications → `<app>-operator` → API keys (or your user's API keys).
3. If the laptop contained your password manager, run **rotate-keys** followed by **rotate-secrets** in every environment.

## Someone leaves

**Observer-only access.** Delete their workstation's key under IAM → Applications → `<app>-observer` → API keys. Each key's description includes its creation date. Other workstations keep working.

**Operator access.** Anyone who ran privileged commands could read all secrets in the app's projects. When they leave:

1. Remove them from `<app>-operators` (IAM → Groups) and from the Scaleway organization (which ends their user API keys). Revoke any `<app>-operator` key created that day under IAM → Applications → `<app>-operator` → API keys.
2. Run **rotate-keys**, then **rotate-secrets**, in every environment. (`data-encryption-key` and `pii-hash-secret` do not rotate here; see [Rotate secrets](#rotate-secrets).)
3. Delete their workstation's observer key as above.
4. Remove them from the git repository.
