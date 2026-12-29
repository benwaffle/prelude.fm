// Usage: pnpm db:backup [--table t]... [--out file]
// Saves tables as gzipped JSON lines: a { table, sql } line, then its rows as objects (blobs as
// { base64 }). Without --table, every table but the MusicBrainz copy (`mb_*`, which can be imported
// again) and the search indexes. Holds login tokens when it includes `account` or `session`: keep it
// out of git.
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { defineScript, UsageError } from './lib/cli';
import { retryDatabaseRequests } from './lib/retry-database';

const PAGE = 5000;

const encode = (_key: string, value: unknown) =>
  value instanceof ArrayBuffer ? { base64: Buffer.from(value).toString('base64') } : value;

defineScript(
  { options: { table: { type: 'string', multiple: true }, out: { type: 'string' } } },
  async ({ options }) => {
    if (process.env.TURSO_DATABASE_URL!.startsWith('libsql:')) retryDatabaseRequests();
    const { createClient } = await import('@libsql/client');
    const client = createClient({
      url: process.env.TURSO_DATABASE_URL!,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
    const { rows: all } = await client.execute(
      "select name, sql from sqlite_master where type = 'table' and sql is not null and name not like 'sqlite_%'",
    );
    const tables = all.filter(({ name }) =>
      options.table.length > 0
        ? options.table.includes(String(name))
        : !/^mb_|_search(_|$)/.test(String(name)),
    );
    const missing = options.table.filter((table) => !tables.some(({ name }) => name === table));
    if (missing.length > 0) throw new UsageError(`No such table: ${missing.join(', ')}`);

    const out =
      options.out ?? `backups/${new Date().toISOString().replace(/[-:]|\..*/g, '')}Z.jsonl.gz`;
    mkdirSync(dirname(out), { recursive: true });
    async function* lines() {
      for (const { name, sql } of tables) {
        yield JSON.stringify({ table: name, sql }) + '\n';
        // By rowid where there is one: an offset reads, and is billed for, every row it skips.
        const byRowid = !/without rowid/i.test(String(sql));
        let saved = 0;
        let last = Number.MIN_SAFE_INTEGER;
        for (let read = PAGE; read === PAGE; saved += read) {
          const { rows, columns } = await client.execute(
            byRowid
              ? `select rowid, * from "${name}" where rowid > ${last} order by rowid limit ${PAGE}`
              : `select 0, * from "${name}" limit ${PAGE} offset ${saved}`,
          );
          read = rows.length;
          for (const row of rows) {
            // By index: a libSQL row's own `length` hides a column of that name.
            const entries = columns.map((column, index) => [column, row[index]]).slice(1);
            yield JSON.stringify(Object.fromEntries(entries), encode) + '\n';
            last = Number(row[0]);
          }
        }
        const { rows } = await client.execute(`select count(*) from "${name}"`);
        if (Number(rows[0][0]) !== saved)
          throw new Error(`${name} changed while it was read: ${saved} of ${rows[0][0]} rows`);
        console.log(`${name}: ${saved}`);
      }
    }
    await pipeline(Readable.from(lines()), createGzip(), createWriteStream(out));
    console.log(`Saved to ${out}`);
  },
);
