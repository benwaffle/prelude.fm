import { and, eq, getTableColumns, inArray, lt, notExists, sql } from 'drizzle-orm';
import { db, type DatabaseExecutor } from './db';
import { forChunks } from './db/chunked';
import { packed } from './db/packed';
import {
  mbArtist,
  mbRecording,
  mbRecordingCredit,
  mbRecordingIsrc,
  mbRelease,
  mbReleaseTrack,
  mbReleaseUrl,
  spotifyAlbum,
  spotifyArtist,
  spotifyTrack,
  trackArtists,
  trackRecording,
} from './db/schema';
import { readWorkCatalogue, readWorkNeighbourhood } from './db/work-tree-sql';
import type {
  MbArtistFact,
  MbRecordingCreditFact,
  MbRecordingFact,
  MbRecordingWorkFact,
  MbReleaseFact,
  MbReleaseTrackFact,
  MbWorkCatalogueFact,
  MbWorkFact,
  MusicBrainzLibraryFacts,
  OwnWorkLinkFact,
  ProviderAlbumFact,
  ProviderTrackFact,
  ReleaseResolution,
  TrackAnchorFact,
} from './musicbrainz-library-facts';
import {
  catalogedComposerMbids,
  readClassificationInputs,
} from './musicbrainz-track-classification';
import { portraitOf } from './prelude';

// Reads only provider tables, `track_recording` and `mb_*`: the projection can't show what this
// doesn't fetch, which is how the authority boundary is enforced.

/** Nobody who died before this performs on a recording. */
const FIRST_RECORDINGS = 1900;

const FREE_STREAMING_RELATIONSHIP_TYPE_ID = '08445ccf-7b99-4438-9f9a-fb9ac18099ee';

function isSpotifyFreeStreamingRelation(relation: {
  url: string;
  relationshipTypeId: string;
  ended: boolean;
}): boolean {
  if (relation.ended || relation.relationshipTypeId !== FREE_STREAMING_RELATIONSHIP_TYPE_ID) {
    return false;
  }
  try {
    return new URL(relation.url).hostname.toLowerCase() === 'open.spotify.com';
  } catch {
    return false;
  }
}

function releaseResolutionOf(album: {
  mbReleaseId: string | null;
  mbReleaseCandidates: number | null;
  mbCheckedAt: Date | null;
}): ReleaseResolution {
  if (album.mbReleaseId) return { state: 'matched', releaseMbid: album.mbReleaseId };
  if (!album.mbCheckedAt) return { state: 'not_checked' };
  // We know how many releases carry the barcode but not which; say "several" rather than inventing
  // MBIDs.
  if ((album.mbReleaseCandidates ?? 0) > 1) return { state: 'ambiguous', candidateMbids: [] };
  return { state: 'missing' };
}

