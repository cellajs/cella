/**
 * Message types on the relay socket: y-websocket's sync and awareness, and the relay's own. `Generation` is the
 * document's generation, sent before every handshake answer.
 */
export const yjsMessageTypes = {
  Sync: 0,
  Awareness: 1,
  Generation: 4,
  /**
   * Empty body, to the sender alone, after each of its Step2 or Update frames the relay logged, found empty or dropped
   * as covered by a pending reply.
   */
  Saved: 5,
  /**
   * One varUint of `yjsRefusals`, to every socket of the session when the entity's verdict on the document as it stands
   * changes, and right after the `Generation` of each handshake answer.
   */
  Refusal: 6,
  /**
   * From the client, one varString: a fresh token for the socket's document, fetched from the token route. The relay
   * moves the socket's deadline to its expiry, and closes the socket with `TokenInvalid` for a token that does not
   * verify or names another user or document.
   */
  Renewal: 7,
} as const;

/** How long a token the backend signs lives: the relay closes a socket at its token's expiry unless the client renewed it. */
export const yjsTokenTtlMs = 90 * 1000;

/**
 * How old a client's token gets before it fetches a fresh one for its socket. A tab hidden for minutes wakes its timers
 * once a minute, which still renews inside the token's life.
 */
export const yjsTokenRenewMs = 40 * 1000;

/** Why the entity refuses the document as it stands; `None` once a later window was written. */
export const yjsRefusals = { None: 0, TooLarge: 1, TooDeep: 2 } as const;

/** A refusal by name: past the size the entity takes, or nested past its depth bound. */
export type YjsRefusal = 'too-large' | 'too-deep';

/** y-protocols' sync subtypes: the handshake's two steps and a live update. */
export const yjsSyncSubtypes = { Step1: 0, Step2: 1, Update: 2 } as const;

/** WebSocket close codes sent by the Yjs relay; the 4000-4999 range is reserved for application use. */
export const yjsCloseCodes = {
  TokenInvalid: 4001,
  AccessDenied: 4003,
  BadRequest: 4400,
  EntityDeleted: 4410,
  Unavailable: 4503,
} as const;

/** The fragment a collaborative editor binds in its document, and the one the server converts descriptions through. */
export const yjsFragmentName = 'document-store';

/** The presence field naming the blocks a client uploads files into (a `YjsUploadsClaim`): other editors show them as uploading. */
export const yjsUploadsField = 'uploads';

/** The blocks a claim lists at most: the relay drops a presence state past 4 KB whole, its cursor and name with it. */
export const yjsMaxClaimedBlocks = 40;

/** A client's uploads: its user's id, the first blocks they go into, and `more` when it uploads into blocks past those. */
export interface YjsUploadsClaim {
  by: string | null;
  blocks: string[];
  more?: true;
}
