import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { chunksOf, jsonList } from '@/lib/db/chunked';
import { musicBrainzApi } from '@/lib/musicbrainz';
import { ingestAlbum } from '@/lib/musicbrainz-ingest';
import { musicBrainzMirror } from '@/lib/musicbrainz-mirror';
import { markCachedAnswer } from '@/lib/musicbrainz-source';

/** With fewer tracks, lengths agree by chance. */
const MIN_TRACKS = 3;
// Wide, because this only shortlists: `ingestAlbum` applies the matcher's own tolerance.
const SHORTLIST_TOLERANCE_MS = 6_000;

export type AlbumFit = { albumId: string; title: string; tracks: number; releaseMbids: string[] };

/** Albums with no release, and the releases we hold with as many tracks, all of the same lengths. */
export async function albumsFittingHeldReleases(): Promise<{
  unmatched: number;
  fits: AlbumFit[];
}> {
  const rows = await db.all<{
    id: string;
    title: string;
    total: number | null;
    lengths: string;
  }>(sql`
    select a.spotify_id as id, a.title, a.spotify_track_total as total,
           (select json_group_array(duration_ms) from (
              select duration_ms from spotify_track where spotify_album_id = a.spotify_id
               order by disc_number, track_number)) as lengths
      from spotify_album a where a.mb_release_id is null`);
  // An album we hold only some tracks of can't be told by its track count.
  const albums = rows
    .map((row) => ({ ...row, lengths: JSON.parse(row.lengths) as number[] }))
    .filter(
      ({ lengths, total }) =>
        lengths.length >= MIN_TRACKS && (total === null || total === lengths.length),
    );
  const counts = [...new Set(albums.map((album) => album.lengths.length))];

  // Whole-release sums first, so only plausible tracklists are read.
  const releases = await db.all<{
    mbid: string;
    tracks: number;
    total: number;
    untimed: number;
  }>(sql`
    select release_mbid as mbid, count(*) as tracks, coalesce(sum(length), 0) as total,
           sum(length is null) as untimed
      from mb_release_track group by release_mbid
    having count(*) in (select value from json_each(${JSON.stringify(counts)}))`);
  const byCount = Map.groupBy(releases, (release) => release.tracks);
  const plausible = new Map(
    albums.map(({ id, lengths }) => {
      const total = lengths.reduce((sum, length) => sum + length, 0);
      return [
        id,
        (byCount.get(lengths.length) ?? [])
          .filter((release) =>
            release.untimed > 0
              ? release.untimed < lengths.length / 2
              : Math.abs(release.total - total) <= SHORTLIST_TOLERANCE_MS * lengths.length,
          )
          .map((release) => release.mbid),
      ];
    }),
  );

  const tracklists = new Map<string, (number | null)[]>();
  for (const chunk of chunksOf([...new Set([...plausible.values()].flat())], 400)) {
    const tracks = await db.all<{ mbid: string; ms: number | null }>(sql`
      select release_mbid as mbid, length as ms from mb_release_track
       where release_mbid in (${jsonList(chunk)}) order by release_mbid, medium, position`);
    for (const row of tracks) {
      const list = tracklists.get(row.mbid) ?? [];
      list.push(row.ms);
      tracklists.set(row.mbid, list);
    }
  }

  const fits = albums.flatMap((album) => {
    const ours = album.lengths;
    const releaseMbids = plausible
      .get(album.id)!
      .filter((mbid) =>
        tracklists
          .get(mbid)!
          .every(
            (length, index) =>
              length === null || Math.abs(length - ours[index]) <= SHORTLIST_TOLERANCE_MS,
          ),
      );
    return releaseMbids.length > 0
      ? [{ albumId: album.id, title: album.title, tracks: ours.length, releaseMbids }]
      : [];
  });
  return { unmatched: rows.length, fits };
}

/** Runs the ordinary album pass with the fitting releases in place of a web-service search. */
export async function matchToHeldRelease(fit: AlbumFit) {
  // The matcher looks at a few candidates only, so editions of the same recordings go in as one.
  const rows = await db.all<{ mbid: string; recordings: string }>(sql`
    select release_mbid as mbid, group_concat(recording_mbid) as recordings from (
      select * from mb_release_track where release_mbid in (${jsonList(fit.releaseMbids)})
       order by release_mbid, medium, position)
     group by release_mbid`);
  const distinct = [...new Map(rows.map((row) => [row.recordings, row.mbid])).values()];
  const source = musicBrainzMirror({
    ...musicBrainzApi('backfill'),
    releasesByBarcode: async () => markCachedAnswer([]),
    searchReleases: async () => markCachedAnswer(distinct),
    recordingsByIsrc: async () => new Map(),
    releaseWithRecordings: async (id) => {
      throw new Error(`we hold only part of release ${id}`);
    },
  });
  return ingestAlbum(source, fit.albumId, { fetchWorks: false });
}
