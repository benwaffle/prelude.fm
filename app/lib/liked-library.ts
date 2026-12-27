import type { MusicBrainzGapCode, UnresolvedLibraryTrack } from './musicbrainz-library';
import type { LibraryWork } from './prelude';

export interface LikedTrack {
  id: string;
  addedAt: string;
}

/** A liked track no card holds, and why. */
export interface GapTrack extends Pick<
  UnresolvedLibraryTrack,
  'spotifyTrackId' | 'providerTitle' | 'spotifyAlbumId'
> {
  /** Null: unplaced with no recorded reason. */
  code: MusicBrainzGapCode | null;
  recordingTitle: string | null;
}

/** What /api/library answers. */
export interface LikedLibrary {
  works: LibraryWork[];
  gapTracks: GapTrack[];
}

/** The answer as text, so it can be kept, and compared with the one already shown. */
export async function readLikedLibrary(liked: LikedTrack[]): Promise<string> {
  const response = await fetch('/api/library', { method: 'POST', body: JSON.stringify(liked) });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  return response.text();
}
