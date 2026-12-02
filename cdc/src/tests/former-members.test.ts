import { describe, expect, it, vi } from 'vitest';
import type { ParseMessageResult } from '../pipeline/parse-message';
import { TransactionBuffer } from '../services/transaction-buffer';
import type { PendingEvent } from '../types';
import { mockParseResult } from './factories';

// The template's one channel is the organization: a project below it stands in for the channels of an app.
vi.mock('shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('shared')>();
  return { ...actual, isChannel: (type: string | null | undefined) => type === 'project' || actual.isChannel(type) };
});
vi.mock('../utils/channel-columns', () => ({ channelIdColumnKeys: ['organizationId', 'projectId'] }));

const channelDelete = (entityType: string, id: string) =>
  mockParseResult({ action: 'delete', entityType: entityType as never, subjectId: id, organizationId: 'org-1' });

/** A membership delete as a channel's cascade writes it: its activity names the channel by its id column. */
const membershipDelete = (userId: string, channelType: string, channelId: string): ParseMessageResult => {
  const result = mockParseResult({
    action: 'delete',
    resourceType: 'membership',
    entityType: null,
    subjectId: `membership-${userId}`,
    organizationId: 'org-1',
  });
  if (channelType === 'project') Object.assign(result.activity, { projectId: channelId });
  result.rowData = { id: `membership-${userId}`, channelType, channelId, organizationId: 'org-1', userId };
  return result;
};

const commitOf = async (results: ParseMessageResult[]) => {
  const emitted: PendingEvent[] = [];
  const buffer = new TransactionBuffer(async (events) => {
    emitted.push(...events);
  });
  buffer.onBegin({ tag: 'begin', xid: 1, commitLsn: '0/90', commitTime: BigInt(0) });
  for (const [index, result] of results.entries()) await buffer.onEvent(`0/${index + 1}`, result, index);
  await buffer.onCommit('0/98');
  return emitted;
};

// A channel's cascade drops its membership deletes, and the API ends the organization memberships they brought along from the channel's delete.
describe('TransactionBuffer: the users of a deleted channel', () => {
  it("names on the channel's delete the users whose memberships went with it, whichever arrived first", async () => {
    const emitted = await commitOf([
      membershipDelete('user-a', 'project', 'project-1'),
      channelDelete('project', 'project-1'),
      membershipDelete('user-b', 'project', 'project-1'),
    ]);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].formerMemberIds?.sort()).toEqual(['user-a', 'user-b']);
  });

  it('names none when the organization went in the same transaction', async () => {
    const emitted = await commitOf([
      channelDelete('project', 'project-1'),
      membershipDelete('user-a', 'project', 'project-1'),
      channelDelete('organization', 'org-1'),
      membershipDelete('user-a', 'organization', 'org-1'),
    ]);

    expect(emitted.map((event) => event.result.activity.entityType)).toEqual(['project', 'organization']);
    expect(emitted.every((event) => event.formerMemberIds === undefined)).toBe(true);
  });
});
