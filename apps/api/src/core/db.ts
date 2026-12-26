import pg from 'pg';

// bigint sums are whole shillings and stay far below 2^53.
pg.types.setTypeParser(20, (v) => { const n = Number(v); if (!Number.isSafeInteger(n)) throw new RangeError('bigint out of range'); return n; });
pg.types.setTypeParser(1700, Number);

export type Row = Record<string, any>;
export interface Db { query<T extends Row = Row>(sql: string, args?: unknown[]): Promise<{ rows: T[]; rowCount: number | null }> }
export type Pool = pg.Pool;

export function createPool(url: string, max = 20) {
  const pool = new pg.Pool({ connectionString: url, max });
  // A database restart ends idle connections. Without a listener that would end the whole server too; the pool opens new ones by itself.
  pool.on('error', (err) => console.error('idle database connection lost:', err.message));
  return pool;
}

export const one = async <T extends Row = Row>(db: Db, sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows[0];
export const all = async <T extends Row = Row>(db: Db, sql: string, args: unknown[] = []) => (await db.query<T>(sql, args)).rows;

/** An error with `commit = true` still saves the work done so far, such as a counted wrong PIN. */
export async function transaction<T>(pool: Pool, fn: (db: Db) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client as unknown as Db);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    const keep = (err as { commit?: boolean }).commit === true;
    await client.query(keep ? 'COMMIT' : 'ROLLBACK').catch(() => { broken = true; });
    throw err;
  } finally {
    client.release(broken);
  }
}

export const isUniqueViolation = (err: unknown, constraint?: string) => {
  const e = err as { code?: string; constraint?: string };
  return e?.code === '23505' && (!constraint || e.constraint === constraint);
};