export async function loadMusicBrainzLibraryFacts(
  spotifyTrackIds: string[],
  database: DatabaseExecutor = db,
): Promise<MusicBrainzLibraryFacts> {
  const requestedTrackIds = Array.from(new Set(spotifyTrackIds));
  if (requestedTrackIds.length === 0) return emptyFacts([]);

  // Only the requested tracks' anchors. Other issues of the same performance on albums the caller
  // didn't ask about are never shown, and once the crawl holds every compilation a recording is on
  // they would multiply the read.
  const [anchorRows, { links, workMbids, classify }] = await Promise.all([
    forChunks(requestedTrackIds, (chunk) =>
      packed(
        database.select().from(trackRecording).where(inArray(trackRecording.spotifyTrackId, chunk)),
        database,
      ),
    ),
    readClassificationInputs(requestedTrackIds, { preferStored: true }, database),
  ]);
  const recordingMbids = new Set(anchorRows.map((anchor) => anchor.recordingMbid));
  const anchorByTrackId = new Map(anchorRows.map((anchor) => [anchor.spotifyTrackId, anchor]));

  // The precedence is `heldWorkLinks`'s.
  const recordingWorks = new Map<string, MbRecordingWorkFact>();
  const ownWorkLinks = new Map<string, OwnWorkLinkFact>();
  for (const link of links) {
    if (link.linkedBy === 'musicbrainz') {
      recordingWorks.set(`${link.recordingMbid} ${link.workMbid}`, {
        recordingMbid: link.recordingMbid!,
        workMbid: link.workMbid,
      });
    } else if (link.recordingMbid === null) {
      ownWorkLinks.set(`track:${link.spotifyTrackId}`, {
        subject: 'track',
        spotifyTrackId: link.spotifyTrackId,
        workMbid: link.workMbid,
        confidence: link.confidence ?? 'high',
      });
    } else {
      ownWorkLinks.set(link.recordingMbid, {
        subject: 'recording',
        recordingMbid: link.recordingMbid,
        workMbid: link.workMbid,
        confidence: link.confidence ?? 'high',
      });
    }
  }

  // Tracks and their albums in one round trip.
  const [providerTrackRows, providerArtistRows, albumRows, recordingRows, creditRows, workRows] =
    await Promise.all([
      forChunks(requestedTrackIds, (chunk) =>
        packed(
          database.select().from(spotifyTrack).where(inArray(spotifyTrack.spotifyId, chunk)),
          database,
        ),
      ),
      forChunks(requestedTrackIds, (chunk) =>
        packed(
          database
            .select({
              spotifyTrackId: trackArtists.spotifyTrackId,
              spotifyArtistId: trackArtists.spotifyArtistId,
              name: spotifyArtist.name,
            })
            .from(trackArtists)
            .innerJoin(spotifyArtist, eq(spotifyArtist.spotifyId, trackArtists.spotifyArtistId))
            .where(
              and(
                inArray(trackArtists.spotifyTrackId, chunk),
                // Spotify also credits whoever wrote the original (Liszt, for his transcriptions).
                notExists(
                  database
                    .select({ one: sql`1` })
                    .from(mbArtist)
                    .where(
                      and(
                        eq(mbArtist.spotifyArtistId, trackArtists.spotifyArtistId),
                        lt(mbArtist.endYear, FIRST_RECORDINGS),
                      ),
                    ),
                ),
              ),
            ),
          database,
        ),
      ),
      forChunks(requestedTrackIds, (chunk) =>
        packed(
          database
            .select()
            .from(spotifyAlbum)
            .where(
              inArray(
                spotifyAlbum.spotifyId,
                database
                  .select({ spotifyAlbumId: spotifyTrack.spotifyAlbumId })
                  .from(spotifyTrack)
                  .where(inArray(spotifyTrack.spotifyId, chunk)),
              ),
            ),
          database,
        ),
      ),
      forChunks(recordingMbids, (chunk) =>
        packed(
          database.select().from(mbRecording).where(inArray(mbRecording.mbid, chunk)),
          database,
        ),
      ),
      forChunks(recordingMbids, (chunk) =>
        packed(
          database
            .select()
            .from(mbRecordingCredit)
            .where(inArray(mbRecordingCredit.recordingMbid, chunk)),
          database,
        ),
      ),
      // Every work the tracks may play, including those only the classification looks at.
      readWorkNeighbourhood(workMbids, database, { wholeTrees: true }),
    ]);
  const artistsByTrack = new Map<string, NonNullable<ProviderTrackFact['artists']>>();
  for (const { spotifyTrackId, ...artist } of providerArtistRows) {
    artistsByTrack.set(spotifyTrackId, [...(artistsByTrack.get(spotifyTrackId) ?? []), artist]);
  }
  const providerAlbumRows = Array.from(
    new Map(albumRows.map((album) => [album.spotifyId, album])).values(),
  );
  const releaseMbids = providerAlbumRows
    .map((album) => album.mbReleaseId)
    .filter((mbid): mbid is string => mbid !== null);
  const composerMbids = workRows
    .map((work) => work.composerMbid)
    .filter((mbid): mbid is string => !!mbid);

  // Only for tracks we could not anchor: an ISRC naming two recordings is a contradiction worth
  // showing.
  const unanchoredIsrcs = providerTrackRows.flatMap((track) =>
    !anchorByTrackId.has(track.spotifyId) && track.isrc ? [track.isrc] : [],
  );

  const [
    releaseRows,
    releaseTrackRows,
    releaseUrlRows,
    catalogueRows,
    artistRows,
    catalogedComposers,
    isrcRecordings,
  ] = await Promise.all([
    forChunks(releaseMbids, (chunk) =>
      packed(database.select().from(mbRelease).where(inArray(mbRelease.mbid, chunk)), database),
    ),
    // Only the places the requested tracks stand at: a whole tracklist is mostly other tracks.
    forChunks(requestedTrackIds, (chunk) =>
      packed(
        database
          .selectDistinct(getTableColumns(mbReleaseTrack))
          .from(spotifyTrack)
          .innerJoin(spotifyAlbum, eq(spotifyAlbum.spotifyId, spotifyTrack.spotifyAlbumId))
          .innerJoin(
            mbReleaseTrack,
            and(
              eq(mbReleaseTrack.releaseMbid, spotifyAlbum.mbReleaseId),
              eq(mbReleaseTrack.medium, spotifyTrack.discNumber),
              eq(mbReleaseTrack.position, spotifyTrack.trackNumber),
            ),
          )
          .where(inArray(spotifyTrack.spotifyId, chunk)),
        database,
      ),
    ),
    forChunks(releaseMbids, (chunk) =>
      packed(
        database.select().from(mbReleaseUrl).where(inArray(mbReleaseUrl.releaseMbid, chunk)),
        database,
      ),
    ),
    readWorkCatalogue(
      workRows.map((work) => work.mbid),
      database,
    ),
    forChunks([...composerMbids, ...creditRows.map((credit) => credit.artistMbid)], (chunk) =>
      packed(
        database
          .select({ artist: mbArtist, images: spotifyArtist.images })
          .from(mbArtist)
          .leftJoin(spotifyArtist, eq(spotifyArtist.spotifyId, mbArtist.spotifyArtistId))
          .where(inArray(mbArtist.mbid, chunk)),
        database,
      ),
    ),
    catalogedComposerMbids(composerMbids, database),
    readIsrcRecordings(unanchoredIsrcs, database),
  ]);
  // Tracks and URLs of a release the cache does not hold describe nothing.
  const cachedReleases = new Set(releaseRows.map((release) => release.mbid));
  const releasesWithSpotifyFreeStreaming = new Set(
    releaseUrlRows
      .filter((relation) => cachedReleases.has(relation.releaseMbid))
      .filter(isSpotifyFreeStreamingRelation)
      .map((relation) => relation.releaseMbid),
  );

  const anchors = providerTrackRows.flatMap((track) =>
    anchorFactOf(track, anchorByTrackId.get(track.spotifyId), isrcRecordings),
  );

  return {
    requestedTrackIds,
    classifications: classify({
      works: workRows,
      // MusicBrainz's own references; ours name no series.
      catalogedWorkMbids: new Set(
        catalogueRows.flatMap((row) => (row.seriesMbid ? [row.workMbid] : [])),
      ),
      catalogedComposers,
    }),
    providerAlbums: providerAlbumRows.map(
      (album): ProviderAlbumFact => ({
        spotifyAlbumId: album.spotifyId,
        title: album.title,
        imageUrl: album.images?.[0]?.url ?? null,
        popularity: album.popularity,
        releaseResolution: releaseResolutionOf(album),
      }),
    ),
    providerTracks: providerTrackRows.map(
      (track): ProviderTrackFact => ({
        spotifyTrackId: track.spotifyId,
        title: track.title,
        spotifyAlbumId: track.spotifyAlbumId,
        discNumber: track.discNumber,
        trackNumber: track.trackNumber,
        durationMs: track.durationMs,
        popularity: track.popularity,
        artists: artistsByTrack.get(track.spotifyId) ?? [],
      }),
    ),
    anchors,
    mbRecordings: recordingRows.map(
      (recording): MbRecordingFact => ({
        mbid: recording.mbid,
        title: recording.title,
        lengthMs: recording.length,
        detail: recording.detail,
      }),
    ),
    mbRecordingWorks: [...recordingWorks.values()],
    mbWorks: workRows.map(
      (row): MbWorkFact => ({
        mbid: row.mbid,
        title: row.title,
        type: row.type,
        parentMbid: row.parentMbid,
        orderingKey: row.orderingKey,
        composerMbid: row.composerMbid,
        traditional: row.traditional,
        detail: row.detail,
      }),
    ),
    mbWorkCatalogues: catalogueRows.map(
      (catalogue): MbWorkCatalogueFact => ({
        workMbid: catalogue.workMbid,
        seriesMbid: catalogue.seriesMbid,
        system: catalogue.system,
        number: catalogue.number,
        normalizedSystem: catalogue.normalizedSystem,
        normalizedNumber: catalogue.normalizedNumber,
      }),
    ),
    mbArtists: artistRows.map(
      ({ artist, images }): MbArtistFact => ({
        mbid: artist.mbid,
        name: artist.name,
        creditedName: artist.creditedName,
        sortName: artist.sortName,
        type: artist.type,
        beginYear: artist.beginYear,
        endYear: artist.endYear,
        portrait: portraitOf(images),
        spotifyArtistId: artist.spotifyArtistId,
      }),
    ),
    mbRecordingCredits: creditRows.map(
      (credit): MbRecordingCreditFact => ({
        recordingMbid: credit.recordingMbid,
        artistMbid: credit.artistMbid,
        role: credit.role,
        // '' is how the table spells "no instrument": the column is part of the key and SQLite
        // allows duplicate nulls.
        instrument: credit.instrument || null,
      }),
    ),
    mbReleases: releaseRows.map(
      (release): MbReleaseFact => ({
        mbid: release.mbid,
        title: release.title,
        date: release.date,
        country: release.country,
        spotifyFreeStreamingUrlState:
          release.urlRelationsFetchedAt === null
            ? 'unknown'
            : releasesWithSpotifyFreeStreaming.has(release.mbid)
              ? 'present'
              : 'missing',
      }),
    ),
    mbReleaseTracks: releaseTrackRows
      .filter((track) => cachedReleases.has(track.releaseMbid))
      .map(
        (track): MbReleaseTrackFact => ({
          releaseMbid: track.releaseMbid,
          medium: track.medium,
          position: track.position,
          recordingMbid: track.recordingMbid,
          title: track.title,
          lengthMs: track.length,
        }),
      ),
    ownWorkLinks: [...ownWorkLinks.values()],
    mbCatalogedComposerMbids: [...catalogedComposers],
  };
}

