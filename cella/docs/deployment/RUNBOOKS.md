<!-- review:unreviewed -->
# Runbooks

This page collects the procedures for a running deployment on [Scaleway](https://www.scaleway.com/en/docs/) with the [Infra CLI](../../infra/README.md), from a failed deploy to tearing a stack down.

### TL;DR

Every procedure on the stack runs through the Infra CLI or the Scaleway console, since machines take no logins. Resetting the database
is a hard outage, for pre-production or a planned stop. A teardown deletes everything that runs or costs and keeps what
cannot be made again for the next install. A clean slate deletes that too.

## Debug a failed deploy

**deploy-now** ends a run that did not deploy with one sentence on whose side the failure is, then the release your users still get. `pnpm cella infra logs`, adding `--mode staging` for staging, shows the same sentence under a run's header, with the step that failed and a failed machine's boot error. The home's **Last deploy** line says it too. The sentence names one of four sides:

- **Scaleway's side:** its API failed under the deploy, it had no machine of that type in stock, or a machine booted slower than its links lasted. Your code never ran there. **deploy-now** offers a retry, which usually passes. Raise a reached quota in the console at Organization → Quotas.
- **The release's side:** its build failed, a new machine crashed at boot, or the smoke tests failed on it. The sentence names the report to read.
- **Your side:** a value is missing ([A blocked deploy](#a-blocked-deploy)), or the release changes the infrastructure ([Apply needed](#apply-needed)).
- **Not known:** the recorded error, or a new machine that never answered its health check, which is almost always a crash at boot, not the load balancer.

Where the old machine kept serving, the deploy deleted the new one. A stop-first role, whose old machine goes first, keeps its failed machine. A role that switched before the failure serves the target. The next run of the same target switches only the rest.

1. **Read the boot diagnostics first.** `pnpm cella infra logs --sha <sha>` prints each machine's boot diagnostics of that release with the builder's report, a crashed container's output included. Missing boot diagnostics mean the agent never finished its boot. The machine's serial console then shows how far it got: Scaleway console → Instances → the machine → Console. A deleted machine's console is gone with it. For a boot that never reports, start the same target with a raised retry counter and read the console while the deploy waits.
2. **Reproduce locally.** Build the image at the release's commit, or `docker load` its archive from `releases/<sha>/images/` in the boot-diag bucket. `docker run` it with minimal valid env vars. A failing import such as `ERR_MODULE_NOT_FOUND` shows in seconds.
3. **Check the usual causes:**
   - a package the image lacks: `pnpm boot:check` catches one missing from `dependencies`
   - a secret value of several lines ([Runtime secret delivery](../DEPLOYMENT.md#runtime-secret-delivery))
   - an image older than a change to the database or the secrets it expects
   - a privilege the provider's permission level gave `runtime_role` or `yjs_role`, named in the migrate companion's error: set that login's level to `readonly` with the command of [Restore a backup](#restore-a-backup), then run the same target right away. Until its release gives the privileges again, the app reads but writes nothing.
   - a database login the release misses: run **apply**, which makes the three logins, then the same target
   - a database instance below the PostgreSQL release `backend/src/db/server-version.ts` names: every deploy fails until the instance runs it
   - node-postgres checking the TLS hostname against the IP it dialed
   - "an apply makes it": run **apply**, then the same target

## A blocked deploy

A run ends blocked when a value it needs is missing. The running release stays: a blocked run booted no machine of the release. **deploy-now**, **logs** and the home's **Last deploy** line name the value it waits for. What stores it depends on its kind:

- **An operator value:** `pnpm cella infra env` says above its table which deploy waits for which values, and lists each first as `missing · required`. Pick its row and set it. Storing it starts the target again.
- **A generated or database value:** `pnpm cella infra apply`.
- **The uploads key or a bucket key:** `pnpm cella infra iam`.

No scheduled run starts a blocked target again. Storing the value or the apply does, when the target describes the app as the last apply did. Any other target stays, and a line says why. A target that was never built stays after an apply from another commit: **deploy-now** starts it.

## Apply needed

A release that changes the infrastructure waits for an apply. A run ends **apply needed** when its target describes the app differently from the deploy engine the last apply published ([What needs an apply](./CHANGING_INFRASTRUCTURE.md#what-needs-an-apply)). The running release stays. **logs** names the fields that differ, such as `services.search added`. For a release built without its description, it shows the two hashes.

1. Check out the target's commit, for production its release tag. Run `pnpm cella infra apply --mode <env>`. Before it builds, it compares this checkout's description with the waiting release's. When they differ, it names the fields and shows the command that checks out the release, `git switch --detach <tag>`. A checkout past the release goes on: its apply serves the next release, and this one stays waiting. Any other checkout gets a question first, whose default answer ends the apply. From the right checkout it publishes that checkout's engine and starts the target again at its end.
2. "did not start from the engine image an apply publishes" means the run started on a definition older than the applied engine. The apply in step 1 rewrites it.
3. "reports no description" means the target is older than the applied engine, which cannot deploy it. Deploy a newer release, or roll forward.
4. "The image describes … the apply as …" during the apply's build has two causes. The apply's shell overrides a config value such as `APP_ORIGIN`, or the description needs a file git does not track. Unset the override or `git add` the file, then apply again.

## Roll back

A rollback deploys an earlier release on the same forward path: no old machine is kept to switch back to. `pnpm cella infra releases` lists the last ten releases, newest first. Each shows when it merged, how its deploy ended and whether it serves.

1. Pick an earlier release. With your operator key it says whether the release's build is kept for the deploy to reuse, and whether the release describes the app as the applied engine does. One that does not needs an apply from a checkout at that release first ([Apply needed](#apply-needed)). One older than the applied engine cannot be deployed: roll forward then.
2. Confirm, and it deploys the release and follows it as **deploy-now** does.

The environment stays on that release until one of these:

- **Production:** the next release.
- **Staging:** a move of its branch.
- **Either, after 60 days:** the target's run records expire, and the next scheduled run deploys the target again.

To hold longer, add the line `<mode> <tag>` to `cella/infra/environments`.

A rotation of keys or secrets keeps the rollback: it redeploys the current release and starts the target only when the target has no run yet. To leave a release behind for good, commit a revert and publish the next release.

## A stale lease

The lease lets one deploy or operator command run at a time. One that dies holds the lease until it lapses within minutes. The next run waits for it, and `pnpm cella infra status` reports it.

1. `pnpm cella infra unlock` removes an expired lease at once. It removes an active one only after you confirm. Check `pnpm cella infra logs` first, since an active lease most likely belongs to a run still going.
2. A deploy that died mid-switch may have left a machine on the idle slot. Leave it: the next deploy drains and deletes it before it boots there.
3. **unlock** then lists the operations an interrupted apply left in the Pulumi state. When all of them are creates, it offers to drop them. It keeps a state export in `cella/infra/.state-backups/` as the rollback. Check the Scaleway console for each resource first. A create that went through left a resource the state does not track.
4. An interrupted update or delete stays. Run the `pulumi refresh` that **unlock** prints, logged in with the operator key, with `PULUMI_CONFIG_PASSPHRASE` set and empty.
5. An apply may fail to delete a resource the program no longer declares, as the resource itself is gone already. `pnpm cella infra state-remove` takes its URN out of the state.

## A page stuck on the apex

A visitor who opens the bare domain (the apex) sees an old release that loads nothing, while a fresh browser on the same address lands on `www`. Their browser keeps a service worker from a deploy that served the apex, and that service worker answers every visit from its cache without asking the server.

The redirect of the apex never reaches that browser. The visitor clears the site data of the bare domain, and the next visit lands on `www`.

## GeoIP data

The sessions list and the new sign-in email show where a sign-in came from: the country and network of its client IP, resolved with DB-IP Lite data under CC BY 4.0. The image ships no data, and a refresh needs no release.

Every deploy that replaces machines refreshes stale data. `pnpm cella infra deploy-now` of the deployed target replaces none, so it refreshes nothing. To refresh between releases, raise the target's [retry counter](../DEPLOYMENT.md#what-a-deploy-deploys).

A failed download or a bucket problem costs only the country line. Sign-ins never depend on it. `GEOIP_SOURCE_URL=off` disables the refresh, and a prefix or bucket as its value overrides the source.

## The system room

The system room is an optional Matrix room without encryption, in which a bot posts system messages for the operator: a new submission from a public form, or the record of a removed tenant. Email to `company.email` carries every message the room does not take.

1. Create an account for the bot on a homeserver and get an access token for it. On a homeserver you run, issue one as its admin. On a public homeserver that offers password sign-in, as matrix.org does, sign in once through the login API and keep the `access_token` of the answer:

   ```bash
   curl -X POST https://matrix-client.matrix.org/_matrix/client/v3/login -d '{"type":"m.login.password","identifier":{"type":"m.id.user","user":"<bot>"},"password":"<password>","initial_device_display_name":"system room"}'
   ```

   A token copied from Element's settings can expire within minutes on such a server. This one lasts until the bot signs out.

2. Create a room with encryption off and invite the bot. Element Web and Desktop show the switch when you create a room. Encryption cannot be switched off later.
3. Set `matrix: { homeserverUrl, systemRoomId }` in the config of the mode, with the room id from the room's settings under **Advanced**. Store the token as `MATRIX_ACCESS_TOKEN`: in `.env` locally, and in a deployment as the runtime secret `matrix-access-token` with `pnpm cella infra env`.
4. Start the app, or deploy a release with that config. The API joins the room and logs `System room connected as @bot:server`, or `System room not connected` with a reason from the table below. A token stored later reaches only the machines of the next deploy.

A message the room does not take goes out by email, which ends with "Sent by email: the system room could not be reached (`<reason>`)." The log holds `System room send failed` with the same reason.

| Reason | What it means | What to do |
| --- | --- | --- |
| `timeout` | The homeserver did not answer in time. | Nothing: the next message tries the room again. |
| `unreachable` | The homeserver does not answer. | Check `homeserverUrl` and the homeserver's status. |
| `M_UNKNOWN_TOKEN` | The homeserver refuses the token. | Store a new token as in step 3 and start again as in step 4. |
| `M_FORBIDDEN` | The bot is not in the room and has no invite. | Invite the bot again. The next message joins. |
| `encrypted` | Encryption is on in the room. | Create a room without encryption and set its id. Encryption cannot be switched off. |
| `M_LIMIT_EXCEEDED` | The homeserver asked the bot to wait longer than a message may. | Nothing for a single one. When it recurs, raise the bot's rate limit or run your own homeserver. |
| Anything else, such as `http_502`, `bad_response` or `error` | The answer was no Matrix answer, or the message could not be built. | Read the log line beside it. |

Nothing needs to be sent again, unless the email failed too.

## Open the database

Open the database when an operator task needs the deployed database from your laptop. The CLI exposes it briefly on your operator key, with an ACL that defaults to your own IPv4 address.

1. Open it. The CLI prints the maintenance connection string:

   ```bash
   pnpm cella infra db-open
   ```

2. Run your task with that connection string.
3. **Close it again.** A deploy does not close it. The menu offers the close while the endpoint is open, and `pnpm cella infra status` warns about it.

   ```bash
   pnpm cella infra db-close
   ```

While it is open, `pnpm cella infra apply` offers to close it first, as it would remove the ACL and keep the endpoint. Decline, and nothing is applied.

## CDC is down

While CDC is down, its replication slot keeps WAL until the database volume fills. Dropping the slot loses the activities and notifications of rows changed meanwhile ([Resilience and multi-tab](../SYNC_ENGINE.md#resilience-and-multi-tab)). When CDC cannot be brought back, [open the database](#open-the-database) and drop the slot:

```sql
SELECT pg_drop_replication_slot('cdc_slot');
```

When CDC starts again, every client refetches once.

## Signing key rotation

The authorization server signs access tokens and LTI launches with keys it rotates by itself, with no operator step or deploy. It holds three keys: the next key is published before it signs, the current key signs, and the previous key stays published. Tokens the previous key signed keep verifying.

Every 30 days the next key becomes current, the current key retires to previous, and the key retired before it is deleted. A retired key stays published for those 30 days, far beyond the one-hour life of an access token. The OAuth service checks once an hour whether a rotation is due.

**A suspected leak.** No route or command rotates a key at once: delete the keys by hand and restart the services. The three keys are stored together, so delete all of them.

1. [Open the database](#open-the-database) and delete every signing key:

   ```sql
   DELETE FROM signing_keys;
   ```

2. Close the database again.
3. Reboot the backend machine: [Scaleway console](https://console.scaleway.com/instance/servers) → the machine → **Reboot**. Its boot mints a new current and next key.

Without the reboot, the OAuth service keeps signing with the deleted key it holds in memory until its next hourly check replaces it. The API refuses a token signed with a deleted key within five minutes, and its client asks for a new one. An LTI tool that caches the published keys refuses launches until it reads them again.

## Provision admin by hand

A new backend machine's boot provisions the admin while the users table is empty. Fix a wrong admin email in **env** and take the deploy it offers, which replaces every machine.

On staging, `pnpm cella infra db-seed` seeds demo data with the admin. It opens the database, seeds and closes it in one go. It never runs on production. Elsewhere, [open the database](#open-the-database). The migrate companion provisions the admin on an empty users table. Build the backend and run it with the printed connection string:

```bash
pnpm --filter backend build
ADMIN_EMAIL=you@example.com DATABASE_ADMIN_URL='<printed connection string>' SERVICE=migrate node backend/dist/main.js
```

## Support an organization

To work in an organization, a system admin joins it from the tenants table: a system write that gives the organization's most privileged role, and raises a lower one the admin holds there. A join takes a seat: a tenant without a free seat refuses it until its quota is raised, and a tenant that serves no one refuses it.

From then on the system admin is a member like any other. Their writes there ask for a step-up only where a member's do, and the tenant's sign-in methods and quotas bind them. The organization's admins see the join in the member list and its activities, and each later change under the system admin's name. Nobody acts as another user.

Support reads before it writes: the users table before the join, the organization's members page after it. To see a page as a given role sees it, invite an account with no system role at that role, and remove it after the case. Make the change as yourself, tell the user what changed, then leave the organization as any member does. Never hand anyone a session.

A membership left standing after the case keeps working:

- A stolen admin session reaches the organization without a step-up.
- A customer who deletes their account leaves their organization alive, held by support. Support is then its only admin, and the last-admin rule refuses their leave: deleting the tenant ends it.
- In a suspended tenant the membership drops out of the session, and the admin leaves only once the tenant is restored.

A user recovers from account-security trouble, such as a lost factor, through the step-up and recovery paths. A system admin's sign-out ends a user's sessions, as deleting the account or a `cookieVersion` bump for everyone does.

## Reset the database

**db-reset** rebuilds the app's logical database from migrations plus the provisioned admin. **Pre-production only, or during a planned stop of the services: a hard outage.**

`pnpm cella infra` → **more** → **db-reset** takes a backup, deletes and recreates the logical database, and gives both logins their privileges again. It runs on your operator key. A reset that stopped after its delete finishes when you run it again. Then reboot the backend machine: [Scaleway console](https://console.scaleway.com/instance/servers) → the machine → **Reboot**. Its boot migrates the empty database and provisions the admin. Verify that `curl https://<your-app>/api/health?depth=full` reports every component `healthy`.

- **Nothing but you stops this.** Scaleway deletes a database in use, replication slot included.
- **The typed name is the only guard.** You confirm by typing `<database>@<instance>`.
- **Giving the privileges again is mandatory.** After a delete or a restore, the app reports `database_unreachable` until then.
- **A failure after the delete prints the fix.** It names the restore and privilege commands below.

## Restore a backup

**Restore during a planned stop of the services: a hard outage.** What the app writes while a restore runs is lost.

After a restore nobody is signed in, and no API key or OAuth authorization works. A backup holds every session, key and authorization that was ended after it was taken, and no list tells them apart. People sign in again, and each integration gets a new key.

A backup also holds the accounts deleted after it was taken. A deletion someone asked for must hold on the restored database too. The deployed database lists each account a person deleted: its `actors` row stays. Before restoring, save that list:

```sql
SELECT a.id FROM actors a LEFT JOIN users u ON u.id = a.id WHERE a.kind = 'user' AND u.id IS NULL;
```

Restore the backup, then set the level of each login again. `runtime_role` and `yjs_role` get `readonly`, the least level a login connects with: the provider's `all` gives every privilege on every table, and the right to create schemas and tables.

```bash
scw rdb backup restore <backup-id> instance-id=<instance-id> database-name=<database> region=<region>
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=admin_role permission=all
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=runtime_role permission=readonly
scw rdb privilege set instance-id=<instance-id> region=<region> database-name=<database> user-name=yjs_role permission=readonly
```

Set the level of each app login again the same way, as `database.logins` states it.

Run `pnpm migrate` right after, with the connection string [open the database](#open-the-database) prints as `DATABASE_ADMIN_URL`. It gives `runtime_role` and `yjs_role` their own privileges, as every release does. An app's migrations take back its logins' table rights in the same step. Until it runs, the app reads but writes nothing.

Then end every session, API key and OAuth authorization, and the push subscriptions with them:

```sql
UPDATE sessions SET revoked_at = now(), revocation_reason = 'admin_revoke' WHERE revoked_at IS NULL;
UPDATE api_keys SET revoked_at = now() WHERE revoked_at IS NULL;
DELETE FROM oidc_payloads;
UPDATE devices SET push_subscription = NULL WHERE push_subscription IS NOT NULL;
```

Then delete those accounts again:

```sql
DELETE FROM users WHERE id = ANY($1);
UPDATE actors SET last_seen_at = NULL, last_sign_in_at = NULL WHERE id = ANY($1);
```

## Teardown

A teardown deletes an environment, all but what cannot be made again. `pnpm cella infra` → **more** → **teardown** asks you to type `<slug>-<mode>`. It asks for one key and nothing else: an Owner API key that expires within a day.

Before it touches anything, it refuses a key the bucket policies do not name. Your user is named once it joins `<app>-operators` and the next apply runs.

Before the database goes, the teardown writes a **final dump** into the boot-diag bucket under `dumps/<mode>/<time>`. The dump comes from a backup Scaleway makes, and both go after the backup period of `appConfig.retention`: restore it before then. Neither the uploads key nor the observer reads there.

When the dump fails, the machines are gone already and the teardown destroys nothing else. Stop traffic first: a write the app takes after the dump is lost.

The teardown deletes:

- every machine the deploys and the builder made, with the reserved addresses they held
- the load balancer with its address, and the DNS records
- the private network and the security groups
- the database, the main job and the registry namespace
- every secret container but the keys that protect stored data
- the deploy and uploads applications with their policies and keys
- the `<slug>-<mode>` group

The app's operators, observer and Transloadit application stay, since they serve the other environments. The Transloadit key still writes to the kept upload buckets: delete it in the console when no environment uses it.

It keeps these, with their contents:

- the two upload buckets
- the app's buckets
- the boot-diag bucket with the run records and the rotations
- the state bucket
- the `data-encryption-key` and `pii-hash-secret` (`DATA_HASH_SECRET`) containers in `/runtime/`

Each kept bucket keeps its policy. Without the two kept keys, the dump's encrypted and hashed fields are unreadable. The live record goes with the machines it named. A new install asks for third-party keys, since they go with the other secrets.

The project id stays in `cella/infra/.env.<mode>`. Commit the deletion of `cella/infra/Pulumi.<mode>.yaml`. A new install (`pnpm cella infra --mode <mode>`) runs in the same project. Its first apply changes nothing about what the teardown kept: the install adopts them before that apply.

A destroy that stops halfway leaves what it had not reached in the state. Run **teardown** again to finish.

## Restore the final dump

The final dump brings a torn-down environment's data back. It is a `pg_dump` archive that Scaleway exports from a backup. Download it with a key the boot-diag bucket admits: the operator key, or the console at Object Storage → `<slug>-boot-diag` → `dumps/`. Then [open the database](#open-the-database) and restore it as `admin_role`:

```bash
pg_restore --no-owner --no-privileges --dbname "<maintenance connection string>" <file>
```

A dump restored into a new install reads its encrypted fields only with the kept `data-encryption-key` and `pii-hash-secret`. Delete the accounts deleted after the dump as in [Restore a backup](#restore-a-backup).

## Clean slate

To leave nothing of a torn-down environment, delete in the console what the teardown kept:

1. Object Storage: the two upload buckets, the app's buckets, the boot-diag bucket and `<slug>-pulumi-state`, emptied first. Bucket names stay reserved for several hours.
2. Secret Manager, the environment's project: `data-encryption-key` and `pii-hash-secret` in `/runtime/`. With them goes every encrypted field of the final dump.
3. The `SCW_DEFAULT_PROJECT_ID` line of `cella/infra/.env.<mode>`. When nothing else lives in the project, delete it too.
4. Revoke the Owner API key you pasted.

The next `pnpm cella infra --mode <mode>` then sets the environment up from nothing.
