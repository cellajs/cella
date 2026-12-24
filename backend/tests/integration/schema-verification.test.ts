// review:unreviewed

import { join } from 'node:path';
import { getTableName, sql, TransactionRollbackError } from 'drizzle-orm';
import { appConfig, entityIdColumnName, hierarchy } from 'shared';
import { getRows } from 'shared/testing/test-db';
import { describe, expect, it } from 'vitest';
import { getMaintenanceDb, baseDb as maintenanceDb, migrateConfig } from '#/db/db';
import { entityTables } from '#/tables';
import { verifyDatabase } from '../../scripts/db/verify-database';
import { readSideEffects } from '../../scripts/side-effects/side-effects-file';

const migrationsFolder = join(import.meta.dirname, '../..', migrateConfig.migrationsFolder);

/** Product tables carry RLS and the key to their organization. */
const orgScopedProductTables = appConfig.productEntityTypes.map((t) => getTableName(entityTables[t as keyof typeof entityTables]));

const channelTables = appConfig.channelEntityTypes.map((t) => getTableName(entityTables[t as keyof typeof entityTables]));

const tableOf = (entityType: string) => getTableName(entityTables[entityType as keyof typeof entityTables]);
const subOrganizationTypes = appConfig.channelEntityTypes.filter((type) => type !== 'organization');

/** The tables that spread `membershipChannelColumns`. */
const membershipChannelTables = ['memberships', 'invitations', 'lti_resource_links', 'lti_contexts'];

type ChannelReference = [table: string, column: string, channelTable: string];
const referenceTo = (table: string, channelType: string): ChannelReference => [table, entityIdColumnName(channelType), tableOf(channelType)];

/** Every column that identifies a channel below the organization. */
const channelReferenceColumns: ChannelReference[] = [
  ...[...appConfig.productEntityTypes, ...subOrganizationTypes].flatMap((entityType) =>
    hierarchy
      .getOrderedAncestors(entityType)
      .filter((type) => type !== 'organization')
      .map((type) => referenceTo(tableOf(entityType), type)),
  ),
  ...membershipChannelTables.flatMap((table) => subOrganizationTypes.map((type) => referenceTo(table, type))),
];

