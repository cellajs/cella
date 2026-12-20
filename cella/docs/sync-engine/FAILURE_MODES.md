<!-- review:unreviewed -->
# Failure modes

This page lists what can fail in the sync engine and which level answers it, with the function that gives the answer.

### TL;DR

Every failure on the way from a commit to a client's cache has one answer per level. The core path absorbs it, the mid level repairs it with a catchup or by reading again, and the lost case starts over with a refetch or a rebuild. A row with a second answer at one level is an open finding.

## One answer per level

Each failure has one answer per level:

- **Core:** the normal path, built to absorb the failure.
- **Mid:** recovers when the core cannot. The client runs catchup, CDC reads again.
- **Lost case:** starts over. A client refetches once, CDC rebuilds its books.

What is no longer certain decides a client's answer, and unsent work survives each one:

- **Whether the server took a write:** it is sent again until the server decides. A refusal is final.
- **Whether a row or list is complete:** it is fetched again.
- **Whether anything cached holds:** an access change starts one organization over, rebuilt books everything.
- **Whether page and server understand each other:** the page reloads. It never reloads for data.

A second answer at one level, or a gap to close, is an open finding. A failure nothing answers says None. A change that adds an answer edits its row in the tables below, in the [CDC's table](../../../cdc/README.md#failure-and-recovery) or in the [notifications table](../../../backend/src/modules/notification/README.md#failure-modes).

## What fails

### Changes and fetches

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| A readable row changes | A `change` frame names it and a range fetch patches the caches (`fetchRange`, `applyRange`). The writing browser tab fetches nothing for its own write (`isOwnEcho`) | | |
| A change commits while catchup runs | The stream opens before catchup and buffers its changes until catchup ends. A full buffer runs catchup once more (`runCatchupCycle`) | | |
| Frames are missed: the stream was down, or the API restarted or closed a client that stopped reading | | Catchup fetches each lane's sequence gap (`handleStreamCatchup`) | |
| A change frame cannot be sent, or a browser tab cannot handle it | | The API ends the organization's streams, and each client catches up (`sendFrames`). The tab fetches the lane again (`handleStreamChange`) | None when the access check itself fails: nobody gets the frame, and a lane fetches the gap at its next frame or catchup (`decide`) |
| The API stops or dies while it holds changes for an interval | A stop sends them before the process exits (`sendHeldChangesOnStop`) | A process that dies loses them with its streams, and catchup fetches each lane's gap (`handleStreamCatchup`) | |
| The read rate limit is spent | Every fetch waits in the API client until the limit allows it, and one of them asks again meanwhile (`waitForReadRateLimit`). A range keeps its place and its cursor, and changes announced meanwhile join it (`flushGroup`) | | |
| A range fetch fails for another reason | Retried with a growing delay, except a refusal (`flushGroup`) | The cursor moves past the range and the lane's cached queries are invalidated (`applyRange`) | |
| A range lacks its last announced row: it changed again, became unreadable or left with its channel | | The lane's cached queries are invalidated (`applyRange`) | |
| Unseen counts miss rows: a range that may hold creates was not delivered whole, or the stream reconnected | | An exact recount, asked for by the undelivered range (`flushGroup`) and at the end of a catchup (`handleStreamCatchup`) | |
| A write has more rows than a frame names | The `change` frame's `overflow` names their sequence range for a create or update. For a delete or a move-out it names their ids up to the id bound (`maxStreamChangeIds`) | Past the id bound a delete or move-out invalidates the lists, recounts unseen and drops the type's cached details below the old home (`removeEntityDetailsBelow`). The stored files of those rows stay, an open finding | |
| A row moves where a reader cannot read it | One `change` frame of the `moveOut` change kind per reader for the rows one message moved removes them from the caches and purges their stored files (`dropRows`, the download purge on sync-events) | | |
| A row is hard-deleted or unpublished | A `change` frame of the `delete` change kind takes it off the unseen counts and invalidates every list and detail of its lane, refetching those on screen, and applies its propagation hint (`handleProductChange`) | | |
| A channel is deleted and its rows leave by cascade | One `channel.deleted`, for the root of the cascade (`flushSignals`), drops the channels and rows cached at and below it (`handleChannelDeleted`) | Missed while away: catchup finds a new signal counter and invalidates the lists (`handleChannelDeleted`) | A reader of only a channel inside the deleted one gets no live signal: its next catchup invalidates the lists |
| A channel is updated or archived | One `channel.updated` for each channel the write changed, to its readers. A burst of them refreshes the channel lists and the details at and inside the named channels once. An organization's own update also refreshes the organization lists, at each client's moment in the spread window it carries (`handleChannelUpdated`) | Missed while away: catchup finds a new signal counter and refreshes the organization's lists and channels (`handleChannelUpdated`) | |
| A counted signal is heard live | The frame carries its counter. The client records it once its handlers ran, and the next catchup does not run it again (`noteHeardSignal`) | Missed across a stream break, moved by a cascade, sent by a process of an earlier release, or its handler threw: the catchup runs it once | |
| An embedded row changes while hosts hold copies | The frame's `propagation` hint patches the copies (`patchEmbeddingHosts`) | Missed while away: the catchup's hints (`buildPropagationHints`). Past a hint's or a frame's cap the host lists refetch (`invalidateEmbeddingHosts`) | |
| A list or detail fetch overlaps live patches | The rows sync wrote meanwhile are written again into the answer before anything uses it (`repeatOnceRead`) | An invalidation meanwhile, or a fetch that is cancelled, invalidates the query again | |

### Access

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| A membership changes while the stream connects | The memberships are read again once the stream registers, and a change closes it with `access_changed` (`membershipsChangedSince`) | | |
| A membership changes while the stream is live | The subscriber's memberships update and `membership.changed` tells the user. The client fetches them again and invalidates the product queries of each organization where its roles changed (`noteRoles`) | Missed while away, or by a browser tab that closed: the end of a catchup does the same | |
| A membership is added in an organization the stream never registered on | The user's `membership.changed` reconnects the stream when the sync store lacks the organization, and the new stream registers there (`streamManager.reconnect`) | | |
| A session is revoked | `session.revoked` closes its streams | | |
| A session expires or a tenant stops or starts admitting the session | A recheck each minute closes the stream (`startStreamSessionRecheck`) | | |
| A tenant's status or sign-in methods change | Its streams close with `access_changed` (`closeOrganizationStreams`) | | |

### Stream and browser tabs

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| The stream errors, ends or falls silent | The silence watchdog and a reconnect with backoff, at once when the app is back online or a browser tab takes over (`handleStreamFailure`) | A session the server refuses ends the stream until a sign-in, a browser tab that becomes visible or a forced reconnect (`endForRefusedSession`) | |
| A request gets no response: the link drops packets, or the browser tab reloads while it waits | The connectivity probe runs. Once it finds the API unreachable, the app goes offline and a waiting write pauses in the queue (`apiFetch`). A sync write is stored while it runs. A reload sends it again as a replay (`shouldDehydrateMutation`) | | |
| A catchup hangs or fails, in the leader or a follower | Bounded, then the stream's failure path (`handleCatchupFailure`). No write waits for it | A refused session ends the stream, as in the row above | |
| CDC stops reading | | `cdc_away` pings put synced queries back on a stale time (`setSyncHealth`) | |
| Rows are readable but the frontier is unproven (`opaque`) | | Each catchup invalidates the lane's cached queries and refetches those on screen (`handleStreamCatchup`). Its hint names the embedded rows changed since the last one, whose hosts refetch (`invalidateEmbeddingHosts`) | |
| The leader tab closes | Web Locks hand the stream to another tab, which reconnects (`initTabCoordinator`) | | |
| Web Locks are missing or the election throws | The browser tab takes the leader role (`initTabCoordinator`) | | |
| A browser tab comes back from a public page while another tab leads | | It runs one catchup of its own when it connects (`connect`). Frames the leader forwards meanwhile are dropped, and earlier ranges are fetched when due (`flushGroup`) | |
| Two browser tabs of one user write the stored cache | The cursors are stored with a hash of the rows of each query they speak for (`flush` in the persister) | A product query stored with other rows comes back from the restore invalidated (`restorePersistedCache`) | |
| A browser tab is killed after a range fetch, before its cache write | The cursors and signal counters are stored in the transaction that holds their rows (`flush` in the persister) | Catchup fetches the range again from the stored cursor (`handleStreamCatchup`) | |
| A browser tab is killed during a catchup, after a cursor moved and before its propagation hints ran | | | None, an open finding: cached hosts keep the older copy of an embedded row until that row changes again (`handleStreamCatchup`) |

### Books and versions

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| The books are rebuilt | | | The API ends every stream with `resync`. Each client resets its cursors and signal counters, runs each counted signal's handler once and refetches once at its moment in a spread window (`startOver`) |
| A device was away longer than tombstones live | | | It starts over in the same way, at once (`startOver`) |
| A create or update comes again after its row left the table | The API sends no frame for it (`sendChange`) | | |
| A change or signal of a type the release does not know | Skipped (`readFrame`, `handleStreamSignal`) | | |

### Kept answers

| What fails | Core | Mid | Lost case |
| --- | --- | --- | --- |
| A kept range answer predates a write | A write that commits moves its tenant's count, and an answer made under an earlier count is served to no one, a request that waited for it included (`tenantWriteCount`, `keptRangeAnswers`) | | |
| A reader loses access or changes role while an answer is kept | Its range fetch passes the guards first and takes only an answer kept for its own reader class, which holds its roles (`readerClassOf`) | | |
| A list resolves a filter per reader, such as one that leaves out what the reader hid | A range fetch that names a parameter beyond its bounds and page size takes no kept answer and runs the route (`rangeFetchParams`) | | |
| One client replays a range fetch | A kept answer serves a bounded number of requests, and the next one runs the route and its limiter (`maxServesPerAnswer`) | | |
| A row is written outside the API process's tenant transactions: by another process, such as CDC or the jobs service | | A kept answer holds the older row until it ends (`rangeAnswerLifetimeMs`) | None, an open finding: a browser tab that takes it keeps the older row until the row changes again. An app runs one API process |
