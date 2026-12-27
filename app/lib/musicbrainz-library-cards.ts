import { projectMusicBrainzLibrary } from './musicbrainz-library';
import { loadMusicBrainzLibraryFacts } from './musicbrainz-library-read';
import {
  keepLikedHoldings,
  musicBrainzLibraryView,
  type MusicBrainzLibrary,
} from './musicbrainz-library-view';
import { findAlbumMateTrackIds } from './musicbrainz-work-queries';
import type { LikedTrack } from './liked-library';

export async function readLibraryCards(
  spotifyTrackIds: string[],
  likedTrackIds: Set<string>,
  addedAtByTrackId?: Map<string, string>,
): Promise<MusicBrainzLibrary> {
  return musicBrainzLibraryView(
    projectMusicBrainzLibrary(await loadMusicBrainzLibraryFacts(spotifyTrackIds)),
    likedTrackIds,
    addedAtByTrackId,
  );
}

/** The cards a reader's liked tracks are on, and the liked tracks no card holds. */
export async function getMusicBrainzLibrary(tracks: LikedTrack[]): Promise<MusicBrainzLibrary> {
  const liked = new Set(tracks.map((track) => track.id));
  const addedAt = new Map(tracks.map((track) => [track.id, track.addedAt]));
  // Read the whole album behind each liked track, so unhearted movements are still on the card.
  return keepLikedHoldings(
    await readLibraryCards(await findAlbumMateTrackIds([...liked]), liked, addedAt),
    liked,
  );
}
