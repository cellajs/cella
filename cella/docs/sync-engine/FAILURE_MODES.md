<!-- review:unreviewed -->
# Failure modes

This document lists what can fail in the sync engine and which level answers it, with the function that gives the answer.

### TL;DR

Every failure on the way from a commit to a client's cache has one answer per level. The core path absorbs it, the mid level repairs it with a catchup or by reading again, and the lost case starts over with a refetch or a rebuild. A row with a second answer at one level is an open finding.

## One answer per level

Each failure has one answer per level:

- **Core:** the normal path, built to absorb the failure.
- **Mid:** recovers when the core cannot. The client runs catchup, CDC reads again.
- **Lost case:** starts over. A client refetches once, CDC rebuilds its books.

A second answer at one level is marked as an open finding to remove. A failure nothing answers says None. A change that adds an answer edits its row in the tables below, in the [CDC's table](../../../cdc/README.md#failure-and-recovery) or in the [notifications table](../../../backend/src/modules/notification/README.md#failure-modes).

## What fails

### Changes and reads

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| A readable row changes | A `change` frame names it and a range fetch patches the caches (`fetchRange`, `applyRange`). The writing tab fetches nothing for its own write (`isOwnEcho`) | | |
| A change commits while catchup reads | The stream opens before catchup and buffers its frames until catchup ends. A full buffer runs catchup once more (`runCatchupCycle`) | | |
| Frames are missed: the stream was down, or the API restarted or closed a client that stopped reading | | Catchup fetches each view's sequence gap (`handleStreamCatchup`) | |
| A frame is lost while the stream stays open: a held change dropped, a send that failed or was denied for all, a frame a tab could not handle | | | None, an open finding: the view reads the gap at its next frame, from its cursor, or at the next catchup |
| The API stops or dies while it holds bundled changes for an interval | A stop sends them before the process exits (`closeChangeBundles`) | A process that dies loses them with its streams, and catchup fetches each view's gap (`handleStreamCatchup`) | |
| The read rate limit is spent | Every read waits in the API client until the limit has reads left, and one of them asks again meanwhile (`waitForReadRateLimit`). A range keeps its place and its cursor, and changes announced meanwhile join it (`flushGroup`) | | |
| A range fetch fails for another reason | Retried with a growing delay (`flushGroup`) | The cursor moves past the range and the view's cached queries are invalidated (`applyRange`) | |
| A range returns fewer rows than announced: a row changed again, became unreadable or left with its channel | | The view's cached queries are invalidated (`applyRange`) | |
| Unseen counts miss rows: a range that may hold creates was not delivered whole, or the stream reconnected | | An exact recount, asked for by the undelivered range (`flushGroup`) and at the end of a catchup (`handleStreamCatchup`) | |
| A change has more rows than a frame names | The `change` frame's `overflow` names their sequence range for a create or update. For a delete or a move-out it names their ids up to the id bound (`maxStreamChangeIds`) | Past the id bound a delete or move-out invalidates the lists, recounts unseen and drops the type's cached details below the old home (`removeEntityDetailsBelow`). The stored files of those rows stay, an open finding | |
| A row moves where a reader cannot read it | One `change` frame with the `moveOut` action per reader for the rows one message moved removes them from the caches and purges their stored files (`removeRow`, the download purge on sync-events) | | |
| A row is hard-deleted or unpublished | A `change` frame with the `delete` action invalidates its detail without a refetch, takes it off the unseen counts, invalidates its lists, refetching those on screen, and applies its propagation hint (`handleProductChange`) | | |
| A channel is deleted and its rows leave by cascade | One `channel.deleted`, for the root of the cascade (`flushSignals`), drops the channels and rows cached at and below it (`handleChannelDeleted`) | Missed while away: catchup finds a new signal version and invalidates the lists (`handleChannelDeleted`) | A reader of only a channel inside the deleted one gets no live signal: its next catchup invalidates the lists |
| A channel is updated or archived | One `channel.updated` for each channel the write changed, to its readers. A burst of them refreshes the channel lists and the details at and inside the named channels once. An organization's own update also refreshes the organization lists, at each client's moment in the spread window it carries (`handleChannelUpdated`) | Missed while away: catchup finds a new signal version and refreshes the organization's lists and channels (`handleChannelUpdated`) | |
| A versioned signal is heard live | The frame carries its version. The client records it once its handlers ran, and the next catchup does not run it again (`noteHeardSignal`) | Missed across a stream break, moved by a cascade, sent by a process of an earlier release, or its handler threw: the catchup runs it once | |
| A frame handler throws, in the leader or a follower | Logged and skipped (`applyChange`, the follower's message handler) | | |
| An embedded row changes while hosts hold copies | The frame's `propagation` hint patches the copies (`patchEmbeddingHosts`) | Missed while away: the catchup's hints (`buildPropagationHints`). Past a hint's or a frame's cap the host lists refetch (`invalidateEmbeddingHosts`) | |
| A list or detail read overlaps live patches | The rows sync wrote meanwhile are written again into the answer before anything reads it (`repeatOnceRead`) | An invalidation meanwhile, or a read that is cancelled, invalidates the query again | |

### Access

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| A membership changes while the stream connects | The memberships are read again once the stream registers, and a change closes it with `access_changed` (`membershipsChangedSince`) | | |
| A membership changes while the stream is live | The subscriber's memberships update and `membership.changed` tells the user | Missed while away: catchup's signal versions and its read of the memberships, after which it drops the list caches of each organization where a channel membership was lost and invalidates those where one was gained | |
| A membership is added in an organization the stream never registered on | The user's `membership.changed` reconnects the stream when the sync store lacks the organization, and the new stream registers there (`streamManager.reconnect`) | | |
| A session is revoked | `session.revoked` closes its streams | | |
| A session expires or a tenant stops or starts admitting the session | A recheck each minute closes the stream (`startStreamSessionRecheck`) | | |
| The tenant is deleted or restored | Its streams close with `access_changed` (`closeOrganizationStreams`) | | |

### Stream and tabs

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| The stream errors, ends or falls silent | The silence watchdog and a reconnect with backoff, at once when the app is back online or a tab takes over (`handleStreamFailure`) | A session or tenant the server refuses ends the stream until a sign-in, a tab that becomes visible or a forced reconnect (`endForRefusedSession`) | |
| A request gets no response: the link drops packets, or the tab reloads while it waits | The connectivity probe runs. Once it finds the API unreachable, the app goes offline and a waiting write pauses in the queue (`apiFetch`). A sync write is stored while it runs. A reload sends it again as a replay (`shouldDehydrateMutation`) | | |
| A catchup hangs or fails | Bounded, then the stream's failure path (`handleCatchupFailure`). No write waits for it | A refused session ends the stream, as in the row above | |
| CDC reads nothing | | `cdc_away` pings put synced queries back on a stale time (`setSyncHealth`) | |
| Rows are readable but the summary is unproven (`opaque`) | | Each catchup invalidates the view's cached queries and refetches those on screen (`handleStreamCatchup`). Its hint names the embedded rows changed since the last one, whose hosts refetch (`invalidateEmbeddingHosts`) | |
| The leader tab closes | Web Locks hand the stream to another tab, which reconnects (`initTabCoordinator`) | | |
| Web Locks are missing or the election throws | The tab takes the leader role (`initTabCoordinator`) | | |
| A tab comes back from a public page while another tab leads | | It runs one catchup of its own when it connects (`connect`). The ranges the leader forwarded meanwhile stay pending: only a rebuild of the books drops them (`flushGroup`) | None, an open finding: a pending range of a view that became forbidden spends its retries on refusals before its lists are invalidated (`flushGroup`) |
| Two tabs of one user write the stored cache | The cursors are stored with a hash of the rows of each query they speak for (`flush` in the persister) | A product query stored with other rows comes back from the restore invalidated (`restorePersistedCache`) | |
| Two tabs close before both heard a `membership.changed` | | | None, an open finding: the next load trusts the lists of the tab that missed it, which may lack rows the new role opened (`restoreSyncRecord`) |
| A tab is killed after a range fetch, before its cache write | The cursors and signal versions are stored in the transaction that holds their rows (`flush` in the persister) | Catchup fetches the range again from the stored cursor (`handleStreamCatchup`) | |
| A tab is killed during a catchup, after a cursor moved and before its propagation hints ran | | | None, an open finding: cached hosts keep the older copy of an embedded row until that row changes again (`handleStreamCatchup`) |

### Books and versions

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| The books are rebuilt | | | The API ends every stream with `resync`. Each client resets its cursors and signal versions, runs each versioned signal's handler once and refetches once at its moment in a spread window (`startOver`) |
| A device was away longer than the activity window | | | It starts over in the same way, at once (`startOver`) |
| A create or update reaches the API after its row left the table | The API sends no frame for it (`sendChange`) | | |
| A frame or signal of a type the release does not know | Skipped (`readFrame`, `handleStreamSignal`) | | |

### Shared answers

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| A kept range answer predates a write | A write that commits moves its tenant's count, and an answer read under an earlier count is served to no one, a request that waited for that read included (`tenantWriteCount`, `sharedRangeAnswers`) | | |
| A reader loses access or changes role while an answer is kept | Its range fetch passes the guards first and takes only an answer kept for its own read class, which holds its roles (`readClassOf`) | | |
| One client replays a range fetch | A kept answer serves a bounded number of requests, and the next one runs the route and its limiter (`maxServesPerAnswer`) | | |
| A row is written outside the API process's tenant transactions: by another API process, or by CDC's reference strip | | A kept answer holds the older row until it ends (`rangeAnswerLifetimeMs`) | None, an open finding: a tab that takes it keeps the older row until the row changes again. An app runs one API process |
