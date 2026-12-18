<!-- review:unreviewed -->
# Notifications

This module turns product writes into an inbox per recipient, with an instant email for a mention (and for a comment or reply where the app turns those on), a push to a device that has no open stream, and a daily or weekly digest of the rest.

A product module opts in by declaring a notification source on its own module. Mentions come from the row's body; any other recipient comes from the source's recipient rule, the one part an app writes. Without a source the module does nothing.

## Three rules

- **A user hears of a subject once.** A change delivered again, an edit or a republish tells nobody twice: the inbox holds at most one row per recipient and subject. Everything after the insert follows the rows it wrote: the signal to an open stream, the push and the instant email.
- **The fan-out emails what it wrote.** Once every row of a change is written, the rows of an email category go out to recipients with a proven address who keep that category on. A row is stamped right after its email went out, and the digest skips it; a failed send leaves the row to the digest, when the recipient has one.
- **A digest has one window.** A recipient's digest window ends when the run starts and is settled right after their email went out. A failed send leaves it open for the next hourly run. A row whose write commits while a run reads can fall in neither digest window.

A recipient must belong to the row's organization and may read the row when it is written. The instant email goes on the decision made at the write.

The inbox and the digest ask again. They list only rows of organizations the recipient still belongs to, in a tenant that serves and, for the inbox, admits the session. The inbox shows a subject the recipient may no longer read with empty names, keeping only the organization's, and the digest leaves it out.

## Failure modes

Each row names its answers per level ([Sync engine](../../../../cella/docs/sync-engine/FAILURE_MODES.md)): here the mid level is the inbox's next fetch or the digest's next run, the lost case the digest emailing what the instant path lost, which a recipient with the digest off goes without. Marking read holds a second answer at the core, an open finding: the browser tab that marked refetches the inbox when the mutation settles and again on its own signal.

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| A change arrives again, an edit or a republish names a recipient again, or two deliveries of one subject overlap | The insert skips a recipient who holds a row for the subject: the database keeps one per recipient and subject (`insertNotificationsIgnoringDuplicates`) | | |
| One change carries rows of several writers or subjects | Each row is told under its own activity and writer (`fanOutNotifications`) | | |
| A mentioned or resolved user names no user, may not read the row, or is outside its organization | Left out before the insert (`filterByReadAccess`) | | |
| The recipient leaves the organization afterwards | Every inbox, count and digest read requires the membership (`recipientStillBelongs`) | | |
| The recipient's tenant is deleted, suspended or past its end | The inbox, its count and the digest leave its rows out (`inboxRows`, `undigestedRows`) | | |
| The tenant's sign-in methods refuse the session | The inbox and its count leave its rows out (`inboxRows`) | | None for the digest, which reads no session: it names the tenant's rows (`undigestedRows`) |
| The subject is deleted or unpublished, or the recipient may no longer read it | The inbox blanks its names and the digest leaves it out (`findReadableSubjectIds`) | | |
| One row's fan-out throws | Logged and skipped, per row and per change (`fanOutNotifications`) | | |
| The API stops after CDC's message reached it and before the fan-out wrote | | | None: no inbox row, email or digest line (`fanOutNotifications`) |
| The API stops between the insert and the signal, push or email | | The inbox refetches on window focus once stale, and when the device is back online (`notificationsQueryOptions`) | The digest emails the unsent row (`runDigest`); none with the digest off |
| A client misses `notification.created` or `notification.read` | | The same refetch of the inbox | |
| The email service refuses or times out an instant email | The mailer retries with backoff (`sendEmails`) | | The row stays unstamped and the digest emails it (`runDigest`); none with the digest off |
| The process stops between an instant email and its stamp, or the stamp fails | | | None: the digest emails that row again (`sendInstantEmails`) |
| The email service refuses a digest email, or one recipient's digest throws | The mailer retries with backoff (`sendEmails`) | The digest window stays open and the next run takes the recipient again (`runDigest`) | |
| The process stops between a digest send and its stamp | | | None: that digest window is emailed twice |
| A row's write commits while a digest run reads | | | None: it can fall in neither digest window (`runDigest`) |
| A digest run outlives its job's expiry while a second jobs process runs, as during a deploy | The run takes no recipient past its time budget (`runDigest`) | | |
| A user has no preferences row | The defaults answer (`defaultPreferences`) | | |
| A CDC message names an unknown event type | The API's message schema drops it (`cdcMessageSchema`) | | |
| Marking read fails or diverges from the server | The mutation refetches the inbox when it settles (`useMarkNotificationsReadMutation`), and `notification.read` refetches it in every other browser tab. Open finding, a second answer in the tab that marked: its own `notification.read` refetches it again | | |
| A push endpoint is gone, refused or rate-limited | Gone ones are removed; a push service that rate-limits gets no more of that notification's pushes, and none until its `Retry-After` ends, while the others go on (`sendNotificationPush`) | | |
| A stored push endpoint names a host off the allowlist | Refused at registration and at send (`isPushServiceEndpoint`) | | |
| Another user registers a push endpoint they learned | It takes nothing over: a session writes only the subscription of its own browser (`updatePushSubscription`) | | |
| A browser the user left, lost or shared, still holds their push subscription | A sign-out ends that browser's; ending sessions elsewhere, turning on MFA or a system admin's revocation ends it in every browser that is not signed in (`revokeSessions`). A session that merely expires keeps it | The next user who signs in there ends it in the browser (`getAndSetMe`) | |
| An email scanner or link preview opens an unsubscribe link | The link opens a page that confirms with a POST, and the GET changes nothing (`UnsubscribePage`, `setEmailCategoryOp`) | | |

