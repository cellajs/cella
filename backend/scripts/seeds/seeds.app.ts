// review:unreviewed

import { appConfig } from 'shared';
import type { InsertNotificationModel } from '#/modules/notification/notification-db';
import type { LtiPlatformSeed, LtiToolSeed } from './30-lti.seed';
import type { NotificationsSeeded } from './55-notifications.seed';
import type { ShowcaseSeeded } from './showcase.seed';

/** Tenants the organizations seed makes, one organization each: the scale the app develops against. */
export const tenantCount = 100;

/** Members the organizations seed gives each organization. */
export const membersPerOrganization = 100;

/**
 * The LTI tools the lti seed installs with this app as platform: this app itself, launched from another tenant. For
 * another Cella app on this machine, add its origin here and this app's origin to `ltiPlatforms` in its `seeds.app.ts`.
 */
export const ltiTools: LtiToolSeed[] = [{ origin: appConfig.origin, name: appConfig.name, channelType: 'organization' }];

/** The LTI platforms the lti seed connects this app to as an LTI tool; another app there lists this one in its `ltiTools`. */
export const ltiPlatforms: LtiPlatformSeed[] = [{ origin: appConfig.origin, name: appConfig.name }];

/**
 * The app's own notifications; returns the rows it inserted. An app that returns rows fills the inboxes itself: the
 * seed then adds none of the template's mentions.
 */
export const seedAppNotifications = async (_seeded: NotificationsSeeded): Promise<InsertNotificationModel[]> => [];

/** The app's own rows in the showcase, written once its organizations and members exist. */
export async function seedAppShowcase(_seeded: ShowcaseSeeded) {}
