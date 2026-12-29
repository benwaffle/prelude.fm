import assert from 'node:assert/strict';
import test from 'node:test';
import { createTestDatabase } from './helpers/test-database';
import { artist, fakeSource, release, workTree } from './helpers/musicbrainz-fixtures';

test('an album is matched to a held release by its track lengths, whatever its barcode', async () => {
  const db = await createTestDatabase();
  const { spotifyAlbum, spotifyTrack } = await import('@/lib/db/schema');
  const { ingestRelease } = await import('@/lib/musicbrainz-cache');
  const { albumsFittingHeldReleases, matchToHeldRelease } =
    await import('../scripts/lib/rematch-albums');

  // Two editions of the same recordings, and another performance of about the same length.
  const base = release();
  const lengths = [200_000, 300_000, 400_000];
  const edition = (id: string, recordings: string, ms: number[]) => ({
    ...base,
    id,
    barcode: `000${id.length}`,
    urlRelations: [],
    tracks: ms.map((length, index) => ({
      ...base.tracks[0],
      position: index + 1,
      length,
      recording: { ...base.tracks[0].recording, id: `${recordings}-${index}`, isrcs: [], length },
    })),
  });
  const releases = [
    edition('cd', 'same', lengths),
    edition('reissue', 'same', lengths),
    edition('other', 'other', [200_000, 320_000, 380_000]),
  ];
  const source = fakeSource({
    releaseWithRecordings: async (id) => releases.find((held) => held.id === id) ?? null,
    work: async (id) => workTree(id),
    artist,
  });
  for (const { id } of releases) await ingestRelease(source, id);

  const album = async (spotifyId: string, total: number, ms: number[]) => {
    await db.insert(spotifyAlbum).values({
      spotifyId,
      title: 'Sonatas',
      uri: `spotify:album:${spotifyId}`,
      upc: '999',
      spotifyTrackTotal: total,
    } as typeof spotifyAlbum.$inferInsert);
    await db.insert(spotifyTrack).values(
      ms.map(
        (durationMs, index) =>
          ({
            spotifyId: `${spotifyId}-${index}`,
            title: `Movement ${index}`,
            uri: `spotify:track:${spotifyId}-${index}`,
            spotifyAlbumId: spotifyId,
            discNumber: 1,
            trackNumber: index + 1,
            durationMs,
          }) as typeof spotifyTrack.$inferInsert,
      ),
    );
  };
  await album('digital', 3, [201_000, 299_000, 400_500]);
  await album('partly-held', 4, lengths);
  await album('too-short', 2, lengths.slice(0, 2));

  const { unmatched, fits } = await albumsFittingHeldReleases();
  assert.equal(unmatched, 3);
  assert.deepEqual(
    fits.map((fit) => [fit.albumId, fit.tracks, fit.releaseMbids.sort()]),
    [['digital', 3, ['cd', 'reissue']]],
  );

  const report = await matchToHeldRelease(fits[0]);
  assert.equal(report.reason, null);
  assert.equal(report.matchedBy, 'title_duration');
  assert.equal(report.anchors?.anchored, 3);
  assert.equal((await albumsFittingHeldReleases()).fits.length, 0, 'a rerun has nothing left');
});
