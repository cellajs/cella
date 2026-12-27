<!-- review:unreviewed -->
# Failure modes

Engineering reference mapping sync failure modes to their recovery tier, owning function, and open findings.

### TL;DR

Every failure between a Postgres commit and a client cache is handled at one of three tiers. The normal path absorbs it, recovery repairs missed state, and a full reset starts clean. Unsent writes survive every case.

## Failure matrix

**Recovery** is a client catchup or a CDC replay, and **Full reset** is a one-time client refetch or a CDC counter rebuild. Client behavior depends on what became uncertain: uncertain writes retry until accepted or 4xx-rejected, and uncertain rows and lists refetch. An access change resets one org, a counter rebuild resets all caches, and the browser tab reloads only on a version mismatch (never for data alone).

A duplicate handler at one tier or an unhandled gap is marked **`Open finding`**. Update this matrix, [CDC failure and recovery](../../../cdc/README.md#failure-and-recovery), or [Notification failure modes](../../../backend/src/modules/notification/README.md#failure-modes) whenever failure handling changes.

### Changes and fetches

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Change commits during catchup | Stream opens before catchup and buffers events; full buffer triggers one more catchup (`runCatchupCycle`) | | |
| Missed SSE events (stream drop, API restart, slow consumer closed) | | Catchup fetches each lane's sequence gap (`handleStreamCatchup`) | |
| Change event fails to send or tab fails to process it | | API closes org streams for catchup (`sendFrames`); tab refetches lane (`handleStreamChange`) | **Open finding (none):** access-check failure drops event silently until next event or catchup (`decide`) |
| API stops or crashes while batching changes | Graceful shutdown flushes buffered changes (`sendHeldChangesOnStop`) | Crash drops buffered events; catchup fetches gap (`handleStreamCatchup`) | |
| Read rate limit exhausted | Client pauses fetches and probes until budget recovers; queued ranges absorb incoming changes (`waitForReadRateLimit`, `flushGroup`) | | |
| Range fetch fails (non-4xx) | Exponential backoff retry (`flushGroup`) | Cursor advances past range and lane queries invalidate (`applyRange`) | |
| Range response misses last announced row (re-edited, unreadable, or cascade-deleted) | | Invalidate lane's cached queries (`applyRange`) | |
| Unseen counts miss creates (incomplete range or reconnect) | | Request exact server recount (`flushGroup`, `handleStreamCatchup`) | |
| Write exceeds single-event cap | Create/update sends `overflow` range; delete/move-out lists IDs up to `maxStreamChangeIds` | Past ID cap, delete/move-out invalidates lists, recounts unseen, drops child details (`removeEntityDetailsBelow`). **Open finding:** stored files remain | |
| Channel deleted while user only has access to a nested channel | | Offline: catchup sees signal counter and invalidates lists (`handleChannelDeleted`) | |
| Durable signal missed (disconnect, cascade, older process, or handler error) | | Catchup compares signal counter and runs handler once (`noteProcessedSignal`) | |
| Embedded update missed offline or past hint cap | | Catchup returns propagation hints (`buildPropagationHints`); past cap, host lists refetch (`invalidateEmbeddingHosts`) | |
| List or detail fetch overlaps live patches | Re-apply mid-flight sync patches before returning response (`repeatOnceRead`) | Mid-flight invalidation or cancelled fetch re-invalidates query | |

### Access

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Membership changes during stream connect | Re-reads memberships after registration; closes with `access_changed` (`membershipsChangedSince`) | | |
| Membership changes while live or offline | Sends `membership.changed`; client refetches memberships and invalidates org queries with changed roles (`noteRoles`) | Offline/closed tab: handled at end of next catchup | |
| Membership added for unregistered org | When sync store lacks org, `membership.changed` refetches memberships, then reconnects (`reconnectOpenStream`); catchup declares lanes from those memberships | | |
| Session expires or tenant access/sign-in methods change | Per-minute check (`startStreamSessionRecheck`) or tenant change (`closeOrganizationStreams`) closes stream | | |

### Stream and browser tabs

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Stream errors, closes, or goes silent | Watchdog reconnects with backoff, or immediately on online/tab takeover (`handleStreamFailure`) | Rejected session stops stream until sign-in, visibility, or forced reconnect (`endForRejectedSession`) | |
| Request hangs (packet drop or reload mid-flight) | Connectivity probe switches offline and pauses writes (`apiFetch`); in-flight `stx` writes persist and replay (`shouldDehydrateMutation`) | | |
| Catchup hangs or fails | Timed out to stream failure path (`handleCatchupFailure`); never blocks writes | Rejected session ends stream as above | |
| CDC stops reading WAL | | `cdc_away` pings re-enable stale-time refetches (`setSyncHealth`) | |
| Frontier not provable (`opaque` lane) | | Each catchup invalidates lane queries, refetches visible ones (`handleStreamCatchup`), and refetches hosts of changed embedded rows (`invalidateEmbeddingHosts`) | |
| Leader tab closes or Web Locks unavailable | Web Locks hands leadership to another tab, or tab self-elects directly (`initTabCoordinator`) | | |
| Tab returns from public page while another tab leads | | Runs one catchup on connect (`connect`), dropping forwarded events meanwhile (`followLeader`) | |
| Two tabs write conflicting cache snapshots | Cursors persist with a row hash (`flush` in persister) | Mismatched queries restore as invalidated (`restorePersistedCache`) | |
| Tab killed after range fetch before persisting | Cursors and signal counters commit in same IndexedDB transaction as rows (`flush`) | Catchup refetches range from stored cursor (`handleStreamCatchup`) | |
| Tab killed mid-catchup after cursor advances before propagation hints run | | | **Open finding (none):** cached hosts keep stale embedded copy until row changes again (`handleStreamCatchup`) |

### Counters and versions

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Sync counters rebuilt | | | API closes streams with `resync`; clients reset state, run durable signals once, refetch over jitter window (`startOver`) |
| Device offline past tombstone retention | | | Resets and refetches immediately (`startOver`) |
| Create/update arrives after row deleted | API drops event (`sendChange`) | | |
| Unknown change or signal type from newer release | Skipped safely (`readFrame`, `handleStreamSignal`) | | |

### Range response cache

| Failure | Normal path | Recovery | Full reset |
| --- | --- | --- | --- |
| Cached response predates a write | Tenant writes increment `tenantWriteCount`; older responses are never served (`rangeResponseCache`) | | |
| Reader loses access or changes role | Auth/permission guards run first; hits match exact permission cache key (`permissionCacheKeyOf`) | | |
| Per-user filtered list query | Any param beyond `afterSeq`, `untilSeq`, `maxPageSize` bypasses cache (`rangeFetchParams`) | | |
| Single client replays range fetch | Bounded hits per cached response before falling back to route and limiter (`maxServesPerEntry`) | | |
| Row written outside API tenant transactions (CDC/jobs) | | Serves stale row until TTL expires (`rangeCacheTtlMs`) | **Open finding (none):** tab keeps stale row until row changes again (mitigated by one API process) |
