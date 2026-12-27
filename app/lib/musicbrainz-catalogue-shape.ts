import {
  indexWorks,
  resolveDisplayWork,
  type DisplayWorkNode,
  type DisplayWorkReference,
} from './musicbrainz-display-work';
import {
  issueOf,
  separatePerformances,
  type PerformanceMember,
  type TrackOccurrence,
} from './musicbrainz-performances';

// Uses `resolveDisplayWork`, as the library does, so a card's catalogue number lands on the same
// work.

export type CatalogueWorkNode = DisplayWorkNode;

export type CatalogueReference = DisplayWorkReference & {
  system: string;
  number: string;
};

export type HeldRelation = {
  recordingMbid: string | null;
  workMbid: string;
  occurrence: TrackOccurrence;
};

export type ShapedCatalogueWork = {
  mbid: string;
  /** Null when the cache does not hold the work, which is a gap to show, not a row to drop. */
  title: string | null;
  type: string | null;
  composerMbid: string | null;
  traditional: boolean;
  reference: CatalogueReference | null;
  /** Performances, as the library's cards count them: a sonata's four movements are one. */
  recordingCount: number;
};

/** A work the cache does not hold stays in the list, untitled. */
export function shapeHeldCatalogue(
  relations: HeldRelation[],
  works: CatalogueWorkNode[],
  references: CatalogueReference[],
): ShapedCatalogueWork[] {
  const index = indexWorks(works, references);
  const shaped = new Map<string, ShapedCatalogueWork>();
  const cardsOf = new Map<string, Map<string, PerformanceMember[]>>();
  for (const { recordingMbid, workMbid, occurrence } of relations) {
    const resolved = resolveDisplayWork(workMbid, index);
    const mbid = resolved.level?.mbid ?? workMbid;
    if (!shaped.has(mbid)) {
      shaped.set(mbid, {
        mbid,
        title: resolved.display?.title ?? null,
        type: resolved.display?.type ?? null,
        composerMbid: resolved.composerMbid,
        traditional: resolved.traditional,
        reference: resolved.references[0] ?? null,
        recordingCount: 0,
      });
      cardsOf.set(mbid, new Map());
    }
    const cards = cardsOf.get(mbid)!;
    const members = cards.get(issueOf(occurrence)) ?? [];
    members.push({
      recording: { recordingMbid: recordingMbid ?? `track:${occurrence.spotifyTrackId}` },
      work: { relatedWorkMbid: workMbid },
      occurrence,
    });
    cards.set(issueOf(occurrence), members);
  }
  for (const [mbid, cards] of cardsOf) {
    shaped.get(mbid)!.recordingCount = separatePerformances(cards, () => index.parentMbids).size;
  }
  return Array.from(shaped.values());
}
