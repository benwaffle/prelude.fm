import { eq, sql } from 'drizzle-orm';
import { db } from './db';
import { jsonList } from './db/chunked';
import { heldWorkLinks } from './db/held-work-links';
import { mbWorkVersion } from './db/schema';
import { lineageOf, readWorkNeighbourhood, subtreeOf } from './db/work-tree-sql';
import type { ArrangementRecording } from './library-types';
import { indexWorks, resolveDisplayWork } from './musicbrainz-display-work';
import { readLibraryCards } from './musicbrainz-library-cards';
import { recordingRowOf } from './musicbrainz-library-view';
import { readWorkLineage } from './musicbrainz-work-queries';

// MusicBrainz files an arrangement as a work of its own, linked to the one it was made from, whole
// or movement by movement. A reader of BWV 1007 wants all of it, so its page lists these too.

/** The note in a reader's words; editors keep one work for arrangements nobody has identified. */
export function versionNote(note: string | null): string | null {
  return note && /^catch.?all/i.test(note) ? 'unspecified arrangement' : note;
}

/** Playable recordings of the work's arrangements; asked of an arrangement, its original's too. */
export async function readArrangementRecordings(workMbid: string): Promise<ArrangementRecording[]> {
  const original = await originalWorkOf(workMbid);
  const whole = original ?? workMbid;
  const arranged = sql`select work_mbid from mb_work_version where original_mbid in ${subtreeOf(jsonList([whole]))}`;
  const seeds = original ? sql`${arranged} union select ${original}` : arranged;
  const [links, ids, { composerMbid }] = await Promise.all([
    heldWorkLinks({ works: subtreeOf(seeds) }),
    db.all<{ mbid: string }>(
      sql`select mbid from ${subtreeOf(seeds)} union select mbid from ${lineageOf(seeds)}`,
    ),
    readWorkLineage(whole),
  ]);
  if (links.length === 0) return [];

  const family = new Set(ids.map((row) => row.mbid));
  const { works } = await readLibraryCards(
    links.map((link) => link.spotifyTrackId),
    new Set(),
  );
  // Another composer's reworking (Richter's Four Seasons) is a piece of its own.
  const cards = works.flatMap((card) =>
    card.workId &&
    card.workId !== workMbid &&
    family.has(card.workId) &&
    card.composerId === composerMbid
      ? [{ card, workId: card.workId }]
      : [],
  );
  const notes = new Map(
    (
      await db
        .select()
        .from(mbWorkVersion)
        .where(sql`${mbWorkVersion.workMbid} in (${jsonList(cards.map(({ workId }) => workId))})`)
    ).map((row) => [row.workMbid, versionNote(row.note)]),
  );
  return cards
    .map(({ card, workId }) => ({
      ...recordingRowOf(card),
      workId,
      version: workId === original ? 'the original' : (notes.get(workId) ?? card.title),
    }))
    .sort(
      (left, right) =>
        Number(right.workId === original) - Number(left.workId === original) ||
        (left.version ?? '').localeCompare(right.version ?? '', 'en'),
    );
}

/** At the library's level: an arrangement of one movement leads to the whole suite. */
async function originalWorkOf(workMbid: string): Promise<string | null> {
  const [row] = await db
    .select({ originalMbid: mbWorkVersion.originalMbid })
    .from(mbWorkVersion)
    .where(eq(mbWorkVersion.workMbid, workMbid));
  if (!row?.originalMbid) return null;
  const works = await readWorkNeighbourhood([row.originalMbid]);
  return (
    resolveDisplayWork(row.originalMbid, indexWorks(works, [])).display?.mbid ?? row.originalMbid
  );
}
