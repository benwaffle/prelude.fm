// The bulk crawl: finds Spotify albums for the releases our MusicBrainz tables hold, and puts each
// through the match queue the way a liked song's album goes (`enqueueReadAlbum`, then
// `processQueuedAlbum`), so there is one pipeline. It runs as a script, never on Vercel: the queue
// worker there leaves crawl rows alone.
//
// Spotify reads are batched (twenty albums, fifty tracks a request), and an album read here is
// handed to the pass, so the pass doesn't read it again.
//
// Resumable and idempotent: an album we hold or have queued is never read again, and every
// question asked of Spotify is recorded in `spotify_crawl` with its answer, including "none".
import type { Track } from '@spotify/web-api-ts-sdk';
import { sql } from 'drizzle-orm';
import { db } from './db';
import { isSoundtrackAlbum } from './film-scores';
import { jsonList } from './db/chunked';
import { spotifyCrawl } from './db/schema';
import { normalizeIsrc } from './isrc';
import {
  CRAWL_SUBMITTER_PREFIX,
  claimPendingAlbum,
  enqueueReadAlbum,
  processQueuedAlbum,
  type AlbumProcessResult,
} from './match-queue-processor';
import { SPOTIFY_ALBUM_URL_PREFIX } from './musicbrainz-mirror';
import type { MusicBrainzSource } from './musicbrainz-source';
import { withDistinctTracks, type SpotifyAlbumMetadata } from './spotify-app-client';

export type SpotifyCrawlClient = {
  albums(ids: string[]): Promise<(SpotifyAlbumMetadata | null)[]>;
  albumTrackIds(id: string): Promise<string[]>;
  tracks(ids: string[]): Promise<Track[]>;
  searchTracksByIsrc(isrc: string): Promise<Track[]>;
  /** Requests sent so far, for the progress line. */
  requests(): number;
};

export async function spotifyAppCrawlClient(): Promise<SpotifyCrawlClient> {
  const spotify = await import('./spotify-app-client');
  return {
    albums: spotify.getSpotifyAlbumsByIds,
    albumTrackIds: spotify.getSpotifyAlbumTrackIds,
    tracks: spotify.getSpotifyTracksByIds,
    searchTracksByIsrc: spotify.searchSpotifyTracksByIsrc,
    requests: spotify.spotifyRequestsSent,
  };
}

const MAX_ATTEMPTS = 5;
/** Albums in flight at once: a pass is mostly waiting on the database. */
const CONCURRENCY = 8;

/** Drizzle's own message is the whole statement; the database's reason is its cause. */
function rootMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.cause ? rootMessage(error.cause) : error.message;
}

async function inParallel<T>(items: T[], run: (item: T) => Promise<unknown>) {
  const queue = [...items];
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
    }),
  );
}

export type CrawlAlbumsResult = {
  /** Each album asked for that Spotify returned, under the ID Spotify gave it. */
  read: { requested: string; albumId: string }[];
  /** IDs Spotify has no album for. */
  missing: string[];
  /** Soundtrack albums, which the app leaves out: not read further. */
  soundtracks: string[];
  processed: AlbumProcessResult[];
  /** Albums whose pass an error cut short; still queued. */
  interrupted: number;
  /** Why nothing in the batch got done: stop the run. */
  stopped: string | null;
  spotifyRequests: number;
  musicbrainzRequests: number;
};

export type CrawlDependencies = {
  client: SpotifyCrawlClient;
  musicBrainzSource: MusicBrainzSource;
};

