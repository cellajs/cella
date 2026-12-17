<!-- review:unreviewed -->
# Keys and rotation

This page explains the [Scaleway IAM](https://www.scaleway.com/en/docs/iam/concepts/) keys a deployment uses, how to rotate them, and what to do when one is lost.

### TL;DR

Every key does one kind of work: an Owner API key for IAM writes, a one-day operator key per sitting, a deploy key and an uploads key per environment. Transloadit holds a write-only key of its own. No machine holds the deploy key, and every key pasted at the prompt dies within a day. Rotating keys or secrets redeploys the current release on new machines.

## Zones

Zones sort the holders by what they reach. A wall is a call Scaleway refuses. Every wall stands between two zones, and none between two holders of one zone: whoever chooses the code that runs with an environment's secrets reads them.

| Zone | Holders | Reaches |
| --- | --- | --- |
| **Owner** | Your Owner API key, for hours | The organization, IAM included |
| **Operator**, one per app | A one-day key of the app's operator application, or of a member of its operators group | Every product of the app's projects and DNS in the DNS zone's project. No IAM write |
| **Deploy path**, one per environment | The code it deploys, the deploy key, any key that reads its machines | The environment's runtime secrets, machines, private networks, release archives, env files, frontend files, the live record and the lease |
| **Outside** | The observer, the builder, the build containers, a service's machine, other environments and apps | No key of the deploy path. A machine reads its own env file, once |

In the deploy path, a deploy composes each machine's env file from the runtime values on the deploy key. It also signs the links that machines and the builder fetch and write through.

The code it deploys reads the values its machines receive, and never runs beside the deploy key. The [main job](../DEPLOYMENT.md#the-main-job) runs the deploy engine from the engine image an apply published. The target's code builds on the builder, which holds no Scaleway key.

## API keys

Every key is named after its bearer, the way the Scaleway console shows it.

| Key | Does | Works from | Kept in | Replaced by |
| --- | --- | --- | --- | --- |
| **Owner API key**: your own, as organization Owner | Everything. The one key that writes IAM | Any address | Nowhere: typed at the prompt | Made per occasion with an expiry of hours, revoked after |
| **Operator**: `<app>-operator`, or your own user in `<app>-operators` | Every product in the app's projects, the engine image's push included, and IAM read. No IAM write | Any address, within the day | Nowhere: made by a first install, then in the console at each sitting | Ends by itself. **operators** rewrites the policy |
| **Deploy**: `<slug>-<mode>-ci-deploy` | One environment's machines with their private NICs, and its boot-diag bucket but the final dumps. Reads the load balancer and the runtime folder | Any address | `deploy-key` in the engine folder | **rotate-keys** |
| **Observer**: `<app>-observer` | Read-only on the app's projects, and on the boot diagnostics, run records and `control/` of the boot-diag bucket. No machine, archive, env file or state | Any address | `~/.config/<app>/observer.env` | Deleted in the console. **identities** makes a machine a new one |
| **Uploads**: `<slug>-<mode>-uploads` | Objects of the two upload buckets: the backend's uploads and presigned URLs | Any address | The runtime folder, and the env file of each machine that signs uploads | **rotate-keys** |
| **Bucket**: `<slug>-<mode>-bucket-<id>-<access>` | Objects of one app bucket, within the rights its access declares | Any address | The runtime folder, and the env file of each machine whose services read it | **rotate-keys** |
| **Transloadit**: `<app>-transloadit` | Writes objects of the upload buckets. No read, no list, no delete | Any address | Transloadit's Template Credentials. Shown once when made | A new key in the console ([Transloadit key](#transloadit-key)) |

**Bucket keys.** An app declares a key per access to each of its buckets. The key's rights are object permissions on the whole project. The bucket's policy is what limits the key to its bucket. A bucket of the project without a policy of its own is open to it.

**Owner moments.** The CLI asks for an Owner API key only where IAM is written:

- a first install
- **operators**
- **rotate-keys**
- **identities**
- minting a managed key: a scoped key an app service reads, such as an AI key
- **teardown**

Each one refuses a key without an expiry or with more than a day left. Such a key would write IAM from every address between the moments. Keep the Owner account for recovery, with MFA.

**The observer** only reads. It has one key per operator machine, which serves every environment there. Running **identities** on another machine, with your Owner API key, makes that machine its own. The key works from any address, and therefore reads nothing that holds a key, a secret value or the app's code. **rotate-keys** leaves it alone.

Nothing on an operator machine changes infrastructure with nobody at the prompt. Its `~/.config/<app>/observer.env` holds the observer key and nothing a change needs. The CLI reads no privileged key from a file or the environment.

**The engine image** holds the engine's code and the description of the app, and no key or secret value. An apply builds it on your machine and pushes it to the environment's registry namespace with your operator key. Your own Docker config never holds that key.

No key of the engine's pulls the image: Serverless Jobs pulls it for each run from the registry of the job's own project. The deploy key holds no registry right.

### Deploy key

**What the deploy key cannot do.** It writes none of these, which take the operator key or an Owner moment:

- IAM, the database instance or its backups
- the VPC, DNS, the load balancer or a pool
- a bucket's configuration or policy
- a secret, an image or the job definition
- the Pulumi state, which it does not reach at all

It reads the runtime folder's values only, connection strings included. It moves traffic only by the machines it makes and drains, as every pool lists the reserved addresses for good.

It does write private networks and IPAM, which a private NIC at a reserved address needs. A leaked key can attach a machine of its own to the environment's network, or reserve addresses in it.

Of the buckets, it reaches:

- **Private uploads bucket:** never
- **Public uploads bucket:** only `geoip/`
- **Boot-diag bucket:** only `releases/`, `env/`, `boot-diag/`, `runs/` and `control/`, never `dumps/`

**No machine or builder holds the deploy key.** A machine's user data carries its boot plan, its manifest and links the deploy signed. The manifest holds no secret. The builder writes its archives, the manifest and its reports through signed links too.

Three rules limit what a link exposes:

- It names one object.
- A machine's link ends within minutes, the builder's within the hour.
- Once the boot diagnostics arrived, the deploy strips the links from the user data and deletes the env file.

The Pulumi state holds no machine and no secret value, and only the operator reads it. Every stack takes Pulumi's empty passphrase, which leaves nothing to store or to lose. The state bucket's policy guards the state.

### Secret folders

An environment's secret folders sit at the root of its own Scaleway project:

- `/runtime/`: one container per value, read by the deploy key
- `/engine/`: the deploy key's copy and the database passwords, read only by the operator

`/runtime/` holds every runtime secret, the halves of the uploads key and of each bucket key, and the repository read key. A change in which services read a value writes no IAM: a deploy composes each machine's env file from the values its services read (`runtimeSecrets` in [description.yml](../../infra/description.yml)).

Services that share a machine to save costs share their secrets too: they read one env file.

### If a key is lost

| Key | Whoever holds it reaches | What you do |
| --- | --- | --- |
| Owner API key | Everything, IAM included, from every address | Revoke it in the console. Then **rotate-keys** in each environment |
| Operator key | Every product and secret of the app's projects, until it ends within the day | Revoke it in the console: IAM → Applications → `<app>-operator` → API keys, or your user's keys. When it may have been used, **rotate-keys** and **rotate-secrets** in each environment |
| Observer key | Read-only views, no machine, image or secret value, from any address | Delete that machine's key in the console ([Someone leaves](#someone-leaves)) |
| Deploy key | Its environment's runtime secrets, machines, private networks, archives and env files, from any address | **rotate-keys**, then **rotate-secrets** |
| Uploads key | The objects of its environment's upload buckets | **rotate-keys** |
| Bucket key | The objects of its app bucket, within its rights | **rotate-keys** |
| Transloadit key | Writes to the upload buckets of every environment. It reads no file, and a file it replaces keeps its earlier version | A new key in the console, then delete the lost one ([Transloadit key](#transloadit-key)) |
| A machine's links | While they last, its own env file and the release's archives | They end within minutes. **rotate-secrets** when a link may have been read |

## Operator key

A privileged command runs on a key that ends within a day. It is a key of the `<app>-operator` application, or your own as a member of the `<app>-operators` group. It dies by itself. Nothing is stored, and nothing is revoked after.

`pnpm cella infra` → **more** → **operators** (`pnpm cella infra operators`) runs once per app with your Owner API key. A first install runs it for you. It makes the `<app>-operator` application and the `<app>-operators` group, and writes one policy, the group's.

A new environment's install adds its project to the policy. Staging and production share one set of operators, since the name is production's slug.

Add members in IAM → Groups → `<app>-operators`. Each member then holds what the application holds.

**The first key.** An environment's install makes it in its Owner moment, once the operators are written. An install asks for no operator key unless that key could not be made.

**A sitting.** Later keys are made in the console at the start of a sitting. Go to [IAM → API keys](https://console.scaleway.com/iam/api-keys) → Generate API key, with `<app>-operator` as its bearer and an expiration of a day at most. A member of `<app>-operators` can use their user → API keys, with the same expiration. Paste the key at the first command that changes something.

**How a session is unlocked.** The first command that changes something or reads the state asks for the key at the **Operator key** prompt. The CLI then asks IAM who bears the key.

It accepts a key only when:

- its bearer is the operator application or a user the operators group lists
- it has an end date
- it has a day left at most

A key that leaks must die within the day. For a key the install just made, the CLI asks IAM again a few times, as a new key's policy holds only after a moment.

The key stays in memory until you quit. Every command of the run uses it.

**Buckets.** A bucket policy refuses every principal it does not name, your Owner API key included. Each policy names the operator application and every member of the group, as the apply finds them in IAM. A member you add reaches the buckets only after the next apply. Run that apply on the application's key or an admitted member's.

The inventory in **status** names a key of the operator application that outlives a day. Delete it in the console.

## Repository read key

A private repository needs a read-only key in each environment before its first deploy, and a public one nothing. The builder fetches the target commit with it from the repository the root `package.json` names. The main job reads the environments file and lists the release tags there with it too.

1. Make a fine-grained GitHub token with an expiry for that repository only. Give it **Contents: read** and nothing else.
2. Run `pnpm cella infra repository-key` on your operator key. It checks that the repository answers to the token. Then it stores the token in the environment's runtime folder, where the next scheduled run reads it.

The token goes as a header with each fetch, in no URL and no file the build sees. Run the command again to replace it before it expires. An empty answer removes it.

## Rotation

**status** lists every key's age. No age is a deadline. After a compromise, rotate keys first.

A rotation ends by redeploying the current release on new machines: until one succeeds, machines keep the old values. A target that fails never leaves the machines on what the rotation replaced: the current release deployed once already.

A machine keeps the env file of its first boot, and a deploy of the release it runs changes nothing. Setting, deleting or importing an operator value in **env** therefore counts as a rotation. It rotates no value of its own, and the deploy it offers replaces every machine like a rotation's. Declined, the next deploy does.

### Rotate secrets

`pnpm cella infra rotate-secrets`, on the operator key, sets a fresh password on every database login. It also sets a fresh value for every generated secret marked `rotatable` in [description.yml](../../infra/description.yml). The running machines keep the old values in their env files until the deploy replaces them. Meanwhile the database refuses the new connections they open.

`data-encryption-key` and `pii-hash-secret`, the store name of `DATA_HASH_SECRET`, encrypt or hash stored data. Neither rotates here or in the app, which holds one value of each.

A new encryption key leaves every stored TOTP secret and OAuth signing key unreadable. A new hashing secret leaves every stored IP, device and rate-limit hash unmatched. Each browser then signs in as a new device.

After a leak of either, the recovery is a new value and re-enrolment. Users set up their authenticator again, and the signing keys are replaced. Data copied before the change stays readable to whoever holds the old value.

You paste third-party keys anew in **env**.

### Rotate keys

`pnpm cella infra` → **more** → **rotate-keys** replaces the deploy key, the uploads key and each bucket key, and deletes the old ones. It asks for your operator key first, then an Owner API key.

After a compromise, run **rotate-keys** once per environment: it covers the deploy, uploads and bucket keys. The inventory names a key an intruder added. Delete it in the console.

The running machines hold the deleted uploads and bucket keys in their env files. Their uploads, presigned URLs and bucket reads fail until a redeploy of the current release replaces them. Afterwards, revoke the Owner API key you pasted.

### Transloadit key

Transloadit stores each uploaded file in an upload bucket with a key of the `<app>-transloadit` application. The key writes objects and nothing else. A leak at Transloadit reads no stored file. One application serves every environment of the app.

An IAM update makes the application once you store an environment's Transloadit auth key in **env**. It shows the key once and stores it nowhere. Paste it into the Template Credentials Transloadit holds for the two upload buckets, each named after its bucket. The buckets admit the key from the next apply.

A key rotation leaves this key alone. To replace it:

1. In the console, go to IAM → Applications → `<app>-transloadit` → API keys and generate a key without an end date.
2. Paste it into both Template Credentials of every environment.
3. Delete the old key in the console.

## A stolen laptop

The laptop holds the observer key in `~/.config/<app>/observer.env` and nothing else. A one-day operator key pasted that day dies by itself.

1. Delete the laptop's observer key in the console ([Someone leaves](#someone-leaves)).
2. When an operator key was made that day, revoke it in the console: IAM → Applications → `<app>-operator` → API keys, or your user's keys.
3. When the laptop held your password manager, run **rotate-keys**, then **rotate-secrets**, in each environment.

## Someone leaves

A person who only observed holds the observer key of their own machine. Delete that key in the console at IAM → Applications → `<app>-observer` → API keys. Each key's description names the day it was made. The other machines keep theirs.

A person who ran privileged commands did so on one-day keys, each gone within its day. Meanwhile they could read every secret of the app's projects. When they leave:

1. Remove them from `<app>-operators` in IAM → Groups and from the Scaleway organization. Removal from the organization ends their user's keys. Revoke a key of `<app>-operator` made that day, in IAM → Applications → `<app>-operator` → API keys.
2. **rotate-keys**, then **rotate-secrets**, in each environment. `data-encryption-key` and `pii-hash-secret` do not rotate here ([Rotate secrets](#rotate-secrets)).
3. Delete their machine's observer key, as above.
4. Remove the person from the repository.
