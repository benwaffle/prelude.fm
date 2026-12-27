import type { LikedTrack } from './liked-library';

// Spotify lists the newest like first and says how many there are. When the newest page runs into
// the kept list and the count agrees, the kept list with the new ones in front is the whole
// library, and its other pages needn't be read. Null when it isn't.
export function withNewLikes(
  kept: LikedTrack[],
  newestPage: LikedTrack[],
  total: number,
): LikedTrack[] | null {
  const added = kept.length === 0 ? -1 : newestPage.findIndex((track) => track.id === kept[0].id);
  if (added === -1 || kept.length + added !== total) return null;
  const overlap = newestPage.slice(added);
  if (!overlap.every((track, index) => track.id === kept[index]?.id)) return null;
  return added === 0 ? kept : [...newestPage.slice(0, added), ...kept];
}
