// review:unreviewed

import type { Uppy, UppyFile, UppyOptions } from '@uppy/core';
import type { AssemblyResponse, AssemblyResult } from '@uppy/transloadit';
import type { GetUploadTokenData } from 'sdk';
import type { UploadTemplateId } from 'shared';
import type { uploadTemplates } from 'shared/upload-templates';

export type UploadTokenQuery = GetUploadTokenData['query'];

type UppyBody = Record<string, unknown>;

/** `attachmentId` is the id of the row the file becomes. */
// biome-ignore lint/style/useConsistentTypeDefinitions: an interface has no index signature, which Uppy's Meta asks for
type UppyMeta = { attachmentId?: string };

type TemplateStepKeys<T extends UploadTemplateId> = (typeof uploadTemplates)[T]['use'][number];

export type CustomUppy = Uppy<UppyMeta, UppyBody>;
export type CustomUppyFile = UppyFile<UppyMeta, UppyBody>;
export type CustomUppyOptions = UppyOptions<UppyMeta, UppyBody>;

/** The files one upload takes; `createUppy` adds the size limits of `appConfig.uploads`. */
export interface UploadRestrictions {
  allowedFileTypes: string[];
  maxNumberOfFiles: number;
}

/** The sources an upload offers, and `image-editor`: a queued picture then takes Draw and Crop in the viewer. */
export type Plugins = ('webcam' | 'image-editor' | 'audio' | 'screen-capture' | 'url')[];

/** A step that made no file is absent. */
export type UploadResults<T extends UploadTemplateId> = { [key in TemplateStepKeys<T>]?: UploadedFile[] };

/** Types an assembly's results by its template's steps; Transloadit types them as files of any step. */
export const uploadResultsOf = <T extends UploadTemplateId>(assembly: AssemblyResponse) => assembly.results as UploadResults<T>;

export type UploadedFile = AssemblyResult & { user_meta: UppyMeta & { name: string } };
