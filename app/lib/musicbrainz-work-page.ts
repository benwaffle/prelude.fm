import type { WorkDetail, WorkSummary } from './library-types';
import { readLibraryCards } from './musicbrainz-library-cards';
import { playedMovementCount, recordingRowOf } from './musicbrainz-library-view';
import {
  findProviderTracksForComposer,
  findProviderTracksForWork,
  readWorkLineage,
  withUnlinkedAlbumMates,
} from './musicbrainz-work-queries';

// Narrowed to what the provider can play: a recording Spotify lacks is not one this reader can
// offer.
export async function getMusicBrainzWorkDetail(
  workMbid: string,
  recordingMbid: string | null,
): Promise<WorkDetail | null> {
  const [forThisWork, { imslpUrl }] = await Promise.all([
    findProviderTracksForWork(workMbid).then(async (trackIds) =>
      trackIds.length === 0
        ? []
        : (
            await readLibraryCards(await withUnlinkedAlbumMates(trackIds, workMbid), new Set())
          ).works.filter((card) => card.workId === workMbid),
    ),
    readWorkLineage(workMbid),
  ]);
  if (forThisWork.length === 0) return null;

  // The recording asked for, or the fullest holding of the work: a choice between things we
  // actually have.
  const chosen =
    forThisWork.find((card) => card.recordingId === recordingMbid) ??
    [...forThisWork].sort(
      (left, right) => playedMovementCount(right) - playedMovementCount(left),
    )[0];

  return {
    work: chosen,
    others: forThisWork.filter((card) => card.id !== chosen.id).map(recordingRowOf),
    imslpUrl,
  };
}

/** Read apart from the work itself: a prolific composer's works take far longer. */
export async function getMoreByComposer(workMbid: string): Promise<WorkSummary[]> {
  const { composerMbid } = await readWorkLineage(workMbid);
  return composerMbid ? worksByComposer(composerMbid, workMbid) : [];
}

async function worksByComposer(
  composerMbid: string,
  excludeWorkMbid: string,
): Promise<WorkSummary[]> {
  const trackIds = await findProviderTracksForComposer(composerMbid, excludeWorkMbid);
  if (trackIds.length === 0) return [];
  const { works } = await readLibraryCards(trackIds, new Set());
  // The fullest holding of each work, so the list is one row per work.
  const fullest = new Map<string, (typeof works)[number]>();
  const tracksByWork = new Map<string, Set<string>>();
  for (const card of works) {
    // A medley's track is on a card for each piece it quotes, whoever wrote it.
    if (!card.workId || card.workId === excludeWorkMbid || card.composerId !== composerMbid)
      continue;
    const tracks = tracksByWork.get(card.workId) ?? new Set<string>();
    for (const movement of card.movements) if (movement.trackId) tracks.add(movement.trackId);
    tracksByWork.set(card.workId, tracks);
    const held = fullest.get(card.workId);
    if (!held || playedMovementCount(card) > playedMovementCount(held)) {
      fullest.set(card.workId, card);
    }
  }
  return Array.from(fullest.values()).map((card) => ({
    workId: card.workId!,
    recordingId: card.recordingId ?? card.id,
    title: card.title,
    nickname: card.nickname,
    catalog: card.catalog,
    year: card.year,
    cover: card.cover,
    album: card.album,
    performer: card.performer,
    ensemble: card.ensemble,
    movementCount: playedMovementCount(card),
    partCount: card.movements.length,
    unmatched: false,
    movements: card.movements.map((movement) => ({
      roman: movement.roman,
      name: movement.name,
      unnamed: movement.unnamed,
      duration: movement.duration,
      missing: movement.missing,
    })),
    trackIds: Array.from(tracksByWork.get(card.workId!) ?? []),
  }));
}