/** Reads albums from Spotify in batches, queues their tracks, and runs the match pass on each. */
export async function crawlAlbums(
  albumIds: string[],
  submittedBy: string,
  { client, musicBrainzSource }: CrawlDependencies,
): Promise<CrawlAlbumsResult> {
  const before = client.requests();
  const result: CrawlAlbumsResult = {
    read: [],
    missing: [],
    soundtracks: [],
    processed: [],
    interrupted: 0,
    stopped: null,
    spotifyRequests: 0,
    musicbrainzRequests: 0,
  };
  const unique = [...new Set(albumIds)];
  if (unique.length === 0) return result;

  const albums = await client.albums(unique);
  const read: { album: SpotifyAlbumMetadata; trackIds: string[] }[] = [];
  for (const [index, album] of albums.entries()) {
    if (!album) {
      result.missing.push(unique[index]);
      continue;
    }
    if (isSoundtrackAlbum({ spotifyAlbumId: album.id, title: album.name })) {
      result.soundtracks.push(unique[index]);
      continue;
    }
    read.push(withDistinctTracks(album, await client.albumTrackIds(album.id)));
    result.read.push({ requested: unique[index], albumId: album.id });
  }

  // Fifty tracks a request across albums, rather than a request per album.
  const tracks = new Map(
    (await client.tracks(read.flatMap(({ trackIds }) => trackIds))).map((track) => [
      track.id,
      track,
    ]),
  );
  const prefetched = new Map(
    read.map(({ album, trackIds }) => [
      album.id,
      {
        album,
        tracks: trackIds.flatMap((id) => {
          const track = tracks.get(id);
          return track ? [track] : [];
        }),
      },
    ]),
  );

  const owner = `crawl-${crypto.randomUUID()}`;
  await inParallel(read, ({ album, trackIds }) =>
    enqueueReadAlbum(album.id, album, trackIds, submittedBy),
  );
  // A dropped database request or a spent MusicBrainz budget leaves its album queued for `resume`;
  // only a batch that got nothing done stops the run.
  let interruption = '';
  await inParallel(read, async ({ album }) => {
    try {
      const claim = await claimPendingAlbum(album.id, owner, MAX_ATTEMPTS);
      if (!claim) return;
      const processed = await processQueuedAlbum(album.id, owner, claim.trackIds, {
        musicBrainzSource,
        // An album this batch read is not read again; anything else would be.
        readAlbum: async (id) => {
          const held = prefetched.get(id);
          if (held) return held;
          const spotify = await import('./spotify-app-client');
          return spotify.getSpotifyAlbumTracks(id);
        },
      });
      result.musicbrainzRequests += processed.musicbrainz?.requests ?? 0;
      const retryable = processed.errors.find((error) => error.retryable);
      if (retryable) throw new Error(retryable.message);
      result.processed.push(processed);
    } catch (error) {
      result.interrupted++;
      interruption = rootMessage(error);
    }
  });
  if (result.interrupted > 0 && result.processed.length === 0) result.stopped = interruption;

  result.spotifyRequests = client.requests() - before;
  return result;
}

/** One batch from a walk: the albums to read, and how to record what reading them found. */
export type CrawlBatch = {
  /** How many of the walk's subjects (links, releases, search pages) this batch consumed. */
  subjects: number;
  albumIds: string[];
  /** Spotify requests the walk itself spent finding these albums (searches). */
  spotifyRequests: number;
  /** Records the batch once its albums are queued, so a crash before then repeats the batch. */
  settle(result: CrawlAlbumsResult): Promise<void>;
};

// A source of Spotify albums to crawl. The ones below walk what MusicBrainz knows; a label or
// composer search walk (`label:"BIS"`, `artist:"Sibelius"`, paged through Spotify search and
// recorded in `spotify_crawl` under a kind of its own) would implement the same interface and run
// through `runCrawl` unchanged.
export interface CrawlWalk {
  readonly name: string;
  /** `submitted_by` on the queue rows it adds; starts with `crawl:`. */
  readonly submittedBy: string;
  /** Null when the walk has nothing left. */
  next(limit: number): Promise<CrawlBatch | null>;
}

const SPOTIFY_ALBUM_URL_END = `${SPOTIFY_ALBUM_URL_PREFIX.slice(0, -1)}0`;
const SPOTIFY_ALBUM_ID = /^https:\/\/open\.spotify\.com\/album\/([A-Za-z0-9]{22})$/;
const PAGE = 500;

/** Of these Spotify albums, the ones we hold or have queued already. */
async function heldOrQueued(albumIds: string[]): Promise<Set<string>> {
  if (albumIds.length === 0) return new Set();
  const rows = await db.all<{ id: string }>(sql`
    select spotify_id as id from spotify_album where spotify_id in (${jsonList(albumIds)})
    union
    select spotify_album_id from match_queue where spotify_album_id in (${jsonList(albumIds)})`);
  return new Set(rows.map((row) => row.id));
}

