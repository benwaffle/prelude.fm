// Usage: pnpm classical:unjudged
// The works we hold a track of and can't tell are classical, for reading through after a crawl.
// Put each verdict in app/lib/classical-judgements.json: under `composers` when it holds for
// everything they wrote, under `works` otherwise, and under `tracks` when it depends on who plays.
import { defineScript } from './lib/cli';

const BATCH = 1500;

defineScript({ options: {} }, async () => {
  const [{ db }, { jsonList }, { heldWorkLinks }, schema, { sql, eq }, classification, workTree] =
    await Promise.all([
      import('@/lib/db'),
      import('@/lib/db/chunked'),
      import('@/lib/db/held-work-links'),
      import('@/lib/db/schema'),
      import('drizzle-orm'),
      import('@/lib/musicbrainz-track-classification'),
      import('@/lib/db/work-tree-sql'),
    ]);
  const { mbArtist, spotifyAlbum, spotifyTrack } = schema;
  const ids = (await db.select({ id: spotifyTrack.spotifyId }).from(spotifyTrack)).map(
    (row) => row.id,
  );
  const undecided: string[] = [];
  for (let start = 0; start < ids.length; start += BATCH) {
    const tracks = await classification.classifyTracks(ids.slice(start, start + BATCH), {
      preferStored: true,
    });
    for (const track of tracks) {
      // 'manual' is a verdict already given: judged, or a film score.
      if (track.state !== 'classical' && track.provenance !== 'manual') {
        undecided.push(track.spotifyTrackId);
      }
    }
  }

  const links = await heldWorkLinks({ tracks: undecided });
  const works = new Map(
    (await workTree.readWorkNeighbourhood(links.map((link) => link.workMbid))).map((work) => [
      work.mbid,
      work,
    ]),
  );
  const composerMbids = [...works.values()].flatMap((work) => work.composerMbid ?? []);
  const [artists, tracks] = await Promise.all([
    db
      .select({ mbid: mbArtist.mbid, name: mbArtist.name })
      .from(mbArtist)
      .where(sql`${mbArtist.mbid} in (${jsonList(composerMbids)})`),
    db
      .select({ id: spotifyTrack.spotifyId, title: spotifyTrack.title, album: spotifyAlbum.title })
      .from(spotifyTrack)
      .innerJoin(spotifyAlbum, eq(spotifyAlbum.spotifyId, spotifyTrack.spotifyAlbumId))
      .where(sql`${spotifyTrack.spotifyId} in (${jsonList(undecided)})`),
  ]);
  const nameOf = new Map(artists.map((artist) => [artist.mbid, artist.name]));
  const trackOf = new Map(tracks.map((track) => [track.id, track]));

  const lines = links.map(({ workMbid, spotifyTrackId }) => {
    const work = works.get(workMbid);
    const track = trackOf.get(spotifyTrackId);
    const composer = work?.composerMbid;
    return [
      composer ? `${nameOf.get(composer)} [${composer}]` : 'no composer',
      `${work?.title} [${workMbid}]`,
      `"${track?.title}" on "${track?.album}" [${spotifyTrackId}]`,
    ].join(' | ');
  });
  for (const line of lines.sort()) console.log(line);
  console.log(
    `${new Set(links.map((link) => link.workMbid)).size} works undecided, on ${new Set(links.map((link) => link.spotifyTrackId)).size} tracks.`,
  );
  return 0;
});
