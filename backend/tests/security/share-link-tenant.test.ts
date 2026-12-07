import { eq } from 'drizzle-orm';
import { generateId } from 'shared/utils/entity-id';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppError } from '#/core/error';
import { channelTables } from '#/db/channel-tables.app';
import { homeChannelOf } from '#/db/utils/home-channel';
import { defineBackendModule } from '#/lib/module';
import { attachmentsTable } from '#/modules/attachment/attachment-db';
import { defaultHeaders } from '../fixtures';
import { adminDb, createTestOrganization, createTestUser } from '../helpers';
import { insertAttachmentIn, seedAttachmentHome } from '../hierarchy-helpers';
import { clearDatabase } from '../test-utils';

/**
 * A share link names one tenant by its code, and a module's preview reads in that tenant alone: a preview that looks a
 * row up by its number and forgets the channel still finds no row of another tenant. RLS holds this line, and the
 * superuser of the default run reads past it: the suite runs as `TEST_DB_ROLE=runtime` only.
 */
describe.skipIf(process.env.TEST_DB_ROLE !== 'runtime')('share link previews read only the code tenant', async () => {
  const { baseApp } = await import('#/routes');
  const anonymous = (path: string) => baseApp.request(path, { headers: defaultHeaders });
  let acmeCode: string;

  const seedFiles = async (names: string[]) => {
    const organization = await createTestOrganization();
    const userId = (await createTestUser(`share-${generateId().slice(-8)}@cella.test`)).id;
    const plan = await seedAttachmentHome(organization, userId);
    for (const name of names) {
      await insertAttachmentIn(plan, { id: generateId(), tenantId: organization.tenantId, createdBy: userId, name, filename: name, public: true });
    }
    const { channelId, channelType } = homeChannelOf('attachment', { organizationId: organization.id, ...plan.channelIdColumns });
    const table = channelTables[channelType]();
    return (await adminDb.select({ code: table.code }).from(table).where(eq(table.id, channelId)))[0].code;
  };

  beforeAll(async () => {
    acmeCode = await seedFiles(['acme-1.pdf']);
    await seedFiles(['globex-1.pdf', 'globex-2.pdf']);

    // Replaces the attachment preview in this file only: it registers after the app loaded its modules.
    defineBackendModule({
      name: 'share-link-number-only-probe',
      owner: 'app',
      scope: ['backend'],
      description: 'Previews an attachment by its number alone, without its channel',
      productEntity: 'attachment',
      productShareLink: {
        preview: async (ctx, _channel, number) => {
          const [row] = await ctx.var.db.select({ name: attachmentsTable.name }).from(attachmentsTable).where(eq(attachmentsTable.number, number));
          if (!row) throw new AppError(404, 'not_found', 'warn');
          return { title: row.name, ogTitle: row.name, description: '', redirectUrl: '/', indexable: false };
        },
      },
    });
  });

  afterAll(async () => await clearDatabase());

  it("unfurls the code tenant's row for a number both tenants hold (positive control)", async () => {
    const page = await (await anonymous(`/links/${acmeCode}/a1`)).text();

    expect(page).toContain('acme-1.pdf');
    expect(page).not.toContain('globex');
  });

  it('finds no row for a number only another tenant holds', async () => {
    const response = await anonymous(`/links/${acmeCode}/a2`);

    expect(response.status).not.toBe(200);
    expect(await response.text()).not.toContain('globex');
  });
});