async function crawled(kind: 'mb_link' | 'isrc_search', subjects: string[]): Promise<Set<string>> {
  if (subjects.length === 0) return new Set();
  const rows = await db.all<{ subject: string }>(sql`
    select subject from spotify_crawl where kind = ${kind} and subject in (${jsonList(subjects)})`);
  return new Set(rows.map((row) => row.subject));
}

async function recordCrawl(rows: (typeof spotifyCrawl.$inferInsert)[]) {
  if (rows.length === 0) return;
  await db
    .insert(spotifyCrawl)
    .values(rows)
    .onConflictDoUpdate({
      target: [spotifyCrawl.kind, spotifyCrawl.subject],
      set: {
        isrcs: sql`excluded.isrcs`,
        albumIds: sql`excluded.album_ids`,
        outcome: sql`excluded.outcome`,
        requests: sql`excluded.requests`,
        checkedAt: sql`excluded.checked_at`,
      },
    });
}

/** What to record for the albums read by following a link. */
function linkRows(result: CrawlAlbumsResult, linked: Set<string>) {
  const row = (
    subject: string,
    albumIds: string[],
    outcome: 'queued' | 'not_found' | 'soundtrack',
  ) => ({
    kind: 'mb_link' as const,
    subject,
    albumIds,
    outcome,
    requests: 0,
    checkedAt: new Date(),
  });
  return [
    ...result.read.map(({ requested, albumId }) => row(requested, [albumId], 'queued')),
    ...result.missing.map((requested) => row(requested, [], 'not_found')),
    ...result.soundtracks.map((requested) => row(requested, [requested], 'soundtrack')),
  ].filter(({ subject }) => linked.has(subject));
}

/**
 * (a) Spotify albums MusicBrainz links a release to that we don't hold: the cheapest source, since
 * the link also names the release, and twenty albums cost one request.
 */
export function linkedAlbumWalk(): CrawlWalk {
  let cursor = SPOTIFY_ALBUM_URL_PREFIX;
  let done = false;
  return {
    name: 'links',
    submittedBy: `${CRAWL_SUBMITTER_PREFIX}mb-link`,
    async next(limit) {
      const wanted: string[] = [];
      while (!done && wanted.length < limit) {
        const page = await db.all<{ url: string }>(sql`
          select distinct url from mb_release_url
           where url > ${cursor} and url < ${SPOTIFY_ALBUM_URL_END} and ended = 0
           order by url limit ${PAGE}`);
        if (page.length < PAGE) done = true;
        if (page.length === 0) break;

        const ids: string[] = [];
        for (const { url } of page) {
          if (wanted.length + ids.length >= limit) break;
          cursor = url;
          // A link that is not a plain album URL names nothing we can read.
          const id = SPOTIFY_ALBUM_ID.exec(url)?.[1];
          if (id && !ids.includes(id) && !wanted.includes(id)) ids.push(id);
        }
        if (page.length > 0 && cursor !== page[page.length - 1].url) done = false;
        const [held, asked] = await Promise.all([heldOrQueued(ids), crawled('mb_link', ids)]);
        wanted.push(...ids.filter((id) => !held.has(id) && !asked.has(id)));
      }
      if (wanted.length === 0) return null;
      return {
        subjects: wanted.length,
        albumIds: wanted,
        spotifyRequests: 0,
        async settle(result) {
          await recordCrawl(linkRows(result, new Set(wanted)));
        },
      };
    },
  };
}

export type IsrcSearchCandidate = { releaseMbid: string; isrcs: string[]; trackCount: number };

/** The first track's ISRC, and one from the middle in case Spotify files the first elsewhere. */
export function isrcsToSearch(tracks: { isrc: string }[]): string[] {
  const isrcs = [...new Set(tracks.map((track) => normalizeIsrc(track.isrc)).filter(Boolean))];
  if (isrcs.length <= 1) return isrcs;
  return [isrcs[0], isrcs[Math.floor(isrcs.length / 2)]];
}

