import type { TableWriterSetting } from '~/modules/bundle/types';

/** The app's table writer: a loader such as `() => import('./my-writer').then((module) => module.writer)`; text files only, until binary entries exist. */
export const tableWriter: TableWriterSetting = undefined;
