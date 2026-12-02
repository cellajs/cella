export interface BundleLimits {
  /** File entries in one volume: each is an import step of its packing job, whose run time grows faster than their count. */
  filesPerVolume: number;
  /** Text entries in one volume: each is an upload of its own into the volume's packing job. */
  textEntriesPerVolume: number;
  /** UTF-8 bytes of the text entries of one volume. */
  textBytesPerVolume: number;
  /** Bytes of text and files in one volume. */
  bytesPerVolume: number;
  volumesPerBundle: number;
  /** Entries in a zip the browser writes: the classic zip counts them in 16 bits, whose top value 0xFFFF marks a zip64. */
  browserZipEntries: number;
  /** Bytes a zip the browser holds in memory, where it has no save picker, before it hands the download over. */
  browserMemoryBytes: number;
}

/** The caps a bundle is planned and packed within. Past one the export is refused, with a request to narrow it. */
export const bundleLimits: BundleLimits = {
  filesPerVolume: 500,
  textEntriesPerVolume: 2000,
  textBytesPerVolume: 64 * 1024 * 1024,
  // 4 GB, not GiB: a volume stays a classic zip, whose offsets end at 4 GiB, with room left for its headers
  bytesPerVolume: 4_000_000_000,
  volumesPerBundle: 10,
  browserZipEntries: 65_534,
  browserMemoryBytes: 256 * 1024 * 1024,
};

/**
 * The caps of an export without files, which the browser zips itself: one volume of text within the zip's entry cap, its
 * bytes within what memory holds, since every entry is read before the zip is written.
 */
export const browserZipLimits: BundleLimits = {
  ...bundleLimits,
  filesPerVolume: 0,
  textEntriesPerVolume: bundleLimits.browserZipEntries,
  textBytesPerVolume: bundleLimits.browserMemoryBytes,
  bytesPerVolume: bundleLimits.browserMemoryBytes,
  volumesPerBundle: 1,
};

/** Live bundles one person holds at once: the tenant's quota is shared, and one person must not fill it. */
export const liveBundlesPerCreator = 10;

/**
 * Time from a bundle's create in which its volumes may start. A bundle that stops changing is deleted a day later, and
 * a packing job ends within hours: a zip then always lands before its bundle's key is queued for deletion.
 */
export const bundleStartWindowMs = 12 * 60 * 60 * 1000;

/** UTF-8 bytes of one part of a product's JSON Lines: a larger type is written in numbered parts, below a string's length limit. */
export const dataPartBytes = 16 * 1024 * 1024;
