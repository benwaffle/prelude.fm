import { sql } from 'drizzle-orm';
import type { Track } from '@spotify/web-api-ts-sdk';
import { db, type DatabaseExecutor } from './db';
import { spotifyAlbum, spotifyArtist, spotifyTrack, trackArtists } from './db/schema';
import { normalizeIsrc } from './isrc';
import type { SpotifyAlbumMetadata } from './spotify-app-client';

/** Provider facts only; no classical table is touched here. */
export type ProviderHydration = {
  tracks: number;
  artists: number;
};

export async function hydrateProviderAlbum(
  album: SpotifyAlbumMetadata,
  tracks: Track[],
  database: DatabaseExecutor = db,
): Promise<ProviderHydration> {
  const year = album.release_date ? Number.parseInt(album.release_date.split('-')[0]) : null;
  // Only written when Spotify gave one, so a payload without it can't erase a stored total.
  const total = album.total_tracks != null ? { spotifyTrackTotal: album.total_tracks } : {};
  // Likewise the barcode: albums read while it was not stored kept none.
  const upc = album.upc ? { upc: album.upc } : {};
  await database
    .insert(spotifyAlbum)
    .values({
      spotifyId: album.id,
      title: album.name,
      year: Number.isFinite(year) ? year : null,
      images: album.images,
      popularity: album.popularity ?? null,
      ...total,
      ...upc,
    })
    .onConflictDoUpdate({
      target: spotifyAlbum.spotifyId,
      set: {
        title: album.name,
        year: Number.isFinite(year) ? year : null,
        images: album.images,
        popularity: album.popularity ?? null,
        ...total,
        ...upc,
      },
    });

  const artists = new Map<string, string>();
  for (const track of tracks) {
    for (const artist of track.artists ?? []) artists.set(artist.id, artist.name);
  }
  if (artists.size > 0) {
    await database
      .insert(spotifyArtist)
      .values(
        [...artists].map(([spotifyId, name]) => ({
          spotifyId,
          name,
          popularity: null,
          images: null,
        })),
      )
      .onConflictDoNothing();
  }

  if (tracks.length > 0) {
    await database
      .insert(spotifyTrack)
      .values(
        tracks.map((track) => ({
          spotifyId: track.id,
          title: track.name,
          trackNumber: track.track_number,
          discNumber: track.disc_number,
          durationMs: track.duration_ms,
          popularity: track.popularity ?? null,
          spotifyAlbumId: album.id,
          isrc: normalizeIsrc(track.external_ids?.isrc) || null,
        })),
      )
      .onConflictDoUpdate({
        target: spotifyTrack.spotifyId,
        set: {
          title: sql`excluded.title`,
          trackNumber: sql`excluded.track_number`,
          discNumber: sql`excluded.disc_number`,
          durationMs: sql`excluded.duration_ms`,
          popularity: sql`excluded.popularity`,
          spotifyAlbumId: sql`excluded.spotify_album_id`,
          // A payload that omits the ISRC cannot erase a stored one.
          isrc: sql`coalesce(excluded.isrc, ${spotifyTrack.isrc})`,
        },
      });
  }

  const credits = tracks.flatMap((track) =>
    (track.artists ?? []).map((artist) => ({
      spotifyTrackId: track.id,
      spotifyArtistId: artist.id,
    })),
  );
  if (credits.length > 0) {
    await database.insert(trackArtists).values(credits).onConflictDoNothing();
  }

  return { tracks: tracks.length, artists: artists.size };
}
