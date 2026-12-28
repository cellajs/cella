// review:unreviewed

import type { InsertNotificationModel } from '#/modules/notification/notification-db';
import type { NotificationsSeeded } from './55-notifications.seed';
import type { ShowcaseSeeded } from './showcase.seed';

/** Tenants the organizations seed makes, one organization each: the scale the app develops against. */
export const tenantCount = 100;

/** Members the organizations seed gives each organization. */
export const membersPerOrganization = 100;

/**
 * The app's own notifications; returns the rows it inserted. An app that returns rows fills the inboxes itself: the
 * seed then adds none of the template's mentions.
 */
export const seedAppNotifications = async (_seeded: NotificationsSeeded): Promise<InsertNotificationModel[]> => [];

/** The app's own rows in the showcase, written once its organizations and members exist. */
export const seedAppShowcase = async (_seeded: ShowcaseSeeded) => {};
