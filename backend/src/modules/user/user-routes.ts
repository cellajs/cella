// review:unreviewed

import { z } from '@hono/zod-openapi';
import { createXRoutes, errors, json, xRoute } from '#/core/x-routes';
import { userGuard } from '#/middlewares/guard';
import { systemRoleBaseSchema } from '#/modules/system/system-schema';
import { mockMemberUserResponse, mockUsersPageResponse } from '#/modules/user/user-mocks';
import { memberUserSchema, userListQuerySchema, userSchema } from '#/modules/user/user-schema';
import { listPageSchema, slugIncludeQuerySchema, validIdOrSlugSchema } from '#/schemas';

export const userRoutes = createXRoutes(['users', 'cella'], {
  listUsers: xRoute({
    method: 'get',
    path: '/',
    xGuard: [userGuard],
    xAnonymous: true,
    summary: 'Get list of users',
    description:
      'Returns a paginated list of users. Only system admins receive the system `role` field or can filter and sort by it. System admins also receive `givenName`, `familyName` and `sharesOrganization`: false for an account outside every organization in which they may read its membership, whose profile lists no organizations.',
    request: { query: userListQuerySchema },
    responses: {
      200: json(
        'Users',
        listPageSchema(
          memberUserSchema.extend({
            // Absent for other callers: the field would list the system admins.
            role: systemRoleBaseSchema.shape.role.nullable().optional(),
            // Sent to system admins only: anyone else lists only users they share an organization with.
            sharesOrganization: z.boolean().optional(),
            // Sent to system admins only, who edit them; anyone else reads the joined `name`.
            givenName: userSchema.shape.givenName.optional(),
            familyName: userSchema.shape.familyName.optional(),
          }),
        ),
        mockUsersPageResponse(),
      ),
      ...errors(403),
    },
  }),
  getUser: xRoute({
    method: 'get',
    path: '/{userId}',
    xGuard: [userGuard],
    xAnonymous: true,
    xEnabledBy: { feature: 'userProfiles' },
    summary: 'Get user',
    description:
      'Retrieves a user by ID (or by slug with `?slug=true`) if the caller has permission to view them through a shared membership. Pass `?include=mfa` to include `mfaRequired`, visible only to the user, system admins, and admins of an organization the user belongs to.',
    request: { params: z.object({ userId: validIdOrSlugSchema }), query: slugIncludeQuerySchema },
    responses: {
      200: json('User', memberUserSchema.extend({ mfaRequired: z.boolean().optional() }), mockMemberUserResponse()),
      ...errors(403),
    },
  }),
});
