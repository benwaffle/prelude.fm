import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { eq, sql } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from './helpers/test-database';

let db: TestDatabase;
let schema: typeof import('@/lib/db/schema');
let packed: typeof import('@/lib/db/packed').packed;

before(async () => {
  db = await createTestDatabase();
  schema = await import('@/lib/db/schema');
  ({ packed } = await import('@/lib/db/packed'));
  await db.insert(schema.spotifyAlbum).values([
    {
      spotifyId: 'a',
      title: 'Dvořák: “Rusalka”',
      year: 1998,
      popularity: null,
      images: [{ url: 'https://example.test/a.jpg', width: 1, height: 1 }],
      upc: null,
      mbReleaseId: 'release-a',
      mbCheckedAt: new Date('2026-01-01'),
    },
    { spotifyId: 'b', title: 'B', year: 2001, popularity: 3, images: null, upc: '1' },
  ]);
  await db.insert(schema.mbRelease).values({ mbid: 'release-a', title: 'Rusalka', date: '1998' });
});

test('packed rows are the rows the query itself gives', async () => {
  const everyColumn = () => db.select().from(schema.spotifyAlbum);
  assert.deepEqual(await packed(everyColumn()), await everyColumn());

  const joined = () =>
    db
      .select({ album: schema.spotifyAlbum, release: schema.mbRelease })
      .from(schema.spotifyAlbum)
      .leftJoin(schema.mbRelease, eq(schema.mbRelease.mbid, schema.spotifyAlbum.mbReleaseId));
  assert.deepEqual(await packed(joined()), await joined());

  const union = () =>
    db
      .select({ id: schema.spotifyAlbum.spotifyId, from: sql<string>`'album'` })
      .from(schema.spotifyAlbum)
      .unionAll(
        db
          .select({ id: schema.mbRelease.mbid, from: sql<string>`'release'` })
          .from(schema.mbRelease),
      );
  assert.deepEqual(await packed(union()), await union());
});

test('a query with no rows packs to none', async () => {
  assert.deepEqual(
    await packed(db.select().from(schema.spotifyAlbum).where(eq(schema.spotifyAlbum.title, '?'))),
    [],
  );
});
