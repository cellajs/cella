// review:flipvanhaaren status:reviewed (2026-12-13, d9f8d2ad)

import pg from 'pg';
import { dbUrl } from '../config';
import { type BenchProduct, productTableName } from './product';

/**
 * Compares the product's field each client holds with the database for `ids`; a deleted row counts as `null`.
 * @returns One finding per differing row and client, at most `limit`; `count` is the total.
 */
export async function rowDivergence(
  product: BenchProduct,
  ids: readonly string[],
  clients: readonly ReadonlyMap<string, string>[],
  limit = 5,
): Promise<{ count: number; findings: string[] }> {
  const table = productTableName(product);
  const column = product.field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
  const pool = new pg.Pool({ connectionString: dbUrl, max: 1 });
  try {
    const { rows } = await pool.query<{ id: string; value: string | null }>(
      `SELECT id, "${column}" AS value FROM "${table}" WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`,
      [ids],
    );
    const stored = new Map(rows.map(({ id, value }) => [id, value]));
    let count = 0;
    const findings: string[] = [];
    clients.forEach((held, client) => {
      for (const id of ids) {
        const expected = stored.get(id) ?? null;
        const actual = held.get(id) ?? null;
        if (expected === actual) continue;
        if (count++ < limit)
          findings.push(`client ${client} holds ${JSON.stringify(actual)} for ${product.type} ${id}, the database ${JSON.stringify(expected)}`);
      }
    });
    return { count, findings };
  } finally {
    await pool.end();
  }
}
