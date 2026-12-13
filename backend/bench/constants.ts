// review:flipvanhaaren status:reviewed (2026-12-13, ab008060)

/** How much load each scenario puts on the stack; a copied scenario file varies a run by overriding a value. */
export const scenarioSettings = {
  yjsTyping: {
    /** Documents people type in at once. */
    docs: 20,
    /** Typing clients per document, beside its one viewer. */
    typers: 3,
    durationMs: 120_000,
    /** Shortest and longest pause between two keystrokes of one typer. */
    keystrokeMs: [200, 300],
    /** People on the app's event stream who open no document. */
    sseViewers: 20,
    /** Documents start typing spread over this window, the relay's `compaction.maxWaitMs`; at 0 they compact together. */
    staggerMs: 10_000,
    /** Longest wait after typing for each of: every edit saved, every client equal, every entity row equal. */
    settleMs: 30_000,
  },

  sseFanout: {
    /** How long a subscriber stays connected. */
    holdMs: 25_000,
    /** `spread` reads a change in the frontend's slot of the server's window, `immediate` at once. */
    mode: 'spread',
  },

  /** `edit-propagation` runs at rest, without the load; its busy variant without the pauses. */
  propagation: {
    /** Edits measured after the warm-ups. */
    edits: 200,
    warmups: 5,
    /** Pause between two edits: longer than the interval the API bundles an audience's changes in. */
    gapMs: 500,
    /** Background edits per second, across all writers. */
    loadPerSecond: 50,
  },

  catchup: {
    /** Clients that drop their streams together. */
    clients: 100,
    /** Edits made while they are away. */
    edits: 100,
    /** `immediate` is the worst case; `spread` reads each gap in the client's slot, as the frontend does. */
    mode: 'immediate',
  },

  replay: {
    /** Queue lengths, replayed one after another. */
    sizes: [100, 500, 1000],
  },

  listRead: {
    /** Reads of the whole list, each by a client that holds nothing. */
    reads: 5,
  },
} as const;
