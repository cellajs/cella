// review status:unreviewed

/** Relay message types: `Sync` and `Awareness` are y-websocket's; `Generation` precedes each handshake answer. */
export const yjsMessageTypes = {
  Sync: 0,
  Awareness: 1,
  Generation: 4,
  /**
   * Empty body to the sender alone, after each of its Step2 or Update messages the relay logs, finds empty or drops
   * as covered by a pending reply.
   */
  Saved: 5,
  /**
   * One varUint of `yjsRefusals`, to every socket of the session when the entity's refusal of the document changes.
   * Also sent right after the `Generation` of each handshake answer.
   */
  Refusal: 6,
  /**
   * From the client, one varString: a fresh token, whose expiry becomes the socket's deadline.
   * The relay closes the socket with `TokenInvalid` for a token that fails to verify or names another user or document.
   */
  Renewal: 7,
} as const;

/** Lifetime of a Yjs token; the relay closes a socket at its token's expiry unless the client renews the token. */
export const yjsTokenTtlMs = 90 * 1000;

/** Age at which a client renews its token: a hidden tab, whose timers wake once a minute, still renews in time. */
export const yjsTokenRenewMs = 40 * 1000;

/** Why the entity refuses the document as it stands; `None` once a later window was saved. */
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

/** The Yjs fragment name, shared by the collaborative editor and the server's description conversion. */
export const yjsFragmentName = 'document-store';

/** The presence field that holds a client's `YjsUploadsClaim`: other editors show the claimed blocks as uploading. */
export const yjsUploadsField = 'uploads';

/** Most blocks a claim lists: the relay drops a presence state over 4 KB entirely, cursor and name included. */
export const yjsMaxClaimedBlocks = 40;

/** A client's uploads: its user's id, the first blocks they go into, and `more` when more blocks follow. */
export interface YjsUploadsClaim {
  by: string | null;
  blocks: string[];
  more?: true;
}
