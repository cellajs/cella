// review:unreviewed

/** Relay message types: `Sync` and `Awareness` are y-websocket's; `SeedId` precedes each handshake response. */
export const yjsMessageTypes = {
  Sync: 0,
  Awareness: 1,
  SeedId: 4,
  /** Empty ack sent to the sender after each Step2 or Update the relay logs, finds empty, or drops as redundant. */
  Saved: 5,
  /** One varUint, a code of `yjsRejections` or 0 for none, broadcast when the rejection changes and sent after `SeedId` in handshake responses. */
  Rejection: 6,
  /** Client varString carrying a fresh token to extend the socket deadline; closes with `TokenInvalid` on mismatch or failure. */
  Renewal: 7,
} as const;

/** Lifetime of a Yjs token; the relay closes a socket at its token's expiry unless the client renews the token. */
export const yjsTokenTtlMs = 90 * 1000;

/** Age at which a client renews its token: a hidden browser tab, whose timers wake once a minute, still renews in time. */
export const yjsTokenRenewMs = 40 * 1000;

/** Base64url-encoded, a third larger, an update of this size stays under the API's 1 MB JSON body limit. */
export const yjsHttpChunkBytes = 512 * 1024;

/** Code of each reason the entity rejects the document; the relay sends 0 once a subsequent update is saved. */
export const yjsRejections = { 'too-large': 1, 'too-deep': 2 } as const;

/** Document rejection reason: exceeds size limit or nesting depth bound. */
export type YjsRejection = keyof typeof yjsRejections;

/** y-protocols' sync subtypes: the handshake's two steps and a live update. */
export const yjsSyncSubtypes = { Step1: 0, Step2: 1, Update: 2 } as const;

/** WebSocket close codes sent by the Yjs relay; the 4000-4999 range is reserved for application use. */
export const yjsCloseCodes = {
  TokenInvalid: 4001,
  BadRequest: 4400,
  EntityDeleted: 4410,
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
