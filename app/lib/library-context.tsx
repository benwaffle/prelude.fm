'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createSpotifySdk } from '@/lib/spotify-sdk';
import { useLikedSongs } from '@/lib/use-liked-songs';
import { useServerQuery } from '@/lib/use-server-query';
import { usePlayer } from '@/lib/spotify-player-context';
import type { NowPlayingTrack } from '@/lib/spotify/now-playing-track';
import { keepLibrary, readKeptLibrary } from '@/lib/liked-songs-cache';
import {
  readLikedLibrary,
  type GapTrack,
  type LikedLibrary,
  type LikedTrack,
} from '@/lib/liked-library';
import { withLiveLikes, type LibraryWork, type Movement } from '@/lib/prelude';

const spotifyClientId = process.env.NEXT_PUBLIC_SPOTIFY_CLIENT_ID ?? '';

interface Placement {
  work: LibraryWork;
  movement: Movement;
}

interface LibraryContextValue {
  works: LibraryWork[];
  /** Empty under the production reader, which reports an unplaceable track only as absent. */
  gapTracks: GapTrack[];
  likedTrackIds: Set<string>;
  /** False while there is nothing to show, or only the newest likes. */
  complete: boolean;
  /** The library is being read again; what is shown may be out of date. */
  refreshing: boolean;
  error: string | null;
  matchFailure: { message: string; retry: () => void } | null;
  toggleLike: (trackId: string) => void;
  /** So the player can name a work the library doesn't hold. Never shown in the library. */
  rememberWork: (work: LibraryWork) => void;
  placements: Map<string, Placement>;
}

const snapshotOf = (tracks: LikedTrack[]) =>
  tracks.length === 0 ? '' : `${tracks.length}:${tracks[0].id}:${tracks[tracks.length - 1].id}`;

const LibraryContext = createContext<LibraryContextValue | null>(null);