// Covers what the release verify (`scripts/db/verify-database.ts`) leaves out, and proves its rejections.
describe('Schema verification', () => {
  describe('Channel entities stay outside RLS (app-layer isolation)', () => {
    it.each(channelTables)('should NOT have forced RLS on %s', async (tableName) => {
      const rows = getRows<{ relforcerowsecurity: boolean }>(
        await maintenanceDb.execute(sql`
          SELECT relforcerowsecurity
          FROM pg_class
          WHERE relname = ${tableName}
        `),
      );
      expect(rows.length).toBe(1);
      expect(rows[0].relforcerowsecurity, `Unexpected FORCE RLS on ${tableName}`).toBe(false);
    });

    it.each(channelTables)('should NOT have RLS policies on %s', async (tableName) => {
      const rows = getRows<{ polname: string }>(
        await maintenanceDb.execute(sql`
          SELECT pol.polname
          FROM pg_policy pol
          JOIN pg_class c ON pol.polrelid = c.oid
          WHERE c.relname = ${tableName}
        `),
      );
      expect(rows.length, `Unexpected RLS policies on ${tableName}: ${rows.map((r) => r.polname).join(', ')}`).toBe(0);
    });
  });

  describe('Foreign keys on organization_id', () => {
    it.each(orgScopedProductTables)('should key organization_id to organizations on %s, cascading', async (tableName) => {
      const rows = getRows<{ columns: string[]; on_delete: string }>(
        await maintenanceDb.execute(sql`
            SELECT ARRAY(SELECT a.attname::text FROM pg_attribute a WHERE a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey)) AS columns,
              con.confdeltype::text AS on_delete
            FROM pg_constraint con
            WHERE con.contype = 'f' AND con.conrelid = to_regclass(${tableName}) AND con.confrelid = 'organizations'::regclass
          `),
      );

      expect(rows, `Keys on ${tableName} to organizations`).toEqual([{ columns: ['organization_id'], on_delete: 'c' }]);
    });

    // Any other key fails: a key by id alone beside the composite one lets a row name another tenant's channel.
    it.each(channelReferenceColumns)('should key %s.%s to %s by (organization_id, id) alone, cascading', async (tableName, column, channelTable) => {
      const rows = getRows<{ columns: string[]; target: string; on_delete: string }>(
        await maintenanceDb.execute(sql`
            SELECT keys.columns, con.confrelid::regclass::text AS target, con.confdeltype::text AS on_delete
            FROM pg_constraint con
            CROSS JOIN LATERAL (
              SELECT array_agg(a.attname::text) AS columns FROM pg_attribute a WHERE a.attrelid = con.conrelid AND a.attnum = ANY(con.conkey)
            ) keys
            WHERE con.contype = 'f' AND con.conrelid = to_regclass(${tableName}) AND ${column} = ANY(keys.columns)
          `),
      );

      const keys = rows.map(({ columns, ...key }) => ({ ...key, columns: [...columns].sort() }));
      expect(keys, `Keys on ${tableName}.${column}`).toEqual([{ columns: [column, 'organization_id'].sort(), target: channelTable, on_delete: 'c' }]);
    });
  });

  // The template never trips these checks: each test makes a change an app could, in a transaction that rolls back.
  describe('Verify rejections', () => {
    const rejections: [name: string, change: string, finding: string][] = [
      [
        'a table keyed to a tenant table with no organization_id',
        'CREATE TABLE verify_probe (id uuid PRIMARY KEY, membership_id uuid REFERENCES memberships (id))',
        'tenant-column-missing:verify_probe',
      ],
      [
        'a table keyed to an organization with no organization_id',
        'CREATE TABLE verify_probe (id uuid PRIMARY KEY, owner_id uuid REFERENCES organizations (id))',
        'tenant-column-missing:verify_probe',
      ],
      [
        'a table with an organization_id, outside the allowlist, without its tenant policy',
        'CREATE TABLE verify_probe (id uuid PRIMARY KEY, organization_id uuid NOT NULL)',
        'policy:verify_probe_tenant_policy',
      ],
      [
        'an organization whose id is not its tenant id',
        'ALTER TABLE organizations DROP CONSTRAINT organizations_id_tenants_id_fkey',
        'tenant-key:organizations',
      ],
      ...subOrganizationTypes.map((type): [string, string, string] => [
        `a ${type} slug without its key per organization`,
        `ALTER TABLE ${tableOf(type)} DROP CONSTRAINT ${tableOf(type)}_organization_id_slug_key`,
        `unique-organization-slug:${tableOf(type)}`,
      ]),
      [
        'an organization slug unique only per tenant',
        'ALTER TABLE organizations DROP CONSTRAINT organizations_slug_key',
        'unique-slug:organizations',
      ],
      ...subOrganizationTypes.map((type): [string, string, string] => [
        `a ${type} slug unique across tenants`,
        `ALTER TABLE ${tableOf(type)} ADD CONSTRAINT verify_probe_slug UNIQUE (slug)`,
        `unique-slug-excess:${tableOf(type)}`,
      ]),
      ['a shareable type without its share columns', 'ALTER TABLE attachments DROP COLUMN share_ends_at', 'share-column:attachments.share_ends_at'],
      ['a share column on a type without a visitor view', 'ALTER TABLE bundles ADD COLUMN shared boolean', 'share-undeclared:bundles'],
      ['a runtime privilege beyond its map', 'GRANT DELETE ON organizations TO runtime_role', 'grant-excess:organizations:DELETE'],
      [
        'a definer function that resolves names through the caller',
        'ALTER FUNCTION queue_deleted_storage_organizations() RESET search_path',
        'definer:queue_deleted_storage_organizations',
      ],
      ['a captured table without its old rows', 'ALTER TABLE attachments REPLICA IDENTITY DEFAULT', 'replica-identity:attachments'],
      ['a partitioned table', 'CREATE TABLE verify_probe (id uuid) PARTITION BY HASH (id)', 'partitioned:verify_probe'],
      [
        'a trigger disabled for a backfill',
        'ALTER TABLE organizations DISABLE TRIGGER organizations_immutable_keys_trigger',
        'trigger-disabled:organizations.organizations_immutable_keys_trigger',
      ],
      [
        'a tenant policy widened by an OR',
        `ALTER POLICY attachments_tenant_policy ON attachments USING (organization_id = (SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid) OR true)`,
        'policy:attachments_tenant_policy',
      ],
      [
        'a function no side effect creates',
        `CREATE FUNCTION verify_probe() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
        'function-unexpected:verify_probe()',
      ],
      [
        'a product table without its key to the organization',
        `DO $$ BEGIN EXECUTE (SELECT string_agg(format('ALTER TABLE attachments DROP CONSTRAINT %I', conname), '; ') FROM pg_constraint
          WHERE conrelid = 'attachments'::regclass AND contype = 'f' AND confrelid = 'organizations'::regclass); END $$`,
        'ancestor-key:attachments.organization_id',
      ],
    ];

    it.each(rejections)('rejects %s', async (_name, change, finding) => {
      let findings: string[] = [];
      await expect(
        getMaintenanceDb('test setup').transaction(async (tx) => {
          await tx.execute(sql.raw(change));
          findings = await verifyDatabase(tx, migrationsFolder);
          tx.rollback();
        }),
      ).rejects.toThrow(TransactionRollbackError);
      expect(findings).toContain(finding);
    });
  });

  // An app's own baseline and a new product type create tables in the transaction that ends with the side effects.
  it('should run the side effects on product tables without their full replica identity', async () => {
    const sideEffects = readSideEffects(migrationsFolder);
    const statements = [...orgScopedProductTables.map((table) => `ALTER TABLE ${table} REPLICA IDENTITY DEFAULT`), ...(sideEffects?.sql ?? [])];
    expect(statements.length).toBeGreaterThan(orgScopedProductTables.length);
    await expect(
      getMaintenanceDb('test setup').transaction(async (tx) => {
        for (const statement of statements) await tx.execute(sql.raw(statement));
        tx.rollback();
      }),
    ).rejects.toThrow(TransactionRollbackError);
  });
});
