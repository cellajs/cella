// review:unreviewed

import type { z } from '@hono/zod-openapi';
import { type ChannelEntityType, hierarchy } from 'shared';
import { deepProductType, makeDeepHierarchy } from 'shared/testing/deep-fixture';
import { describe, expect, it, vi } from 'vitest';
import type { OrgContext } from '#/core/context';
import { homeFieldsSchema, resolveRowHome, validateHomeIds } from '#/permissions/product-home';
import type { EntityModel } from '#/tables';

const item = deepProductType('item');

/** `item` lives at any depth, the organization included. */
const anyDepth = makeDeepHierarchy();
/** `item` lives in a project, a section or a course, never in the organization: `course` is strict. */
const mixed = makeDeepHierarchy(['project', 'courseSection']);
/** `item` lives in a project and nowhere else. */
const strict = makeDeepHierarchy([]);

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

// These cases pin the columns; home-decision.test.ts runs the create check on a fixture's grants.
vi.mock('#/permissions/can-create', () => ({ requireCanCreate: () => {} }));

/** The fixture's `item` is no product of the app: its fields are read by name. */
type HomeFields = Record<string, z.ZodType<string | undefined>>;

describe('homeFieldsSchema', () => {
  it('offers one optional id per channel a row may live in', () => {
    expect(Object.keys(homeFieldsSchema(item, { hierarchy: anyDepth }))).toEqual(['projectId', 'courseSectionId', 'courseId']);
    const fields: HomeFields = homeFieldsSchema(item, { hierarchy: mixed });
    expect(Object.keys(fields)).toEqual(['projectId', 'courseSectionId', 'courseId']);
    for (const field of Object.values(fields)) expect(field.safeParse(undefined).success).toBe(true);
  });

  it('requires the id where a row has one place to live', () => {
    const fields: HomeFields = homeFieldsSchema(item, { hierarchy: strict });
    expect(Object.keys(fields)).toEqual(['projectId']);
    expect(fields.projectId.safeParse(undefined).success).toBe(false);
    expect(fields.projectId.safeParse(uuid(1)).success).toBe(true);
  });

  it('follows the app hierarchy for its own attachments', () => {
    const levels = hierarchy.getPossibleHomeChannels('attachment').filter((type) => type !== 'organization');
    expect(Object.keys(homeFieldsSchema('attachment'))).toEqual(levels.map((type) => `${type}Id`));
  });
});

describe('validateHomeIds', () => {
  it('lets a row without an id live in the organization', () => {
    expect(validateHomeIds(item, {}, { hierarchy: anyDepth })).toBeNull();
  });

  it('asks for an id where the organization is no place for the row', () => {
    expect(validateHomeIds(item, {}, { hierarchy: mixed })?.type).toBe('home_required');
    expect(validateHomeIds(item, { courseId: uuid(1) }, { hierarchy: mixed })).toBeNull();
    expect(validateHomeIds(item, { courseSectionId: uuid(2) }, { hierarchy: mixed })).toBeNull();
    expect(validateHomeIds(item, {}, { hierarchy: strict })?.path).toEqual(['projectId']);
  });

  it('rejects two ids, identifying the deepest', () => {
    const issue = validateHomeIds(item, { courseId: uuid(1), courseSectionId: uuid(2) }, { hierarchy: mixed });
    expect(issue).toEqual({ path: ['courseSectionId'], type: 'ambiguous_home', message: expect.any(String) });
  });
});

describe('resolveRowHome', () => {
  // Cast: a stand-in, since `readHome` is injected and the create check mocked.
  const ctx = { var: { organization: { id: uuid(9) } } } as OrgContext;
  const channels: Record<string, Record<string, unknown>> = {
    [uuid(3)]: { id: uuid(3), courseSectionId: uuid(2), courseId: uuid(1) },
    [uuid(2)]: { id: uuid(2), courseId: uuid(1) },
    [uuid(4)]: { id: uuid(4), courseSectionId: null, courseId: uuid(1) },
  };
  const row = { id: uuid(8), organizationId: uuid(9), createdBy: null };
  const seen: [string, ChannelEntityType][] = [];
  const readHome = async (_ctx: OrgContext, id: string, type: ChannelEntityType) => {
    seen.push([id, type]);
    // Cast: the deep fixture's channel rows match no table of the app.
    return channels[id] as unknown as EntityModel<ChannelEntityType>;
  };

  it('stamps the home and the chain above it from the home row, and nulls the levels below', async () => {
    const section = await resolveRowHome(ctx, item, { courseSectionId: uuid(2), name: 'ignored' }, row, { hierarchy: anyDepth, readHome });
    expect(section.columns).toEqual({ projectId: null, courseSectionId: uuid(2), courseId: uuid(1) });
    expect(section.home?.type).toBe('courseSection');

    const project = await resolveRowHome(ctx, item, { projectId: uuid(3) }, row, { hierarchy: anyDepth, readHome });
    expect(project.columns).toEqual({ projectId: uuid(3), courseSectionId: uuid(2), courseId: uuid(1) });
  });

  it('keeps a null the home row holds for an ancestor of its own', async () => {
    const { columns } = await resolveRowHome(ctx, item, { projectId: uuid(4) }, row, { hierarchy: anyDepth, readHome });
    expect(columns).toEqual({ projectId: uuid(4), courseSectionId: null, courseId: uuid(1) });
  });

  it('reads the chain above the home off the home row, one lookup per row', async () => {
    seen.length = 0;
    const { columns } = await resolveRowHome(ctx, item, { projectId: uuid(3) }, row, { hierarchy: anyDepth, readHome });
    expect(columns).toEqual({ projectId: uuid(3), courseSectionId: uuid(2), courseId: uuid(1) });
    expect(seen).toEqual([[uuid(3), 'project']]);
  });

  it('rejects what the schema check rejects, so a strict column never holds a null', async () => {
    await expect(resolveRowHome(ctx, item, {}, row, { hierarchy: strict, readHome })).rejects.toMatchObject({
      status: 400,
      type: 'home_required',
    });
    const twoIds = { courseId: uuid(1), courseSectionId: uuid(2) };
    await expect(resolveRowHome(ctx, item, twoIds, row, { hierarchy: anyDepth, readHome })).rejects.toMatchObject({
      status: 400,
      type: 'ambiguous_home',
    });
  });

  it('homes a row without an id in the organization: every column null, and no lookup', async () => {
    seen.length = 0;
    const resolved = await resolveRowHome(ctx, item, {}, row, { hierarchy: anyDepth, readHome });
    expect(resolved).toEqual({ columns: { projectId: null, courseSectionId: null, courseId: null }, home: null });
    expect(seen).toEqual([]);
  });
});
