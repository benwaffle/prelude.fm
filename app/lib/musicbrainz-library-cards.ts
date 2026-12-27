import { eq, inArray } from 'drizzle-orm';
import { listedComposerIds } from './classical-composers';
import { db } from './db';
import { mbArtist, spotifyArtist } from './db/schema';
import { eraFor, lifespan, portraitOf, shortName } from './prelude';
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
  return withMusicBrainzComposers(
    musicBrainzLibraryView(
      projectMusicBrainzLibrary(await loadMusicBrainzLibraryFacts(spotifyTrackIds)),
      likedTrackIds,
      addedAtByTrackId,
    ),
  );
}

// An album card names its composer from our own list of Spotify artists. Where MusicBrainz links
// that Spotify artist to exactly one of its own, the card carries MusicBrainz's composer, as every
// other card does: otherwise one person is listed under two spellings.
async function withMusicBrainzComposers(library: MusicBrainzLibrary): Promise<MusicBrainzLibrary> {
  const listed = new Map<string, string[]>();
  for (const card of library.works) {
    if (card.composerId === null && card.composerFull && !listed.has(card.composerFull)) {
      listed.set(card.composerFull, listedComposerIds(card.composerFull));
    }
  }
  const spotifyIds = [...listed.values()].flat();
  if (spotifyIds.length === 0) return library;
  const rows = await db
    .select({ artist: mbArtist, images: spotifyArtist.images })
    .from(mbArtist)
    .leftJoin(spotifyArtist, eq(spotifyArtist.spotifyId, mbArtist.spotifyArtistId))
    .where(inArray(mbArtist.spotifyArtistId, spotifyIds));
  const composerOf = (name: string) => {
    const found = rows.filter(({ artist }) => listed.get(name)!.includes(artist.spotifyArtistId!));
    return found.length === 1 ? found[0] : null;
  };
  return {
    ...library,
    works: library.works.map((card) => {
      const composer =
        card.composerId === null && card.composerFull ? composerOf(card.composerFull) : null;
      if (!composer) return card;
      const { artist, images } = composer;
      return {
        ...card,
        composer: shortName(artist.name),
        composerFull: artist.name,
        composerId: artist.mbid,
        composerImage: portraitOf(images),
        era: eraFor(artist.beginYear),
        years: lifespan(artist.beginYear, artist.endYear),
      };
    }),
  };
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