type AnchorRow = typeof trackRecording.$inferSelect;

function anchorFactOf(
  track: { spotifyId: string; isrc: string | null },
  anchor: AnchorRow | undefined,
  isrcRecordings: Map<string, string[]>,
): TrackAnchorFact[] {
  if (anchor) {
    return [
      {
        spotifyTrackId: anchor.spotifyTrackId,
        state: 'accepted',
        recordingMbid: anchor.recordingMbid,
        matchedBy: anchor.matchedBy,
        isrc: anchor.isrc,
      },
    ];
  }
  const candidates = track.isrc ? (isrcRecordings.get(track.isrc) ?? []) : [];
  if (candidates.length < 2) return [];
  return [
    {
      spotifyTrackId: track.spotifyId,
      state: 'conflicting',
      candidateRecordingMbids: [...candidates].sort(),
      reason: `ISRC ${track.isrc} names ${candidates.length} MusicBrainz recordings`,
    },
  ];
}

async function readIsrcRecordings(
  isrcs: string[],
  database: DatabaseExecutor,
): Promise<Map<string, string[]>> {
  const rows = await forChunks(isrcs, (chunk) =>
    database.select().from(mbRecordingIsrc).where(inArray(mbRecordingIsrc.isrc, chunk)),
  );
  const byIsrc = new Map<string, string[]>();
  for (const row of rows)
    byIsrc.set(row.isrc, [...(byIsrc.get(row.isrc) ?? []), row.recordingMbid]);
  return byIsrc;
}

