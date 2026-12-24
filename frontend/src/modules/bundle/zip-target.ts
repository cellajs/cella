// review:unreviewed

import { downloadFile } from '~/utils/download-file';

/** A file the browser streams to disk, or memory in a browser without a save picker. */
export interface ZipTarget {
  /** True when each chunk goes to disk as it is written; false holds the whole zip in memory until `close`. */
  streamsToDisk: boolean;
  write: (chunk: Uint8Array<ArrayBuffer>) => Promise<void>;
  /** Ends the file, and a target in memory starts the zip's download. */
  close: () => Promise<void>;
  abort: () => Promise<void>;
}

interface SavePickerOptions {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}
type SavePicker = (options: SavePickerOptions) => Promise<FileSystemFileHandle>;

// lib.dom has no type for the File System Access save picker, which only Chromium on a desktop ships
const hasSavePicker = (target: Window): target is Window & { showSaveFilePicker: SavePicker } => 'showSaveFilePicker' in target;

// A frame of another origin, or a click whose user activation has lapsed, may not show the picker
const pickerRejections = new Set(['SecurityError', 'NotAllowedError']);

/** Call in a click's own task, which the save picker needs; null when the user closed the picker. */
export async function openZipTarget(fileName: string): Promise<ZipTarget | null> {
  if (hasSavePicker(window)) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: fileName,
        types: [{ description: 'Zip', accept: { 'application/zip': ['.zip'] } }],
      });
      const writable = await handle.createWritable();
      return {
        streamsToDisk: true,
        write: (chunk) => writable.write(chunk),
        close: () => writable.close(),
        abort: () => writable.abort(),
      };
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      if (error.name === 'AbortError') return null;
      if (!pickerRejections.has(error.name)) throw error;
    }
  }

  return memoryZipTarget(fileName);
}

export function memoryZipTarget(fileName: string): ZipTarget {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  return {
    streamsToDisk: false,
    write: async (chunk) => {
      parts.push(chunk);
    },
    close: async () => {
      const zip = new Blob(parts, { type: 'application/zip' });
      parts.length = 0;
      downloadFile(fileName, zip);
    },
    abort: async () => {
      parts.length = 0;
    },
  };
}