/** Of these releases, in order, the ones holding ISRCs: the rest have nothing to search by. */
async function withIsrcs(
  releases: { mbid: string; trackCount: number }[],
): Promise<IsrcSearchCandidate[]> {
  if (releases.length === 0) return [];
  const tracks = await db.all<{ releaseMbid: string; isrc: string }>(sql`
    select t.release_mbid as releaseMbid, min(i.isrc) as isrc
      from mb_release_track t join mb_recording_isrc i on i.recording_mbid = t.recording_mbid
     where t.release_mbid in (${jsonList(releases.map((row) => row.mbid))})
     group by t.release_mbid, t.medium, t.position
     order by t.release_mbid, t.medium, t.position`);
  const byRelease = Map.groupBy(tracks, (track) => track.releaseMbid);
  return releases.flatMap(({ mbid, trackCount }) => {
    const isrcs = isrcsToSearch(byRelease.get(mbid) ?? []);
    return isrcs.length > 0 ? [{ releaseMbid: mbid, isrcs, trackCount }] : [];
  });
}

/**
 * Releases holding ISRCs, with no Spotify link and no album of ours matched to them, not yet
 * searched. Keyset-paged by MBID from `after`.
 */
export async function isrcSearchCandidates(
  limit: number,
  after: string,
): Promise<{ candidates: IsrcSearchCandidate[]; cursor: string; done: boolean }> {
  const candidates: IsrcSearchCandidate[] = [];
  let cursor = after;
  for (;;) {
    const page = await db.all<{ mbid: string; trackCount: number }>(sql`
      select r.mbid, (select count(*) from mb_release_track t where t.release_mbid = r.mbid) as trackCount
        from mb_release r
       where r.mbid > ${cursor}
         and not exists (select 1 from mb_release_url u where u.release_mbid = r.mbid
               and u.url > ${SPOTIFY_ALBUM_URL_PREFIX} and u.url < ${SPOTIFY_ALBUM_URL_END}
               and u.ended = 0)
         and not exists (select 1 from spotify_album a where a.mb_release_id = r.mbid)
         and not exists (select 1 from spotify_crawl c
               where c.kind = 'isrc_search' and c.subject = r.mbid)
       order by r.mbid limit ${PAGE}`);
    if (page.length === 0) return { candidates, cursor, done: true };

    for (const candidate of await withIsrcs(page)) {
      candidates.push(candidate);
      cursor = candidate.releaseMbid;
      if (candidates.length >= limit) return { candidates, cursor, done: false };
    }
    cursor = page[page.length - 1].mbid;
    if (page.length < PAGE) return { candidates, cursor, done: true };
  }
}

/** Finds the Spotify album of each release, by its ISRCs. */
async function searchByIsrc(client: SpotifyCrawlClient, releases: IsrcSearchCandidate[]) {
  // An album of ours carrying every ISRC we would search by is this release; no search needed. One
  // ISRC alone may only be a recording the two albums share.
  const allIsrcs = releases.flatMap((candidate) => candidate.isrcs);
  const heldRows = await db.all<{ isrc: string; albumId: string }>(sql`
    select distinct isrc, spotify_album_id as albumId from spotify_track
     where isrc in (${jsonList(allIsrcs)})`);
  const heldAlbums = new Map<string, string[]>();
  for (const row of heldRows) {
    heldAlbums.set(row.isrc, [...(heldAlbums.get(row.isrc) ?? []), row.albumId]);
  }

  const rows: (typeof spotifyCrawl.$inferInsert)[] = [];
  const found = new Set<string>();
  for (const { releaseMbid, isrcs, trackCount } of releases) {
    const held = (heldAlbums.get(isrcs[0]) ?? []).filter((album) =>
      isrcs.every((isrc) => heldAlbums.get(isrc)?.includes(album)),
    );
    if (held.length > 0) {
      rows.push({
        kind: 'isrc_search',
        subject: releaseMbid,
        isrcs,
        albumIds: held.sort(),
        outcome: 'held',
        requests: 0,
      });
      continue;
    }
    const carrying: { id: string; total: number }[][] = [];
    for (const isrc of isrcs) {
      const hits = await client.searchTracksByIsrc(isrc);
      carrying.push(
        hits
          .filter((hit) => normalizeIsrc(hit.external_ids?.isrc) === isrc && hit.album?.id)
          .map((hit) => ({ id: hit.album.id, total: hit.album.total_tracks ?? Infinity })),
      );
    }
    // The recording is on compilations too, about four albums a search. The release's own album
    // carries both ISRCs, or carries the one Spotify has and is about the release's length.
    const distance = (album: { total: number }) => Math.abs(album.total - trackCount);
    const [first, second = []] = carrying;
    const both = first.filter((album) => second.some(({ id }) => id === album.id));
    const candidates =
      both.length > 0
        ? both
        : carrying.flat().filter((album) => distance(album) <= Math.max(1, trackCount / 10));
    candidates.sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id));
    const albums = candidates.slice(0, 1).map((album) => album.id);
    albums.forEach((album) => found.add(album));
    rows.push({
      kind: 'isrc_search',
      subject: releaseMbid,
      isrcs,
      albumIds: albums,
      outcome: albums.length > 0 ? 'found' : 'not_found',
      requests: isrcs.length,
    });
  }
  return { rows, found };
}