export async function readTrackAnchors(
  spotifyTrackIds: string[],
  database: DatabaseExecutor = db,
): Promise<TrackAnchorFact[]> {
  const ids = Array.from(new Set(spotifyTrackIds));
  if (ids.length === 0) return [];
  const [tracks, anchorRows] = await Promise.all([
    forChunks(ids, (chunk) =>
      database
        .select({ spotifyId: spotifyTrack.spotifyId, isrc: spotifyTrack.isrc })
        .from(spotifyTrack)
        .where(inArray(spotifyTrack.spotifyId, chunk)),
    ),
    forChunks(ids, (chunk) =>
      database.select().from(trackRecording).where(inArray(trackRecording.spotifyTrackId, chunk)),
    ),
  ]);
  const anchorByTrackId = new Map(anchorRows.map((anchor) => [anchor.spotifyTrackId, anchor]));
  const isrcRecordings = await readIsrcRecordings(
    tracks.flatMap((track) =>
      !anchorByTrackId.has(track.spotifyId) && track.isrc ? [track.isrc] : [],
    ),
    database,
  );
  return tracks.flatMap((track) =>
    anchorFactOf(track, anchorByTrackId.get(track.spotifyId), isrcRecordings),
  );
}

function emptyFacts(requestedTrackIds: string[]): MusicBrainzLibraryFacts {
  return {
    requestedTrackIds,
    classifications: [],
    providerAlbums: [],
    providerTracks: [],
    anchors: [],
    mbRecordings: [],
    mbRecordingWorks: [],
    mbWorks: [],
    mbWorkCatalogues: [],
    mbArtists: [],
    mbRecordingCredits: [],
    mbReleases: [],
    mbReleaseTracks: [],
    ownWorkLinks: [],
    mbCatalogedComposerMbids: [],
  };
}