## Files

- [notification-module.ts](./notification-module.ts): registers the routes, the two signals and the hourly digest job.
- [notification-db.ts](./notification-db.ts): the inbox table and the preferences table with its defaults.
- [notification-kinds.ts](./notification-kinds.ts): the notification kinds, and which of them email at once.
- [notification-sources.ts](./notification-sources.ts): the sources product modules declare, and the reads of their subject rows and thread names.
- [notification-listeners.ts](./notification-listeners.ts): runs the fan-out for each product create and update on the activity bus.
- [notification-queries.ts](./notification-queries.ts): the reads and writes of both tables, with the membership check every read applies.
- [notification-schema.ts](./notification-schema.ts): the inbox, mark-read and preferences shapes on the wire.
- [notification-routes.ts](./notification-routes.ts): the inbox, mark-read, preferences and unsubscribe routes.
- [notification-handlers.ts](./notification-handlers.ts): the handlers of those routes.
- [notification-mocks.ts](./notification-mocks.ts): seeded inbox rows, stamped as emailed so no digest sends them.
- [notification-seed-subjects.app.ts](./notification-seed-subjects.app.ts): the products the seed mentions the admin in (app-owned).
- [operations/fan-out.ts](./operations/fan-out.ts): turns one change into inbox rows, signals and pushes, then hands the rows to the instant email.
- [operations/send-instant-emails.ts](./operations/send-instant-emails.ts): emails the rows of an email category and stamps each row sent.
- [operations/run-digest.ts](./operations/run-digest.ts): the hourly digest run over the recipients who are due.
- [operations/build-digest.ts](./operations/build-digest.ts): one recipient's digest sections for their window.
- [operations/readable-subjects.ts](./operations/readable-subjects.ts): the subjects a recipient may still read, asked by the inbox and the digest.
- [operations/get-notifications.ts](./operations/get-notifications.ts): an inbox page with its unread count and the names its cards show.
- [operations/mark-read.ts](./operations/mark-read.ts): marks the caller's own rows read.
- [operations/preferences.ts](./operations/preferences.ts): reads and updates the caller's email and digest preferences.
- [operations/unsubscribe.ts](./operations/unsubscribe.ts): turns one email category off or back on from an emailed link.
- [emails/mention-email.tsx](./emails/mention-email.tsx): the instant email of a mention.
- [emails/comment-email.tsx](./emails/comment-email.tsx): the instant email of a comment or reply, where the app offers it.
- [emails/subject-email.tsx](./emails/subject-email.tsx): the body both instant emails share.
- [emails/digest-email.tsx](./emails/digest-email.tsx): the daily or weekly digest email.
- [helpers/category-token.ts](./helpers/category-token.ts): the signed token of an unsubscribe link.
- [helpers/render-digest-html.ts](./helpers/render-digest-html.ts): the digest sections as escaped HTML, and the excerpt of a stored body.