/**
 * (b) Releases with ISRCs but no Spotify link: Spotify search `isrc:` names the album. Two
 * requests a release.
 */
export function isrcSearchWalk(client: SpotifyCrawlClient): CrawlWalk {
  let cursor = '';
  let done = false;
  return {
    name: 'isrc',
    submittedBy: `${CRAWL_SUBMITTER_PREFIX}isrc-search`,
    async next(limit) {
      if (done) return null;
      const page = await isrcSearchCandidates(limit, cursor);
      cursor = page.cursor;
      done = page.done;
      if (page.candidates.length === 0) return null;

      const before = client.requests();
      const { rows, found } = await searchByIsrc(client, page.candidates);
      const already = await heldOrQueued([...found]);
      return {
        subjects: page.candidates.length,
        albumIds: [...found].filter((album) => !already.has(album)),
        spotifyRequests: client.requests() - before,
        async settle() {
          const now = new Date();
          await recordCrawl(rows.map((row) => ({ ...row, checkedAt: now })));
        },
      };
    },
  };
}

/** A release to crawl, and the Spotify album MusicBrainz links it to, where it links one. */
export type PlannedRelease = { releaseMbid: string; spotifyAlbumId: string | null };

/** (c) A given list of releases, most wanted first: by their link, or else by ISRC search. */
export function plannedWalk(client: SpotifyCrawlClient, plan: PlannedRelease[]): CrawlWalk {
  let next = 0;
  return {
    name: 'plan',
    submittedBy: `${CRAWL_SUBMITTER_PREFIX}plan`,
    async next(limit) {
      while (next < plan.length) {
        const page = plan.slice(next, next + limit);
        next += page.length;
        const linked = page.flatMap(({ spotifyAlbumId }) => spotifyAlbumId ?? []);
        const unlinked = page.filter((row) => !row.spotifyAlbumId).map((row) => row.releaseMbid);
        const [asked, searchedBefore, counts] = await Promise.all([
          crawled('mb_link', linked),
          crawled('isrc_search', unlinked),
          db.all<{ mbid: string; trackCount: number }>(sql`
            select release_mbid as mbid, count(*) as trackCount from mb_release_track
             where release_mbid in (${jsonList(unlinked)}) group by release_mbid`),
        ]);
        const before = client.requests();
        const { rows, found } = await searchByIsrc(
          client,
          await withIsrcs(counts.filter(({ mbid }) => !searchedBefore.has(mbid))),
        );
        const wanted = [...new Set([...linked.filter((id) => !asked.has(id)), ...found])];
        const held = await heldOrQueued(wanted);
        const albumIds = wanted.filter((id) => !held.has(id));
        if (albumIds.length === 0 && rows.length === 0) continue;
        return {
          subjects: page.length,
          albumIds,
          spotifyRequests: client.requests() - before,
          async settle(result) {
            await recordCrawl([
              ...rows.map((row) => ({ ...row, checkedAt: new Date() })),
              ...linkRows(result, new Set(linked)),
            ]);
          },
        };
      }
      return null;
    },
  };
}

