<!-- review:unreviewed -->
# Notifications

Turns product writes into a per-recipient inbox, with instant emails for mentions (and comments or replies when enabled), push notifications to devices without an open stream, and daily or weekly digests for the rest.

Product modules opt in by declaring a notification source on their module definition. Mentions come from the row body; all other recipients come from the source's app-defined recipient rule. Without a source, this module is inactive.

## Three rules

- **One inbox row per subject.** Redeliveries, edits, and republishes never notify a recipient twice: the inbox holds at most one row per recipient and subject. Stream signals, pushes, and instant emails follow only newly inserted rows.
- **Instant emails match inserted rows.** After all rows for a change are written, rows in an email-enabled category are sent to recipients with a verified email address and that category enabled. Sent rows are stamped immediately so digests skip them; failed sends defer the row to the digest (if enabled).
- **One window per digest run.** A recipient's digest window closes when the run starts and advances right after sending. Failed sends keep the window open for the next hourly run. A write committing while a run reads can fall outside both digest windows.

Recipients must belong to the row's organization and have read access at write time. Instant emails rely on that write-time check.

The inbox and digest re-check access on read. Both return only rows from organizations the recipient still belongs to inside an active tenant (and, for the inbox, an allowed session). Subjects the recipient can no longer read appear in the inbox with blank titles (keeping only the organization name) and are excluded from digests.

## Reading

A notification is read once its thread is: a person who opens the post also reads the comments on it. The thread is marked by whatever opens it:

- **The page itself:** any URL that holds a product's `deepLinkParam`, however the person got there.
- **A view without that param:** a card that unfolds in place renders `ThreadObserver` with the row's id.
- **The inbox row, or an email or push link:** these mark before the page opens. A deleted subject and a stored export have no thread to show.

Only a page in view marks. A reply that arrives in a hidden browser tab stays unread until the person returns to it.

## Failure modes

Each row maps a failure to its handling tier ([Failure modes](../../../../cella/docs/sync-engine/FAILURE_MODES.md)): **Recovery** is the next inbox fetch or hourly digest run, and **Full reset** falls back to the digest emailing what the instant path missed (recipients with digests disabled do not receive it). Duplicate handlers are marked **`Open finding`**.

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Change redelivered, edit/republish targets a recipient again, or two deliveries for one subject overlap | Insert skips recipients who already have a row for the subject; database enforces one row per recipient and subject (`insertNotificationsIgnoringDuplicates`) | | |
| One change carries rows from several writers or subjects | Each row fans out under its own activity and writer (`fanOutNotifications`) | | |
| Mentioned or resolved ID matches no user, lacks read access, or is outside the organization | Filtered out before insert (`filterByReadAccess`) | | |
| Recipient exits or is removed from the organization afterwards | Every inbox, count, and digest query requires active membership (`recipientStillBelongs`) | | |
| Recipient's tenant is deleted, suspended, or expired | Inbox, count, and digest queries exclude its rows (`inboxRows`, `undigestedRows`) | | |
| Tenant's sign-in methods disallow the session | Inbox and count queries exclude its rows (`inboxRows`) | | None for digests, which have no session and include the tenant's rows (`undigestedRows`) |
| Subject is deleted, unpublished, or no longer readable | Inbox blanks subject titles and digests exclude it (`findReadableSubjectIds`) | | |
| One row's fan-out throws | Logged and skipped per row and per change (`fanOutNotifications`) | | |
| API stops after CDC message arrives and before fan-out writes | | | None: no inbox row, email, or digest line (`fanOutNotifications`) |
| API stops between insert and signal, push, or email | | Inbox refetches on window focus once stale and on reconnect (`notificationsQueryOptions`) | Digest emails the unsent row (`runDigest`); none if digests are off |
| Client misses `notification.created` or `notification.read` | | Same inbox refetch on focus or reconnect | |
| Email service rejects or times out an instant email | Mailer retries with backoff (`sendEmails`) | | Row stays unstamped and digest emails it (`runDigest`); none if digests are off |
| Process stops between instant email and stamp, or stamp fails | | | None: digest emails that row again (`sendInstantEmails`) |
| Email service rejects a digest email, or one recipient's digest throws | Mailer retries with backoff (`sendEmails`) | Digest window stays open and the next hourly run retries the recipient (`runDigest`) | |
| Process stops between digest send and stamp | | | None: that digest window is emailed twice |
| Row write commits while a digest run reads | | | None: row can fall outside both digest windows (`runDigest`) |
| Digest run outlives job expiry while a second jobs service runs (e.g. during deploy) | Run stops taking recipients past its time budget (`runDigest`) | | |
| User has no preferences row | Default preferences apply (`defaultPreferences`) | | |
| CDC message specifies an unknown event type | API message schema drops it (`cdcMessageSchema`) | | |
| Marking read fails or diverges from server | Mutation refetches inbox on settle (`useMarkNotificationsReadMutation`), and `notification.read` refetches other browser tabs. **Open finding:** the marking browser tab refetches again on its own `notification.read` signal | An open thread whose mark failed is marked when it is next opened (`ThreadObserver`) | |
| Push endpoint is gone, rejected, or rate-limited | Gone endpoints are removed; rate-limited push services pause for that notification and until `Retry-After` expires while other services proceed (`sendNotificationPush`) | | |
| Stored push endpoint host is off the allowlist | Rejected at registration and at send (`isPushServiceEndpoint`) | | |
| Another user registers a known push endpoint | Cannot take over: a session updates only its own browser's subscription (`updatePushSubscription`) | | |
| Abandoned, lost, or shared browser still holds push subscription | Sign-out clears that browser; revoking sessions elsewhere, enabling MFA, or system-admin revocation clears every unsigned-in browser (`revokeSessions`). Passive session expiry keeps it | Next user signing in on that browser clears it (`fetchAndSetMe`) | |
| Email scanner or link preview opens an unsubscribe link | GET opens a confirmation page without mutating state; changes require POST (`UnsubscribePage`, `setEmailCategoryOp`) | | |

## Files

- **Module root (`notification-*.ts`):** module registration (routes, signals, hourly digest job), tables and preference defaults, notification kinds, product source declarations, activity-bus listeners, database queries with membership enforcement, schemas, routes, and handlers. `notification-mocks.ts` stamps seeded rows as emailed so digests skip them.
- **Operations (`operations/`):** fan-out, instant email delivery and stamping, hourly digest scheduling and section building, read-access re-checks, inbox pagination, mark-read, preferences, and unsubscribe handling.
- **Emails (`emails/`):** mention, comment, shared subject body, and daily/weekly digest templates.
- **Helpers (`helpers/`):** signed unsubscribe category tokens and escaped digest HTML rendering.
