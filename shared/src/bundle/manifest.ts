// review:unreviewed

export const bundleManifestFormat = 'bundle-manifest';

/** A change within this version only adds optional fields; a rename or removal is the next version. */
export const bundleManifestVersion = 3;

export const bundleManifestPath = 'manifest.json';

/** The list of the bundle's files, one JSON line each (`BundleFileLine`). */
export const bundleFileListPath = 'data/files.jsonl';

export const bundleReadmePath = 'README.md';

/** The paths `finishBundle` writes into volume 1: an entry at one of them, in any letter case, is refused. */
export const bundleReservedPaths = [bundleManifestPath, bundleFileListPath, bundleReadmePath] as const;

/** The content of `manifest.json`: what the export holds and what it left out. */
export interface BundleManifest {
  format: typeof bundleManifestFormat;
  version: typeof bundleManifestVersion;
  app: { slug: string; name: string };
  /** ISO 8601 with an offset. */
  createdAt: string;
  /** The exported channel; `subset` marks a partial export, `subset.entityType` the one product type it narrows. */
  scope: { entityType: string; id: string; name: string; subset?: { kind: 'selection' | 'filtered'; entityType?: string } };
  /** The scope, the channels below it the exporter can list and each channel a row names; an unread `name` is null. */
  channels: { entityType: string; id: string; name: string | null; parentId: string | null }[];
  /** Everyone the exported rows name. */
  people: { id: string; name: string }[];
  /** One per channel type with rows, then per product type read; `data` lists its parts in order, none without rows. */
  sections: {
    entityType: string;
    version: number;
    count: number;
    data: string[];
    /** The CSV of the section's table; absent for a section that declares none or has no rows. */
    table?: string;
    /** Rows the section failed on: the data line may hold the stored row; documents or table row may be missing. */
    failedRows?: number;
  }[];
  /** Product types left out: the server refused the read, or the type registers no way to read all its rows. */
  typesLeftOut: { entityType: string; reason: 'forbidden' | 'unreadable' }[];
  /** Files the rows name that no export can pack, such as one not uploaded yet: the documents show them by name. */
  filesLeftOut?: number;
  /** True when the export holds the records and tables alone, without documents and files. */
  dataOnly?: boolean;
  fileList: string;
  fileCount: number;
  volumeCount: number;
}

/** What an export knows of its bundle before it is planned into volumes. */
export type BundleManifestContent = Omit<BundleManifest, 'format' | 'version' | 'app' | 'fileList' | 'fileCount' | 'volumeCount'>;

/** One line of `bundleFileListPath`: where a file sits in the bundle, and in which volume (1 first). */
export interface BundleFileLine {
  path: string;
  attachmentId: string;
  volume: number;
}

/** The bundle's README.md, the same in every export: how a person or an agent reads the zip. */
export const bundleReadme = `# Export

This zip is an export. It holds what the account that made it could read.

## What is in this zip

- \`${bundleManifestPath}\`: what this export holds. It names the app, the exported channel and the moment of the export, has one section per kind of row, and says what was left out.
- \`data/\`: the rows as JSON Lines, one JSON object per line. A section of the manifest lists its data files in the order to read them.
- A \`.csv\` file: the rows of one section as a spreadsheet.
- \`${bundleFileListPath}\`: each file's path, the id of its attachment row and the zip it is in.
- \`files/\`: the files. Any other folder holds documents.

Rows refer to each other, and to the channels and people in \`${bundleManifestPath}\`, by id.

An export in several zips unpacks into one folder.
`;