export function LibraryProvider({
  accessToken,
  userId,
  children,
}: {
  /** Null until Spotify's token arrives: the kept library is shown without it. */
  accessToken: string | null;
  userId: string;
  children: ReactNode;
}) {
  const { tracks, loading, refreshing, error } = useLikedSongs(accessToken, userId);
  const [known, setKnown] = useState<Map<string, LibraryWork>>(new Map());
  // Optimistic overrides so a heart responds before Spotify confirms.
  const [pendingLikes, setPendingLikes] = useState<Map<string, boolean>>(new Map());

  const likedTrackIds = useMemo(() => {
    const next = new Set(tracks.map((t) => t.id));
    for (const [trackId, liked] of pendingLikes) {
      if (liked) next.add(trackId);
      else next.delete(trackId);
    }
    return next;
  }, [tracks, pendingLikes]);

  // The library as last shown on this device, until the server has read it again.
  const [kept, setKept] = useState<{ text: string; library: LikedLibrary } | null>(null);
  useEffect(() => {
    let cancelled = false;
    readKeptLibrary(userId).then((text) => {
      if (text !== null && !cancelled) setKept({ text, library: JSON.parse(text) });
    });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Resolve as soon as we hold a whole library, stale cache included. Keyed on `loading` and one
  // snapshot (size and ends) so each snapshot is resolved once, not once per page.
  const snapshot = loading ? '' : snapshotOf(tracks);
  const match = useServerQuery(
    snapshot
      ? async () => {
          const text = await readLikedLibrary(tracks);
          void keepLibrary(userId, text);
          return { text, library: JSON.parse(text) as LikedLibrary };
        }
      : null,
    [snapshot],
  );

  // Keep showing the last matched library while a newer snapshot is matched. An unchanged one is
  // left alone, so nothing on screen is drawn again.
  const [matched, setMatched] = useState<{ text: string; library: LikedLibrary } | null>(null);
  if (match.status === 'ready' && match.data !== matched) setMatched(match.data);
  const whole = matched && matched.text !== kept?.text ? matched.library : (kept?.library ?? null);

  // A first visit has nothing kept, and a whole library takes seconds: the newest likes come first.
  const newest = !whole && loading ? snapshotOf(tracks) : '';
  const [first, setFirst] = useState<LikedLibrary | null>(null);
  useEffect(() => {
    if (!newest) return;
    let cancelled = false;
    readLikedLibrary(tracks)
      .then((text) => {
        if (!cancelled) setFirst(JSON.parse(text));
      })
      // The whole library is on its way, and says so itself if it fails.
      .catch((err) => console.error('Failed to match the newest likes:', err));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `newest` stands in for `tracks`
  }, [newest]);
  const library = whole ?? first;

  const works = useMemo(
    () =>
      (library?.works ?? []).map((w) => ({
        ...w,
        movements: withLiveLikes(w.movements, likedTrackIds),
      })),
    [library, likedTrackIds],
  );

  const placements = useMemo(() => {
    const byTrack = new Map<string, Placement>();
    const place = (work: LibraryWork) => {
      for (const movement of work.movements) {
        if (movement.trackId && !byTrack.has(movement.trackId)) {
          byTrack.set(movement.trackId, { work, movement });
        }
      }
    };
    // The library's own card wins over a page's copy of the same recording.
    works.forEach(place);
    for (const work of known.values()) {
      place({ ...work, movements: withLiveLikes(work.movements, likedTrackIds) });
    }
    return byTrack;
  }, [works, known, likedTrackIds]);

  const toggleLike = useCallback(
    (trackId: string) => {
      if (accessToken === null) return;
      const nextLiked = !likedTrackIds.has(trackId);
      setPendingLikes((prev) => new Map(prev).set(trackId, nextLiked));

      const spotify = createSpotifySdk(accessToken, spotifyClientId);
      const request = nextLiked
        ? spotify.currentUser.tracks.saveTracks([trackId])
        : spotify.currentUser.tracks.removeSavedTracks([trackId]);

      request.catch((err) => {
        console.error('Failed to update liked track:', err);
        setPendingLikes((prev) => {
          const next = new Map(prev);
          next.delete(trackId);
          return next;
        });
      });
    },
    [accessToken, likedTrackIds],
  );

  const rememberWork = useCallback((work: LibraryWork) => {
    setKnown((prev) => (prev.has(work.id) ? prev : new Map(prev).set(work.id, work)));
  }, []);

  // A track played from outside the library (Spotify's own app, a queue run past it) is looked up
  // once, so the player names its work rather than showing Spotify's whole title.
  const { currentTrack } = usePlayer();
  const lookedUp = useRef(new Set<string>());
  const unplacedId = currentTrack?.id && !placements.has(currentTrack.id) ? currentTrack.id : null;
  useEffect(() => {
    if (!unplacedId || lookedUp.current.has(unplacedId)) return;
    lookedUp.current.add(unplacedId);
    readLikedLibrary([{ id: unplacedId, addedAt: '' }])
      .then((text) => (JSON.parse(text) as LikedLibrary).works.forEach(rememberWork))
      .catch((err) => console.error('Failed to look up the playing track:', err));
  }, [unplacedId, rememberWork]);

  const failedWith = match.status === 'error' ? match.message : null;
  const retryMatch = match.status === 'error' ? match.retry : null;
  const matchFailure = useMemo(
    () => (failedWith !== null && retryMatch ? { message: failedWith, retry: retryMatch } : null),
    [failedWith, retryMatch],
  );

  const value = useMemo<LibraryContextValue>(
    () => ({
      works,
      gapTracks: whole?.gapTracks ?? [],
      likedTrackIds,
      complete: whole !== null || (!loading && tracks.length === 0),
      refreshing: refreshing || (snapshot !== '' && match.status === 'loading'),
      error,
      matchFailure,
      toggleLike,
      rememberWork,
      placements,
    }),
    [
      works,
      whole,
      likedTrackIds,
      loading,
      tracks.length,
      refreshing,
      snapshot,
      match.status,
      error,
      matchFailure,
      toggleLike,
      rememberWork,
      placements,
    ],
  );

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
}

export function useLibrary(): LibraryContextValue {
  const ctx = useContext(LibraryContext);
  if (!ctx) throw new Error('useLibrary must be used inside a LibraryProvider');
  return ctx;
}

/** A track we can't place is said to be unplaced rather than dressed as a work. */
export type NowPlaying =
  | { kind: 'placed'; work: LibraryWork; movement: Movement }
  | { kind: 'unplaced'; track: NowPlayingTrack }
  | null;

export function useNowPlaying(): NowPlaying {
  const { currentTrack } = usePlayer();
  const { placements } = useLibrary();
  return useMemo(() => {
    if (!currentTrack) return null;
    const placed = currentTrack.id ? placements.get(currentTrack.id) : undefined;
    return placed ? { kind: 'placed', ...placed } : { kind: 'unplaced', track: currentTrack };
  }, [currentTrack, placements]);
}
