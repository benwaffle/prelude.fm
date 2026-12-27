import type { LikedLibrary, LikedTrack } from '@/lib/liked-library';
import { getMusicBrainzLibrary } from '@/lib/musicbrainz-library-cards';

export const dynamic = 'force-dynamic';

const TRACK_ID = /^[A-Za-z0-9]{1,64}$/;

function isLikedTrack(value: unknown): value is LikedTrack {
  const track = value as Partial<LikedTrack> | null;
  return (
    typeof track?.id === 'string' && TRACK_ID.test(track.id) && typeof track.addedAt === 'string'
  );
}

/** Stores nothing: the liked tracks arrive from the caller and are not written down. */
export async function POST(request: Request) {
  const liked: unknown = await request.json().catch(() => null);
  if (!Array.isArray(liked) || !liked.every(isLikedTrack)) {
    return Response.json({ error: 'expected a list of liked tracks' }, { status: 400 });
  }
  const { works, unresolvedTracks } = await getMusicBrainzLibrary(liked);
  const library: LikedLibrary = {
    works,
    gapTracks: unresolvedTracks.map((track) => ({
      spotifyTrackId: track.spotifyTrackId,
      providerTitle: track.providerTitle,
      spotifyAlbumId: track.spotifyAlbumId,
      // The first gap is the one that stopped it; the rest follow from it.
      code: track.gaps[0]?.code ?? null,
      recordingTitle: track.musicBrainz?.recordingTitle ?? null,
    })),
  };
  // Streamed: Vercel refuses a buffered answer over 4.5 MB, and a big library comes near it.
  return new Response(new Blob([JSON.stringify(library)]).stream(), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
}
