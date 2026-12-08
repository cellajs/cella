export interface BundleLimits {
  /** File entries in one volume: each is an import step of its packing job. */
  filesPerVolume: number;
  /** Text entries in one volume: each is an upload of its own into the volume's packing job. */
  textEntriesPerVolume: number;
  /** UTF-8 bytes of the text entries of one volume. */
  textBytesPerVolume: number;
  /** Bytes of text and files in one volume. */
  bytesPerVolume: number;
  volumesPerBundle: number;
  /** Entries in a zip the browser writes: a classic zip counts them in 16 bits, and 0xFFFF marks a zip64. */
  browserZipEntries: number;
  /** Bytes of a zip the browser holds in memory before the download, in a browser without a save picker. */
  browserMemoryBytes: number;
}

/** The caps a bundle is planned and packed within; an export past a cap is refused with a request to narrow it. */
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

/** Caps of an export without files, which the browser zips after reading every entry into memory. */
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

/** Window from a bundle's create for its volumes to start: each zip finishes before the bundle's deletion. */
export const bundleStartWindowMs = 12 * 60 * 60 * 1000;

/** UTF-8 bytes of one JSON Lines part: a larger type is split into numbered parts, below a string's length limit. */
export const dataPartBytes = 16 * 1024 * 1024;
