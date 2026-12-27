// review:reviewed by:flipvanhaaren (2026-12-27, d91ec696)

// A fetch body and a push message read as `unknown` where the DOM lib is loaded: their caller narrows or parses them.
// biome-ignore-all lint/style/useConsistentMethodSignatures: a property signature would be a duplicate of the lib's method
interface Body {
  json(): Promise<unknown>;
}
interface PushMessageData {
  json(): unknown;
}
