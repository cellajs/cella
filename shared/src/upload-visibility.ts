// review status:unreviewed

import { uploadTemplates } from '../config/transloadit-config.ts';
import type { UploadTemplateId } from '../types.ts';
import { appConfig } from './config-builder/app-config.ts';

type TemplateStorage = { use: readonly string[]; publicBucket?: boolean; systemAdminOnly?: boolean };

/** Storage prefix of system uploads; no organization id equals it, since organization ids are UUIDs. */
export const systemUploadPrefix = 'system';

/** Most files in one upload (the attachment uploader's batch); the signed assembly params hold every template to it. */
export const maxFilesPerUpload = 20;

/** Bucket of uploads through `templateId`: public only when its template says so, never by the client's choice. */
export const uploadStorage = (templateId: UploadTemplateId) => {
  const template: TemplateStorage = uploadTemplates[templateId];
  const publicBucket = template.publicBucket === true;
  return { publicBucket, bucketName: publicBucket ? appConfig.s3.publicBucketName : appConfig.s3.privateBucketName };
};

/** Whether only a system admin may upload through `templateId`; such uploads belong to no organization. */
export const isSystemUploadTemplate = (templateId: UploadTemplateId): boolean => {
  const template: TemplateStorage = uploadTemplates[templateId];
  return template.systemAdminOnly === true;
};
