export type BundleFileVariant = 'original' | 'converted';

export type BundleTextEntry = { path: string; text: string };

export type BundleFileEntry = {
  path: string;
  attachmentId: string;
  /** Absent reads the original. */
  variant?: BundleFileVariant;
  /** The file's size, which volume planning counts; absent counts as 0. */
  bytes?: number;
};

/** One file of a bundle, at a path inside its zip: text the browser composed, or a stored file the packer fetches by id. */
export type BundleEntry = BundleTextEntry | BundleFileEntry;

export const isFileEntry = (entry: BundleEntry): entry is BundleFileEntry => 'attachmentId' in entry;

const maxSegmentLength = 120;
// ext4 and APFS take at most 255 bytes per name
const maxSegmentBytes = 240;
const maxExtensionLength = 16;

const isControl = (code: number): boolean => code < 0x20 || (code >= 0x7f && code <= 0x9f);

// A right-to-left override shows `gpj.exe` as `exe.jpg`
const bidiControls = /[‎‏‪-‮⁦-⁩]/g;

// Windows opens a device for these names, whatever their extension
const windowsDeviceName = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/** UTF-8 bytes of `text`, without encoding it; a lone surrogate counts as the 3 bytes of the U+FFFD it encodes as. */
export const utf8Length = (text: string): number => {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00) {
      bytes += 4;
      index++;
    } else bytes += 3;
  }
  return bytes;
};

const splitExtension = (name: string): { base: string; extension: string } => {
  const dot = name.lastIndexOf('.');
  return dot > 0 && name.length - dot <= maxExtensionLength
    ? { base: name.slice(0, dot), extension: name.slice(dot) }
    : { base: name, extension: '' };
};

/** `base` cut to the segment caps less `tail`, then `tail`, which is kept whole. */
const fitSegment = (base: string, tail: string): string => {
  let charsLeft = maxSegmentLength - Array.from(tail).length;
  let bytesLeft = maxSegmentBytes - utf8Length(tail);
  let kept = '';
  for (const char of base) {
    const bytes = utf8Length(char);
    if (charsLeft < 1 || bytes > bytesLeft) break;
    kept += char;
    charsLeft--;
    bytesLeft -= bytes;
  }
  // A cut that ends in a dot would meet the extension's dot
  return `${kept.replace(/[\s.]+$/, '')}${tail}`.replace(/[\s.]+$/, '');
};

const withinCaps = (name: string) => Array.from(name).length <= maxSegmentLength && utf8Length(name) <= maxSegmentBytes;

const capSegment = (name: string) => {
  if (withinCaps(name)) return name;
  const { base, extension } = splitExtension(name);
  return fitSegment(base, extension);
};

/** `text` without control characters and the bidi controls that show one string as another. */
export const withoutControls = (text: string): string =>
  Array.from(text.replace(bidiControls, ''))
    .filter((char) => !isControl(char.codePointAt(0) ?? 0))
    .join('');

/** One path segment any system unpacks as written, NFC and within the caps, the extension kept; `file` when nothing is left. */
export const safeFileName = (name: string): string => {
  // A name it made comes back unchanged: `isSafeBundlePath` depends on that
  // Stripped before NFC: a control removed after it would leave a letter and its accent uncomposed
  const cleaned = withoutControls(name)
    .normalize('NFC')
    .replace(/[\\/:*?"<>|]+/g, '_')
    // The packer evaluates `${...}` in a file's path and the zip's name
    .replace(/\$(?=\{)/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/^[\s.]+|[\s.]+$/g, '');
  // Checked after the cut, which can leave a bare device name
  const cut = capSegment(cleaned);
  return (windowsDeviceName.test(cut) ? capSegment(`_${cut}`) : cut) || 'file';
};

/** A path that stays below the bundle's root: `/` between safe segments, with empty and dot-only segments dropped. */
export const safePath = (path: string): string =>
  path
    .split(/[\\/]+/)
    .filter((segment) => !/^[\s.]*$/.test(segment))
    .map(safeFileName)
    .join('/') || 'file';

/** Whether `path` is one `safePath` made: a writer refuses any other, never rewrites it. */
export const isSafeBundlePath = (path: string): boolean => path.length > 0 && safePath(path) === path;

/** The key two paths collide on when unpacked: NFC and lowercase, as a case-insensitive file system compares them. */
export const bundlePathKey = (path: string): string => path.normalize('NFC').toLowerCase();

/** Paths claimed so far, by `bundlePathKey`, and per claimed path the copy number to try next. */
export interface TakenPaths {
  keys: Set<string>;
  nextCopy: Map<string, number>;
}

export const takenPaths = (): TakenPaths => ({ keys: new Set(), nextCopy: new Map() });

/** A `safePath` path, or the first free `name (2).ext`, `name (3).ext` when `taken` holds it in any letter case; adds it to `taken`. */
export const uniquePath = (path: string, taken: TakenPaths): string => {
  const key = bundlePathKey(path);
  let candidate = path;
  if (taken.keys.has(key)) {
    const slash = path.lastIndexOf('/');
    const { base, extension } = splitExtension(path.slice(slash + 1));
    let copy = taken.nextCopy.get(key) ?? 2;
    do {
      candidate = path.slice(0, slash + 1) + fitSegment(base, ` (${copy++})${extension}`);
    } while (taken.keys.has(bundlePathKey(candidate)));
    taken.nextCopy.set(key, copy);
  }
  taken.keys.add(bundlePathKey(candidate));
  return candidate;
};

/** The paths in order, each one that repeats an earlier one in any letter case made unique by `uniquePath`. */
export const uniquePaths = (paths: readonly string[]): string[] => {
  const taken = takenPaths();
  return paths.map((path) => uniquePath(path, taken));
};

/** The href from the document at `fromPath` to `toPath`, both bundle paths, each segment URI-encoded. */
export const relativeHref = (fromPath: string, toPath: string): string => {
  const from = fromPath.split('/').slice(0, -1);
  const to = toPath.split('/');
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++;
  return [...from.slice(shared).map(() => '..'), ...to.slice(shared)].map(encodeURIComponent).join('/');
};
