import { type BundleEntry, type BundleFileEntry, type BundleTextEntry, bundlePathKey, isFileEntry, utf8Length } from './entries.ts';
import { type BundleLimits, bundleLimits } from './limits.ts';

/** One zip of a bundle, its entries in path order. */
export interface BundleVolume {
  textEntries: BundleTextEntry[];
  fileEntries: BundleFileEntry[];
  /** UTF-8 bytes of the text entries plus the files' `bytes`. */
  bytes: number;
}

export type VolumeRefusal = 'too_many_volumes' | 'too_many_text_entries' | 'text_too_large' | 'file_too_large' | 'invalid_size' | 'duplicate_path';

/** The volumes, or why the bundle cannot be packed; `path` names the entry a refusal is about, when one is. */
export type VolumePlan = { volumes: BundleVolume[] } | { refusal: VolumeRefusal; path?: string };

type Sized = { entry: BundleEntry; bytes: number };

/** What a volume holds, or what entries would add to one, along each cap. */
type Tally = { files: number; texts: number; textBytes: number; bytes: number };

const byPath = (a: Sized, b: Sized) => (a.entry.path < b.entry.path ? -1 : a.entry.path > b.entry.path ? 1 : 0);

const topFolder = (path: string) => {
  const slash = path.indexOf('/');
  return slash === -1 ? '' : path.slice(0, slash);
};

const tallyOf = (items: readonly Sized[], start: Tally = { files: 0, texts: 0, textBytes: 0, bytes: 0 }): Tally => {
  const tally = { ...start };
  for (const { entry, bytes } of items) {
    if (isFileEntry(entry)) tally.files++;
    else {
      tally.texts++;
      tally.textBytes += bytes;
    }
    tally.bytes += bytes;
  }
  return tally;
};

/**
 * Splits entries into volumes within `limits`: root text and `firstVolume` into volume 1, each top-level folder whole
 * where it fits. A volume ends at the first cap a folder would pass: files, text entries, text bytes or bytes.
 */
export function planVolumes(
  entries: readonly BundleEntry[],
  limits: BundleLimits = bundleLimits,
  firstVolume: readonly BundleTextEntry[] = [],
): VolumePlan {
  const pinned = new Set<BundleEntry>(firstVolume);
  // In path order first: the same entries give the same plan, and the same refusal, in any order
  const sized = [...entries, ...firstVolume]
    .map((entry): Sized => ({ entry, bytes: isFileEntry(entry) ? (entry.bytes ?? 0) : utf8Length(entry.text) }))
    .sort(byPath);

  const invalid = sized.find(({ bytes }) => !Number.isSafeInteger(bytes) || bytes < 0);
  if (invalid) return { refusal: 'invalid_size', path: invalid.entry.path };
  const keys = new Set<string>();
  for (const { entry } of sized) {
    const key = bundlePathKey(entry.path);
    if (keys.has(key)) return { refusal: 'duplicate_path', path: entry.path };
    keys.add(key);
  }

  const oversized = sized.find(({ entry, bytes }) => bytes > limits.bytesPerVolume || (!isFileEntry(entry) && bytes > limits.textBytesPerVolume));
  if (oversized) return { refusal: isFileEntry(oversized.entry) ? 'file_too_large' : 'text_too_large', path: oversized.entry.path };

  const empty = tallyOf([]);
  const fits = (held: Tally, added: Tally) =>
    held.files + added.files <= limits.filesPerVolume &&
    held.texts + added.texts <= limits.textEntriesPerVolume &&
    held.textBytes + added.textBytes <= limits.textBytesPerVolume &&
    held.bytes + added.bytes <= limits.bytesPerVolume;

  const first = sized.filter(({ entry }) => pinned.has(entry) || (!isFileEntry(entry) && !entry.path.includes('/')));
  const firstTally = tallyOf(first);
  if (firstTally.texts > limits.textEntriesPerVolume) return { refusal: 'too_many_text_entries' };
  if (!fits(empty, firstTally)) return { refusal: 'text_too_large' };
  const inFirst = new Set(first);
  const groups = new Map<string, Sized[]>();
  for (const item of sized) {
    if (inFirst.has(item)) continue;
    const folder = topFolder(item.entry.path);
    const group = groups.get(folder);
    if (group) group.push(item);
    else groups.set(folder, [item]);
  }

  const volumes: BundleVolume[] = [];
  const tallies = new Map<BundleVolume, Tally>();
  const volumeFor = (added: Tally) => {
    const open = volumes.find((volume) => fits(tallies.get(volume) ?? empty, added));
    if (open) return open;
    const volume: BundleVolume = { textEntries: [], fileEntries: [], bytes: 0 };
    volumes.push(volume);
    return volume;
  };
  const add = (volume: BundleVolume, item: Sized) => {
    if (isFileEntry(item.entry)) volume.fileEntries.push(item.entry);
    else volume.textEntries.push(item.entry);
    volume.bytes += item.bytes;
    tallies.set(volume, tallyOf([item], tallies.get(volume)));
  };

  if (first.length) {
    const volume = volumeFor(empty);
    for (const item of first) add(volume, item);
  }
  // First fit, by folder name; '' holds the root's files and sorts first
  for (const folder of [...groups.keys()].sort()) {
    const items = groups.get(folder) ?? [];
    const groupTally = tallyOf(items);
    if (fits(empty, groupTally)) {
      const volume = volumeFor(groupTally);
      for (const item of items) add(volume, item);
    } else {
      // No volume holds the folder whole: it splits in path order
      for (const item of items) add(volumeFor(tallyOf([item])), item);
    }
  }

  if (volumes.length > limits.volumesPerBundle) return { refusal: 'too_many_volumes' };
  const pathOrder = (a: BundleEntry, b: BundleEntry) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  for (const volume of volumes) {
    volume.textEntries.sort(pathOrder);
    volume.fileEntries.sort(pathOrder);
  }
  return { volumes };
}
