import { z } from 'zod';
import { type BundleFileVariant, isSafeBundlePath } from './entries.ts';

export const bundleManifestFormat = 'bundle-manifest';

/** A change within this version only adds optional fields; a rename or removal is the next version. */
export const bundleManifestVersion = 2;

export const bundleManifestPath = 'manifest.json';

/** The list of the bundle's files, one JSON line each (`BundleFileLine`). */
export const bundleFileListPath = 'data/files.jsonl';

export const bundleReadmePath = 'README.md';

/** The paths `finishBundle` writes into volume 1: an entry at one of them, in any letter case, is refused. */
export const bundleReservedPaths = [bundleManifestPath, bundleFileListPath, bundleReadmePath] as const;

const id = z.string().min(1).max(255);
// UTF-16 units: 255 characters of emoji take 510
const name = z.string().max(1000);
const entityType = z
  .string()
  .max(64)
  .regex(/^[a-z][a-zA-Z0-9]*$/);
const count = z.int().min(0);
const bundlePath = z.string().max(600).refine(isSafeBundlePath, 'Not a path a bundle writes');

const bundleManifestSchema = z.object({
  format: z.literal(bundleManifestFormat),
  version: z.literal(bundleManifestVersion),
  app: z.object({ slug: z.string().max(64), name }),
  createdAt: z.iso.datetime({ offset: true }),
  /** The exported channel; `subset` marks a partial export, `subset.entityType` the one product type it narrows. */
  scope: z.object({
    entityType,
    id,
    name,
    subset: z.object({ kind: z.enum(['selection', 'filtered']), entityType: entityType.optional() }).optional(),
  }),
  /** The scope, the channels below it the exporter can list and each channel a row names; an unread `name` is null. */
  channels: z.array(z.object({ entityType, id, name: name.nullable(), parentId: id.nullable() })).max(100_000),
  /** Everyone the exported rows name. */
  people: z.array(z.object({ id, name })).max(100_000),
  /** One per channel type with rows, then per product type read; `data` lists its parts in order, none without rows. */
  sections: z
    .array(
      z.object({
        entityType,
        version: z.int().min(1),
        count,
        data: z.array(bundlePath).max(1000),
        /** The CSV of the section's table; absent for a section that declares none or has no rows. */
        table: bundlePath.optional(),
        /** Rows the section failed on: the data line may hold the stored row; documents or table row may be missing. */
        failedRows: count.optional(),
      }),
    )
    .max(256),
  /** Product types left out: the server refused the read, or the type registers no way to read all its rows. */
  typesLeftOut: z.array(z.object({ entityType, reason: z.enum(['forbidden', 'unreadable']) })).max(256),
  /** Files the rows name that no export can pack, such as one not uploaded yet: the documents show them by name. */
  filesLeftOut: count.optional(),
  /** True when the export holds the records and tables alone, without documents and files. */
  dataOnly: z.boolean().optional(),
  fileList: bundlePath,
  fileCount: count,
  volumeCount: z.int().min(1),
});

export type BundleManifest = z.infer<typeof bundleManifestSchema>;

/** What an export knows of its bundle before it is planned into volumes. */
export type BundleManifestContent = Omit<BundleManifest, 'format' | 'version' | 'app' | 'fileList' | 'fileCount' | 'volumeCount'>;

/** One line of `bundleFileListPath`: where a file sits in the bundle, and in which volume (1 first). */
export type BundleFileLine = { path: string; attachmentId: string; variant: BundleFileVariant; volume: number };

type ManifestRead = { manifest: BundleManifest } | { refusal: 'not_a_manifest' | 'newer_version' | 'invalid'; issues?: string[] };

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/** Reads `manifest.json`, text or parsed; refuses another format or a newer version, and drops unknown fields. */
export const readManifest = (input: unknown): ManifestRead => {
  const raw = typeof input === 'string' ? parseJson(input) : input;
  const header = z.object({ format: z.literal(bundleManifestFormat), version: z.unknown() }).safeParse(raw);
  if (!header.success) return { refusal: 'not_a_manifest' };
  // Any number counts: a version past the safe integers, or the Infinity that `1e400` parses to, is still newer
  const { version } = header.data;
  if (typeof version === 'number' && version > bundleManifestVersion) return { refusal: 'newer_version' };

  const parsed = bundleManifestSchema.safeParse(raw);
  if (parsed.success) return { manifest: parsed.data };
  return { refusal: 'invalid', issues: parsed.error.issues.slice(0, 20).map((issue) => `${issue.path.join('.')}: ${issue.message}`) };
};