/** Albums a crawl queued but did not finish (a crash, a rate limit): finished first on a rerun. */
export function resumeWalk(): CrawlWalk {
  const seen = new Set<string>();
  return {
    name: 'resume',
    submittedBy: `${CRAWL_SUBMITTER_PREFIX}resume`,
    async next(limit) {
      const rows = await db.all<{ albumId: string }>(sql`
        select distinct spotify_album_id as albumId from match_queue
         where status = 'pending' and spotify_album_id is not null and attempts < ${MAX_ATTEMPTS}
           and substr(submitted_by, 1, ${CRAWL_SUBMITTER_PREFIX.length}) = ${CRAWL_SUBMITTER_PREFIX}
         limit ${limit + seen.size}`);
      // One try per run: an album still pending afterwards waits for the next run.
      const albumIds = rows.map((row) => row.albumId).filter((id) => !seen.has(id));
      if (albumIds.length === 0) return null;
      const batch = albumIds.slice(0, limit);
      batch.forEach((id) => seen.add(id));
      return {
        subjects: batch.length,
        albumIds: batch,
        spotifyRequests: 0,
        settle: async () => {},
      };
    },
  };
}

export type CrawlProgress = {
  walk: string;
  subjects: number;
  albumsRead: number;
  albumsMissing: number;
  tracksMatched: number;
  tracksUnresolved: number;
  tracksNotClassical: number;
  tracksFailed: number;
  albumsInterrupted: number;
  spotifyRequests: number;
  musicbrainzRequests: number;
  elapsedMs: number;
  stopped: string | null;
};

/** Runs a walk until it is done, `limit` subjects are consumed, or a batch says stop. */
export async function runCrawl(
  walk: CrawlWalk,
  options: CrawlDependencies & {
    limit: number;
    batchSize: number;
    onBatch?: (progress: CrawlProgress) => void;
    /** Checked over the albums processed since the last check; a broken invariant stops the run. */
    checkInvariants?: (albumIds: string[]) => Promise<string | null>;
    invariantEvery?: number;
  },
): Promise<CrawlProgress> {
  const started = Date.now();
  const progress: CrawlProgress = {
    walk: walk.name,
    subjects: 0,
    albumsRead: 0,
    albumsMissing: 0,
    tracksMatched: 0,
    tracksUnresolved: 0,
    tracksNotClassical: 0,
    tracksFailed: 0,
    albumsInterrupted: 0,
    spotifyRequests: 0,
    musicbrainzRequests: 0,
    elapsedMs: 0,
    stopped: null,
  };

  let batches = 0;
  let unchecked: string[] = [];
  const check = async () => {
    if (!options.checkInvariants || unchecked.length === 0) return null;
    const albums = unchecked;
    unchecked = [];
    return options.checkInvariants(albums);
  };
  while (progress.subjects < options.limit) {
    let batch: CrawlBatch | null;
    let result: CrawlAlbumsResult;
    try {
      batch = await walk.next(Math.min(options.batchSize, options.limit - progress.subjects));
      if (!batch) break;
      result = await crawlAlbums(batch.albumIds, walk.submittedBy, options);
      await batch.settle(result);
    } catch (error) {
      // Spotify refusing for longer than a polite wait, or the database dropping out: nothing of
      // this batch was recorded, so a rerun repeats it.
      progress.stopped = rootMessage(error);
      break;
    }

    progress.subjects += batch.subjects;
    progress.albumsRead += result.read.length;
    progress.albumsMissing += result.missing.length;
    progress.albumsInterrupted += result.interrupted;
    for (const album of result.processed) {
      unchecked.push(album.albumId);
      progress.tracksMatched += album.matched;
      progress.tracksUnresolved += album.unresolved;
      progress.tracksNotClassical += album.notClassical;
      progress.tracksFailed += album.failed;
    }
    progress.spotifyRequests += batch.spotifyRequests + result.spotifyRequests;
    progress.musicbrainzRequests += result.musicbrainzRequests;
    progress.elapsedMs = Date.now() - started;
    progress.stopped = result.stopped;
    options.onBatch?.({ ...progress });
    if (result.stopped) break;

    batches++;
    if (batches % (options.invariantEvery ?? 10) === 0) {
      const broken = await check();
      if (broken) {
        progress.stopped = broken;
        break;
      }
    }
  }
  progress.stopped ??= await check();
  progress.elapsedMs = Date.now() - started;
  return progress;
}
