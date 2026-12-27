import { sql, type SQL } from 'drizzle-orm';
import { db, type DatabaseExecutor } from './index';

type PackableQuery<Row> = PromiseLike<Row[]> & { getSQL(): SQL; prepare(): unknown };

// Turso answers with every value wrapped in its own JSON object, and on thousands of rows writing
// and reading those takes longer than the query. Here SQLite hands all the rows over as one string:
// the same rows, two to four times sooner.
export async function packed<Row>(
  query: PackableQuery<Row>,
  database: DatabaseExecutor = db,
  /** Tables the query names more than once ("tree(mbid) as materialized (…)"), worked out once. */
  using?: SQL,
): Promise<Row[]> {
  // Drizzle's own mapping of this query's columns, so the rows are what awaiting it would give.
  const prepared = query.prepare() as {
    fields: unknown[];
    mapAllResult(rows: unknown[][]): Row[];
  };
  const columns = sql.raw(prepared.fields.map((_, index) => `c${index}`).join(', '));
  const [{ rows }] = await database.all<{ rows: string }>(
    sql`with ${using ? sql`${using}, ` : sql``}packed(${columns}) as (${query.getSQL()}) select json_group_array(json_array(${columns})) as rows from packed`,
  );
  return prepared.mapAllResult(JSON.parse(rows));
}
