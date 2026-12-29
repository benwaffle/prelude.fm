import { gunzipSync, gzipSync } from 'node:zlib';
import { and, asc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { db } from './db';
import { jsonList } from './db/chunked';
import { heldWorkLinks, type HeldWorkLink } from './db/held-work-links';
import {
  catalogComposer,
  mbArtist,
  mbWorkVersion,
  spotifyArtist,
  trackClassification,
} from './db/schema';
import { readWorkCatalogue, readWorkNeighbourhood } from './db/work-tree-sql';
import { filmScoreInputs, type FilmScoreTrackInput } from './film-score-inputs';
import { FILM_COMPOSERS, filmScoreReason } from './film-scores';
import { catalogueLines, type LineReference } from './catalogue-lines';
import type { CatalogComposer, CatalogLine, CatalogWork } from './library-types';
import { versionNote } from './musicbrainz-arrangements';
import { classicalEvidenceFor } from './musicbrainz-classical-evidence';
import { classifyTracks } from './musicbrainz-track-classification';
import { shapeHeldCatalogue, type HeldRelation } from './musicbrainz-catalogue-shape';
import { indexWorks, resolveDisplayWork } from './musicbrainz-display-work';
import { eraFor, lifespan, portraitOf, shortName, surname } from './prelude';

// The links whose tracks the library would show, so a count matches the recordings listed. Film
// scores go link by link: a Chopin nocturne on a soundtrack album still counts for its other
// albums. A track we have no row for can't be played, or placed.
export async function classicalLinks(
  links: HeldWorkLink[],
  inputOf: (spotifyTrackId: string) => FilmScoreTrackInput,
  workByMbid: Parameters<typeof filmScoreReason>[1],
  catalogued: Set<string>,
): Promise<{ relations: HeldRelation[]; heldBackWorks: Set<string> }> {
  const placed = links.flatMap((link) => {
    const { occurrence, ...input } = inputOf(link.spotifyTrackId);
    return occurrence ? [{ ...link, occurrence, input }] : [];
  });
  const unsettled = await classifiedOtherwise(placed.map((link) => link.spotifyTrackId));
  // The full rule reads several tables per track, so only the doubtful few go through it: all of
  // Bach is settled by its BWV numbers.
  for (const { spotifyTrackId, workMbid } of placed) {
    if (classicalEvidenceFor([workMbid], workByMbid, catalogued).state !== 'classical') {
      unsettled.add(spotifyTrackId);
    }
  }
  const notClassical = new Set(
    (await classifyTracks([...unsettled], { preferStored: true }))
      .filter((track) => track.state !== 'classical')
      .map((track) => track.spotifyTrackId),
  );

  const relations: HeldRelation[] = [];
  const heldBackWorks = new Set<string>();
  for (const { spotifyTrackId, recordingMbid, workMbid, occurrence, input } of placed) {
    if (
      notClassical.has(spotifyTrackId) ||
      filmScoreReason({ workMbids: [workMbid], ...input }, workByMbid, catalogued)
    ) {
      heldBackWorks.add(workMbid);
    } else {
      relations.push({ recordingMbid, workMbid, occurrence });
    }
  }
  return { relations, heldBackWorks };
}

/** Of these, the tracks whose stored classification is anything but classical. */
async function classifiedOtherwise(spotifyTrackIds: string[]): Promise<Set<string>> {
  if (spotifyTrackIds.length === 0) return new Set();
  const rows = await db
    .select({ spotifyTrackId: trackClassification.spotifyTrackId })
    .from(trackClassification)
    .where(
      sql`${trackClassification.spotifyTrackId} in (${jsonList(spotifyTrackIds)}) and +${trackClassification.state} <> 'classical'`,
    );
  return new Set(rows.map((row) => row.spotifyTrackId));
}

export type ComposerCatalogue = {
  works: CatalogWork[];
  /** The same works, one line per catalogue number. */
  lines: CatalogLine[];
  /** Works with a playable recording. */
  playable: number;
  /** Performances across them. */
  recordings: number;
  /** About how many rows the reads returned, which is what the refresh budgets by. */
  rowsRead: number;
};

// The composer's whole catalogue, playable or not, at the library's level (parts stay under their
// work). The trees are walked once and their ids handed to the other reads: walking them again
// inside each read took Turso out of memory on `[traditional]`'s 15k works. It reads in proportion
// to what we hold of this composer (all of Bach is ~130k recording links), never the whole library.
export async function readComposerCatalogue(composerMbid: string): Promise<ComposerCatalogue> {
  const seeds = sql`select mbid from mb_work where composer_mbid = ${composerMbid} union all select id from own_work where composer_mbid = ${composerMbid} and +mb_work_mbid is null`;
  const works = await readWorkNeighbourhood(seeds, db, { wholeTrees: true });
  const ids = jsonList(works.map((work) => work.mbid));
  const [references, versions, recorded, { links, filmScoreInputOf }] = await Promise.all([
    readWorkCatalogue(ids),
    db
      .select({ workMbid: mbWorkVersion.workMbid, note: mbWorkVersion.note })
      .from(mbWorkVersion)
      .where(sql`${mbWorkVersion.workMbid} in (${ids}) and ${mbWorkVersion.note} is not null`),
    // One row per recorded work, not per recording of it.
    db.all<{ workMbid: string }>(
      sql`select value as workMbid from (${ids}) where exists (select 1 from mb_recording_work rw where rw.work_mbid = value)`,
    ),
    heldWorkLinks({ works: sql`(${ids})` }).then(async (links) => ({
      links,
      filmScoreInputOf: await filmScoreInputs(links.map((link) => link.spotifyTrackId)),
    })),
  ]);
  const index = indexWorks(works, references);
  const catalogued = new Set(references.map((reference) => reference.workMbid));
  const { relations, heldBackWorks } = await classicalLinks(
    links,
    filmScoreInputOf,
    index.workById,
    catalogued,
  );
  const recordingCounts = new Map(
    shapeHeldCatalogue(relations, works, references).map((work) => [
      work.mbid,
      work.recordingCount,
    ]),
  );
  const noteOf = new Map(versions.map((row) => [row.workMbid, versionNote(row.note)]));
  const recordedMbids = new Set(recorded.map((row) => row.workMbid));
  const partCounts = new Map<string, number>();
  for (const work of works) {
    if (work.parentMbid)
      partCounts.set(work.parentMbid, (partCounts.get(work.parentMbid) ?? 0) + 1);
  }

  const rows = new Map<string, CatalogWork>();
  const referencesOf = new Map<string, LineReference[]>();
  for (const node of works) {
    const resolved = resolveDisplayWork(node.mbid, index);
    const work = resolved.display;
    if (!work || resolved.composerMbid !== composerMbid) continue;
    const reference = resolved.references[0];
    const row = rows.get(work.mbid) ?? {
      id: work.mbid,
      title: work.title,
      // A nickname is a MusicBrainz alias, which nothing reads yet.
      nickname: null,
      catalog: reference ? `${reference.system} ${reference.number}` : null,
      // MusicBrainz dates a work through a composition relationship we do not cache. Null, not a
      // guess from the release year.
      year: null,
      genre: work.type,
      movementCount: partCounts.get(work.mbid) ?? 0,
      recordingCount: recordingCounts.get(work.mbid) ?? 0,
      availability: recordingCounts.has(work.mbid) ? 'playable' : 'unrecorded',
      traditional: resolved.traditional,
      note: noteOf.get(work.mbid) ?? null,
      inMusicBrainz: work.source === 'musicbrainz',
    };
    if (row.availability !== 'playable' && heldBackWorks.has(node.mbid)) {
      row.availability = 'held_back';
    } else if (row.availability === 'unrecorded' && recordedMbids.has(node.mbid)) {
      row.availability = 'unmatched';
    }
    rows.set(work.mbid, row);
    referencesOf.set(work.mbid, resolved.references);
  }
  const listed = [...rows.values()];
  return {
    works: listed,
    lines: catalogueLines(
      listed.map((work) => ({ work, references: referencesOf.get(work.id) ?? [] })),
    ),
    playable: listed.filter((work) => work.availability === 'playable').length,
    recordings: listed.reduce((sum, work) => sum + work.recordingCount, 0),
    // Film-score inputs read about three rows per held track, the stored classification one.
    rowsRead: works.length * 2 + references.length + recorded.length + links.length * 5,
  };
}

// Raise when the shape of the lines, or the rules that build them, change: a catalogue stored under
// another version is built again rather than shown.
const STORED_VERSION = 5;

type StoredLines = { version: number; lines: CatalogLine[] };

/** The composer's catalogue as last built, or null when there is none to show. */
export async function readStoredCatalogue(
  composerMbid: string,
): Promise<{ composer: CatalogComposer; lines: CatalogLine[]; countedAt: Date } | null> {
  const [composers, [row]] = await Promise.all([
    readCatalogComposers([composerMbid]),
    db
      .select({ catalogue: catalogComposer.catalogue, countedAt: catalogComposer.countedAt })
      .from(catalogComposer)
      .where(eq(catalogComposer.composerMbid, composerMbid)),
  ]);
  const composer = composers.get(composerMbid);
  if (!composer || !row?.catalogue || !row.countedAt) return null;
  const stored: StoredLines = JSON.parse(gunzipSync(row.catalogue).toString());
  if (stored.version !== STORED_VERSION) return null;
  return { composer, lines: stored.lines, countedAt: row.countedAt };
}

export async function recordComposerCounts(
  composerMbid: string,
  catalogue: Pick<ComposerCatalogue, 'works' | 'lines' | 'playable' | 'recordings'>,
  countedAt = new Date(),
): Promise<void> {
  const stored: StoredLines = { version: STORED_VERSION, lines: catalogue.lines };
  const counts = {
    works: catalogue.works.length,
    playableWorks: catalogue.playable,
    recordings: catalogue.recordings,
    countedAt,
    catalogue: gzipSync(JSON.stringify(stored)),
  };
  await db
    .insert(catalogComposer)
    .values({ composerMbid, ...counts })
    .onConflictDoUpdate({ target: catalogComposer.composerMbid, set: counts });
}

// Every composer of a work we hold gets a row, uncounted until the refresh reaches it. The
// composers are read off `mb_work_composer_idx` one distinct value at a time, so this reads about
// one row per composer, not one per work.
export async function discoverCatalogComposers(): Promise<void> {
  await db.run(sql`
    insert or ignore into catalog_composer (composer_mbid)
    with recursive composer(mbid) as (
      select min(composer_mbid) from mb_work
      union all
      select (select min(composer_mbid) from mb_work where composer_mbid > composer.mbid)
        from composer where composer.mbid is not null
    )
    select mbid from composer where mbid is not null
    union
    select composer_mbid from own_work where composer_mbid is not null and +mb_work_mbid is null`);
}

// Recounts the composers counted longest ago (never counted first) until about `budgetRows` rows
// or `timeMs` are spent. Viewing a composer recounts it too, so the cron mostly catches up with
// composers nobody opened since their recordings changed.
export async function refreshCatalogComposers(
  options: {
    budgetRows?: number;
    timeMs?: number;
    batch?: number;
    concurrency?: number;
    /** Only these composers. */
    composerMbids?: string[];
  } = {},
): Promise<{ counted: number; rowsRead: number; uncounted: number }> {
  const budgetRows = options.budgetRows ?? Number.POSITIVE_INFINITY;
  const deadline = Date.now() + (options.timeMs ?? Number.POSITIVE_INFINITY);
  const batch = options.batch ?? 200;
  const concurrency = options.concurrency ?? 4;
  await discoverCatalogComposers();

  let counted = 0;
  let rowsRead = 0;
  const startedAt = new Date();
  const wanted = options.composerMbids
    ? sql`${catalogComposer.composerMbid} in (${jsonList(options.composerMbids)})`
    : undefined;
  while (rowsRead < budgetRows && Date.now() < deadline) {
    const due = await db
      .select({ composerMbid: catalogComposer.composerMbid })
      .from(catalogComposer)
      .where(
        and(
          wanted,
          sql`(${catalogComposer.countedAt} is null or ${catalogComposer.countedAt} < ${startedAt.getTime()})`,
        ),
      )
      .orderBy(asc(catalogComposer.countedAt))
      .limit(batch);
    if (due.length === 0) break;
    for (let start = 0; start < due.length; start += concurrency) {
      if (rowsRead >= budgetRows || Date.now() >= deadline) break;
      const results = await Promise.allSettled(
        due.slice(start, start + concurrency).map(async ({ composerMbid }) => {
          const catalogue = await readComposerCatalogue(composerMbid);
          await recordComposerCounts(composerMbid, catalogue);
          rowsRead += catalogue.rowsRead;
          counted++;
        }),
      );
      // Turso drops the odd request with a 502. A composer that failed keeps its old count time, so
      // the next batch takes it again; only a whole group failing ends the run.
      const failed = results.filter((result) => result.status === 'rejected');
      if (failed.length === results.length) throw failed[0].reason;
    }
  }
  const [left] = await db
    .select({ n: sql<number>`count(*)` })
    .from(catalogComposer)
    .where(isNull(catalogComposer.countedAt));
  return { counted, rowsRead, uncounted: left?.n ?? 0 };
}

export type CatalogComposerList = {
  /** Composers with a playable work, as last counted. */
  composers: CatalogComposer[];
  /** Counted, with works in the index but nothing playable: not listed, found by search. */
  withNothingPlayable: number;
  /** Not counted yet, so not listed either. */
  uncounted: number;
  /** When the stalest listed count was taken. */
  countedSince: number | null;
};

function composerOf(
  artist: typeof mbArtist.$inferSelect,
  images: { url: string; width: number; height: number }[] | null,
  counts: { playable: number | null; recordings: number | null },
): CatalogComposer {
  return {
    id: artist.mbid,
    name: artist.name,
    short: shortName(artist.name),
    sort: artist.sortName ?? surname(artist.name),
    era: eraFor(artist.beginYear),
    born: artist.beginYear,
    died: artist.endYear,
    years: lifespan(artist.beginYear, artist.endYear),
    image: portraitOf(images),
    workCount: counts.playable,
    recordingCount: counts.recordings,
  };
}

const FILM_COMPOSER_MBIDS = FILM_COMPOSERS.map((composer) => composer.mbid);

// Film composers aside. Reads one row per listed composer, plus one pass over `catalog_composer`
// (one row per composer) for the counts of those not listed.
export async function readCatalogComposerList(): Promise<CatalogComposerList> {
  const [listed, [summary]] = await Promise.all([
    db
      .select({
        artist: mbArtist,
        images: spotifyArtist.images,
        playable: catalogComposer.playableWorks,
        recordings: catalogComposer.recordings,
        countedAt: catalogComposer.countedAt,
      })
      .from(catalogComposer)
      .innerJoin(mbArtist, eq(mbArtist.mbid, catalogComposer.composerMbid))
      .leftJoin(spotifyArtist, eq(spotifyArtist.spotifyId, mbArtist.spotifyArtistId))
      .where(
        sql`${catalogComposer.playableWorks} > 0 and ${notInArray(catalogComposer.composerMbid, FILM_COMPOSER_MBIDS)}`,
      ),
    db
      .select({
        withNothingPlayable: sql<number>`count(case when ${catalogComposer.playableWorks} = 0 then 1 end)`,
        uncounted: sql<number>`count(case when ${catalogComposer.countedAt} is null then 1 end)`,
      })
      .from(catalogComposer)
      .where(notInArray(catalogComposer.composerMbid, FILM_COMPOSER_MBIDS)),
  ]);
  const countedSince = listed.reduce<number | null>(
    (oldest, row) =>
      row.countedAt && (!oldest || row.countedAt.getTime() < oldest)
        ? row.countedAt.getTime()
        : oldest,
    null,
  );
  return {
    composers: listed
      .map((row) =>
        composerOf(row.artist, row.images, { playable: row.playable, recordings: row.recordings }),
      )
      .sort((left, right) => left.sort.localeCompare(right.sort, 'en')),
    withNothingPlayable: summary?.withNothingPlayable ?? 0,
    uncounted: summary?.uncounted ?? 0,
    countedSince,
  };
}

/** The composers' artist rows, with their stored counts (null for one not counted yet). */
export async function readCatalogComposers(mbids: string[]): Promise<Map<string, CatalogComposer>> {
  if (mbids.length === 0) return new Map();
  const rows = await db
    .select({
      artist: mbArtist,
      images: spotifyArtist.images,
      playable: catalogComposer.playableWorks,
      recordings: catalogComposer.recordings,
      countedAt: catalogComposer.countedAt,
    })
    .from(mbArtist)
    .leftJoin(spotifyArtist, eq(spotifyArtist.spotifyId, mbArtist.spotifyArtistId))
    .leftJoin(catalogComposer, eq(catalogComposer.composerMbid, mbArtist.mbid))
    .where(inArray(mbArtist.mbid, mbids));
  return new Map(
    rows.map((row) => [
      row.artist.mbid,
      composerOf(
        row.artist,
        row.images,
        row.countedAt
          ? { playable: row.playable, recordings: row.recordings }
          : { playable: null, recordings: null },
      ),
    ]),
  );
}
